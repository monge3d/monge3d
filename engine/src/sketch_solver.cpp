// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "sketch/sketch.hpp"
#include "stage_timing.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <initializer_list>
#include <limits>
#include <map>
#include <numbers>
#include <optional>
#include <set>
#include <stdexcept>

// slvs.h uses memset without including its header.
#include <cstring>

#include <slvs.h>

namespace sketch {

namespace {

constexpr Slvs_hGroup fixedGroup = 1;
constexpr Slvs_hGroup sketchGroup = 2;

// The far ends of the axes of the sketch, one unit from the origin.
constexpr std::uint32_t xAxisEnd = 0xFFFFFFFD;
constexpr std::uint32_t yAxisEnd = 0xFFFFFFFC;
// Past this many unknowns a conflict names only the constraints that could not be added: ranking
// or solving each swap would take seconds.
constexpr std::size_t swapLimit = 100;

using Vec = std::array<double, 2>;

Vec minus(const Vec& a, const Vec& b) { return {a[0] - b[0], a[1] - b[1]}; }
double dot(const Vec& a, const Vec& b) { return a[0] * b[0] + a[1] * b[1]; }
double cross(const Vec& a, const Vec& b) { return a[0] * b[1] - a[1] * b[0]; }
double norm(const Vec& a) { return std::hypot(a[0], a[1]); }

// Distance from p to the infinite line through a and b, positive on its left.
double offLine(const Vec& p, const Vec& a, const Vec& b) {
  const Vec along = minus(b, a);
  return cross(along, minus(p, a)) / std::max(norm(along), 1e-300);
}

// Builds the solver's system from a sketch and remembers which solver
// parameter holds each coordinate, to read the solution back.
class System {
 public:
  explicit System(const Sketch& sketch) {
    const auto origin3d = add(Slvs_MakePoint3d(nextEntity_, fixedGroup, param(fixedGroup, 0.0), param(fixedGroup, 0.0),
                                               param(fixedGroup, 0.0)));
    normal_ = add(Slvs_MakeNormal3d(nextEntity_, fixedGroup, param(fixedGroup, 1.0), param(fixedGroup, 0.0),
                                    param(fixedGroup, 0.0), param(fixedGroup, 0.0)));
    workplane_ = add(Slvs_MakeWorkplane(nextEntity_, fixedGroup, origin3d, normal_));

    const auto origin = point(fixedGroup, 0.0, 0.0);
    points_[originPoint] = origin;
    points_[xAxisEnd] = point(fixedGroup, 1.0, 0.0);
    points_[yAxisEnd] = point(fixedGroup, 0.0, 1.0);
    xAxis_ = add(Slvs_MakeLineSegment(nextEntity_, fixedGroup, workplane_, origin.entity, points_[xAxisEnd].entity));
    yAxis_ = add(Slvs_MakeLineSegment(nextEntity_, fixedGroup, workplane_, origin.entity, points_[yAxisEnd].entity));
    lines_[xAxisLine] = {xAxis_, originPoint, xAxisEnd};
    lines_[yAxisLine] = {yAxis_, originPoint, yAxisEnd};

    for (const Entity& entity : sketch.entities) {
      if (entity.id >= firstReservedId) {
        throw std::invalid_argument("entity id " + std::to_string(entity.id) + " is reserved for the axes of the sketch");
      }
      if (entity.type == "point") {
        if (entity.id == originPoint || points_.contains(entity.id)) {
          throw std::invalid_argument("duplicate or reserved point id " + std::to_string(entity.id));
        }
        points_[entity.id] = point(sketchGroup, entity.x, entity.y);
      }
    }
    for (const Entity& entity : sketch.entities) {
      if (entity.type == "line") {
        lines_[entity.id] = {add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, pointOf(entity.p1).entity,
                                                      pointOf(entity.p2).entity)),
                             entity.p1, entity.p2};
      } else if (entity.type == "circle") {
        const auto radius = param(sketchGroup, entity.radius);
        const auto distance = add(Slvs_MakeDistance(nextEntity_, sketchGroup, workplane_, radius));
        circles_[entity.id] = {add(Slvs_MakeCircle(nextEntity_, sketchGroup, workplane_, pointOf(entity.center).entity,
                                                   normal_, distance)),
                               radius, entity.center, 0, 0};
      } else if (entity.type == "arc") {
        circles_[entity.id] = {add(Slvs_MakeArcOfCircle(nextEntity_, sketchGroup, workplane_, normal_,
                                                        pointOf(entity.center).entity, pointOf(entity.p1).entity,
                                                        pointOf(entity.p2).entity)),
                               0, entity.center, entity.p1, entity.p2};
      } else if (entity.type == "ellipse") {
        ellipses_[entity.id] = ellipse(entity);
      } else if (entity.type == "spline") {
        for (const std::uint32_t id : entity.points) {
          pointOf(id);
        }
        if (entity.points.size() < (entity.closed ? 3U : 2U)) {
          throw std::invalid_argument("spline " + std::to_string(entity.id) + " has too few points");
        }
        splines_[entity.id] = entity;
      } else if (entity.type != "point") {
        throw std::invalid_argument("unknown sketch entity type: " + entity.type);
      }
    }
    // Points joined by a coincidence are one point for the constraints that
    // need two curves to share an end.
    for (const Constraint& constraint : sketch.constraints) {
      if (constraint.type == "coincident" && constraint.refs.size() >= 2) {
        joined_[find(constraint.refs[0])] = find(constraint.refs[1]);
      }
      if (constraint.type == "fixed" && !constraint.refs.empty()) {
        fixed_.insert(constraint.refs[0]);
      }
    }
    initial_ = values();
    for (const Slvs_Param& p : params_) {
      if (p.group == sketchGroup) {
        unknowns_.push_back(p.h);
      }
    }
    // Made after the unknowns are listed: the helper points of the ends of a
    // part of an ellipse are not unknowns of the sketch.
    std::set<std::uint32_t> tangentAtEnd;
    for (const Constraint& constraint : sketch.constraints) {
      if (constraint.type == "tangent" && constraint.refs.size() >= 2) {
        for (const std::uint32_t mine : endsOf(constraint.refs[0])) {
          for (const std::uint32_t other : endsOf(constraint.refs[1])) {
            if (same(mine, other)) {
              tangentAtEnd.insert(find(mine));
            }
          }
        }
      }
    }
    for (auto& entry : ellipses_) {
      Ellipse& shape = entry.second;
      add(permanent_, SLVS_C_PERPENDICULAR, 0.0, 0, 0, shape.majorAxis, shape.minorAxis);
      if (shape.partial()) {
        shape.startHire = onEllipse(permanent_, shape.start, shape, tangentAtEnd.contains(find(shape.start)));
        shape.endHire = onEllipse(permanent_, shape.end, shape, tangentAtEnd.contains(find(shape.end)));
      }
    }
    for (const Constraint& constraint : sketch.constraints) {
      built_.push_back({constraint, {}, {}, {}, 0.0, 0, false, false, {}});
      constrain(built_.back());
    }
    for (const Slvs_Param& p : params_) {
      scale_ = std::max(scale_, std::abs(p.val));
    }
  }

  Outcome solve(Sketch& sketch, const std::optional<Drag>& drag, bool withStatus) {
    std::vector<std::size_t> all(built_.size());
    for (std::size_t k = 0; k < all.size(); ++k) {
      all[k] = k;
    }
    Outcome outcome;
    std::optional<Run> held = drag ? std::nullopt : alreadyHeld();
    std::optional<timing::Stage> slvs(std::in_place, "sketch.slvs");
    const Run run = held ? *std::move(held) : solveWith(all, drag);
    slvs.reset();
    if (!run.satisfied) {
      // The constraints that cannot hold together: each is added to those kept
      // so far if they can then all be satisfied; one that cannot be added is
      // in conflict with each of the kept ones whose removal would let it in.
      std::vector<std::size_t> kept;
      std::set<std::size_t> blamed;
      for (const std::size_t candidate : all) {
        kept.push_back(candidate);
        if (!solveWith(kept, drag).satisfied) {
          kept.pop_back();
          blamed.insert(candidate);
        }
      }
      // Each swap that leaves the conflict whole is a solve that fails, the dearest kind. Where the
      // kept constraints hold, a swap is not tried when the others than the one taken out still fix
      // the candidate to the first order: its equations are in their span. This misses a candidate
      // freed only at the second order (a value stationary there). Helper unknowns are not columns
      // of the derivatives, so a constraint with helpers neither skips nor lets others skip.
      if (unknowns_.size() <= swapLimit) {
        const Derivatives linear = derivatives(solveWith(kept, drag).values);
        std::vector<std::size_t> withHelpers;
        for (std::size_t k = 0; k < kept.size(); ++k) {
          if (!built_[kept[k]].helpers.empty()) {
            withHelpers.push_back(k);
          }
        }
        const auto ranked = [&](std::size_t k) { return withHelpers.empty() || (withHelpers.size() == 1 && withHelpers[0] == k); };
        std::vector<int> rankWithout(kept.size(), -1);
        for (std::size_t k = 0; k < kept.size(); ++k) {
          if (ranked(k)) {
            std::vector<std::size_t> others = kept;
            others.erase(others.begin() + static_cast<std::ptrdiff_t>(k));
            rankWithout[k] = rankOf(linear, others);
          }
        }
        for (const std::size_t candidate : std::vector<std::size_t>(blamed.begin(), blamed.end())) {
          const bool plain = built_[candidate].helpers.empty();
          for (std::size_t k = 0; k < kept.size(); ++k) {
            std::vector<std::size_t> without = kept;
            without[k] = candidate;
            if (plain && ranked(k) && rankOf(linear, without) == rankWithout[k]) {
              continue;
            }
            if (solveWith(without, drag).satisfied) {
              blamed.insert(kept[k]);
            }
          }
        }
      }
      for (const std::size_t index : blamed) {
        outcome.failed.push_back(built_[index].source.id);
      }
      if (withStatus) {
        report(outcome, sketch, derivatives(initial_));
      }
      return outcome;
    }
    outcome.solved = true;
    outcome.dof = run.dof;
    std::optional<timing::Stage> differentiating(std::in_place, "sketch.derivatives");
    const Derivatives jacobian = !run.independent || withStatus ? derivatives(run.values) : Derivatives{};
    differentiating.reset();
    if (!run.independent) {
      const timing::Stage ranking("sketch.rank");
      // The solver does not count the degrees of freedom of a system whose
      // equations repeat one another. They are counted here, and a constraint
      // is redundant when the count is the same without it.
      const int full = rank(jacobian, built_.size());
      outcome.dof = static_cast<int>(unknowns_.size()) - full;
      for (const std::size_t index : all) {
        if (built_[index].source.type != "splineTangent" && rank(jacobian, index) == full) {
          outcome.redundant.push_back(built_[index].source.id);
        }
      }
    }
    if (withStatus) {
      const timing::Stage reporting("sketch.report");
      report(outcome, sketch, jacobian);
    }
    for (Entity& entity : sketch.entities) {
      if (entity.type == "point") {
        entity.x = run.values[points_.at(entity.id).u - 1];
        entity.y = run.values[points_.at(entity.id).v - 1];
      } else if (entity.type == "circle") {
        entity.radius = run.values[circles_.at(entity.id).radius - 1];
      } else if (entity.type == "ellipse") {
        const Axes axes = axesOf(ellipses_.at(entity.id), run.values);
        entity.radius = axes.a;
        entity.minorRadius = axes.b;
        entity.rotation = std::atan2(axes.u[1], axes.u[0]) * 180.0 / std::numbers::pi;
      }
    }
    return outcome;
  }

 private:
  struct Point {
    Slvs_hEntity entity = 0;
    Slvs_hParam u = 0;
    Slvs_hParam v = 0;
  };
  // Not a `std::pair`: GCC 12 finds the pair of a nested type with member initializers not default
  // constructible inside the enclosing class.
  struct Hire {
    Point outer;
    Point inner;
  };
  struct Line {
    Slvs_hEntity entity = 0;
    std::uint32_t p1 = 0;
    std::uint32_t p2 = 0;
  };
  struct Circle {
    Slvs_hEntity entity = 0;
    // Null for an arc, whose radius follows from its points.
    Slvs_hParam radius = 0;
    std::uint32_t centre = 0;
    std::uint32_t start = 0;
    std::uint32_t end = 0;
    bool isArc() const { return radius == 0; }
  };
  // An ellipse is its centre point and two points that exist only for it, the
  // ends of its major and of its minor radius, on axes kept perpendicular. Its
  // radii and its rotation are read from them.
  struct Ellipse {
    std::uint32_t centre = 0;
    Point major;
    Point minor;
    Slvs_hEntity majorAxis = 0;
    Slvs_hEntity minorAxis = 0;
    // A part of an ellipse: its end points, held on it by `permanent_`.
    std::uint32_t start = 0;
    std::uint32_t end = 0;
    // The helpers of de La Hire that hold each end on it.
    Hire startHire;
    Hire endHire;
    bool partial() const { return start != 0; }
  };
  // The axes of an ellipse at some values: unit vectors along its major and its
  // minor radius, the minor one a quarter turn counter-clockwise from the major.
  struct Axes {
    Vec centre{};
    Vec u{1.0, 0.0};
    Vec v{0.0, 1.0};
    double a = 0.0;
    double b = 0.0;
  };
  // One constraint of the sketch and what expresses it in the solver.
  struct Built {
    Constraint source;
    std::vector<Slvs_Constraint> parts;
    // Parameters of helper points that exist only for this constraint. They
    // are unknowns only while the constraint is part of the system.
    std::vector<Slvs_hParam> helpers;
    // Where the solver is to start from for a point this constraint places
    // entirely, when its own equations have a second solution that is not
    // the constraint's: parameter and value.
    std::vector<std::pair<Slvs_hParam, double>> seeds;
    // The value given to the solver when it is signed and the sketch's is not.
    double signedValue = 0.0;
    // For a tangency at a common end: the end point of the first round curve.
    std::uint32_t tangentAt = 0;
    bool atCommonEnd = false;
    // For an offset between rounds that already share their centre point.
    bool sharedCentre = false;
    // For a tangency of an ellipse to a round or another ellipse away from a common end: the helper point on both.
    Point touch{};
  };
  // The derivatives of every equation by every unknown, at some values.
  struct Derivatives {
    // One row for each equation, one column for each of unknowns_.
    std::vector<std::vector<double>> rows;
    // The position in built_ of the constraint each row belongs to;
    // built_.size() for the equation of an arc.
    std::vector<std::size_t> owner;
  };
  // A matrix after elimination, stored row after row.
  struct Reduced {
    int rank = 0;
    std::size_t columns = 0;
    std::vector<double> values;
    std::vector<std::size_t> pivotRow;
    std::vector<std::size_t> pivotColumn;
    double at(std::size_t row, std::size_t column) const { return values[row * columns + column]; }
  };
  struct Run {
    // Every chosen constraint holds on the values.
    bool satisfied = false;
    // The solver found no equation repeating another; dof is then its count.
    bool independent = false;
    int dof = 0;
    // Indexed like params_.
    std::vector<double> values;
  };

  // Parameter handles are their position in params_ plus one.
  Slvs_hParam param(Slvs_hGroup group, double value) {
    params_.push_back(Slvs_MakeParam(static_cast<Slvs_hParam>(params_.size() + 1), group, value));
    return params_.back().h;
  }

  Slvs_hEntity add(const Slvs_Entity& entity) {
    entities_.push_back(entity);
    ++nextEntity_;
    return entity.h;
  }

  Point point(Slvs_hGroup group, double x, double y) {
    const auto u = param(group, x);
    const auto v = param(group, y);
    return {add(Slvs_MakePoint2d(nextEntity_, group, workplane_, u, v)), u, v};
  }

  const Point& pointOf(std::uint32_t id) const {
    const auto found = points_.find(id);
    if (found == points_.end()) {
      throw std::invalid_argument("the sketch has no point " + std::to_string(id));
    }
    return found->second;
  }
  const Line& lineOf(std::uint32_t id) const {
    const auto found = lines_.find(id);
    if (found == lines_.end()) {
      throw std::invalid_argument("the sketch has no line " + std::to_string(id));
    }
    return found->second;
  }
  // A line of the sketch itself, where an axis would make no sense: an axis
  // has a direction and no length.
  const Line& segmentOf(std::uint32_t id) const {
    if (id == xAxisLine || id == yAxisLine) {
      throw std::invalid_argument("an axis of the sketch cannot be given a length or a direction");
    }
    return lineOf(id);
  }
  const Circle& circleOf(std::uint32_t id) const {
    const auto found = circles_.find(id);
    if (found == circles_.end()) {
      throw std::invalid_argument("the sketch has no circle or arc " + std::to_string(id));
    }
    return found->second;
  }

  std::uint32_t find(std::uint32_t pointId) const {
    for (auto next = joined_.find(pointId); next != joined_.end() && next->second != pointId; next = joined_.find(pointId)) {
      pointId = next->second;
    }
    return pointId;
  }
  bool same(std::uint32_t a, std::uint32_t b) const { return find(a) == find(b); }

  std::vector<double> values() const {
    std::vector<double> result;
    result.reserve(params_.size());
    for (const Slvs_Param& p : params_) {
      result.push_back(p.val);
    }
    return result;
  }

  Vec at(std::uint32_t pointId, const std::vector<double>& in) const {
    const Point& p = pointOf(pointId);
    return {in[p.u - 1], in[p.v - 1]};
  }
  double radiusOf(const Circle& circle, const std::vector<double>& in) const {
    return circle.isArc() ? norm(minus(at(circle.start, in), at(circle.centre, in))) : in[circle.radius - 1];
  }
  double lengthOf(const Line& line, const std::vector<double>& in) const {
    return norm(minus(at(line.p2, in), at(line.p1, in)));
  }

  // A rigid set keeps the shape its points have as given: two anchors far apart at their distance, each
  // other point at its signed coordinates along and across the line through them, which also forbid its
  // mirror image, and each circle at its radius.
  struct RigidLinks {
    std::array<std::uint32_t, 2> anchors{};
    double span = 0.0;
    struct Placed {
      std::uint32_t point = 0;
      double along = 0.0;
      double left = 0.0;
    };
    std::vector<Placed> placed;
    std::vector<std::pair<std::uint32_t, double>> radii;
  };
  RigidLinks rigidLinks(const Constraint& c) const {
    RigidLinks links;
    std::vector<std::uint32_t> points;
    // A point coincident with one already taken would be placed again where the coincidence holds it.
    const auto take = [&](std::uint32_t id) {
      if (std::none_of(points.begin(), points.end(), [&](std::uint32_t taken) { return same(taken, id); })) {
        points.push_back(id);
      }
    };
    for (const std::uint32_t ref : c.refs) {
      if (const auto line = lines_.find(ref); line != lines_.end() && ref < firstReservedId) {
        take(line->second.p1);
        take(line->second.p2);
      } else if (const auto round = circles_.find(ref); round != circles_.end()) {
        take(round->second.centre);
        if (round->second.isArc()) {
          take(round->second.start);
          take(round->second.end);
        } else {
          links.radii.emplace_back(ref, radiusOf(round->second, initial_));
        }
      } else if (const auto spline = splines_.find(ref); spline != splines_.end()) {
        std::for_each(spline->second.points.begin(), spline->second.points.end(), take);
      } else if (points_.contains(ref) && ref != originPoint) {
        take(ref);
      } else {
        throw std::invalid_argument("a rigid set takes points, lines, arcs, circles and splines");
      }
    }
    if (points.size() < 2) {
      return links;
    }
    const Vec a = at(points[0], initial_);
    const auto far = std::max_element(points.begin(), points.end(), [&](std::uint32_t p, std::uint32_t q) {
      return norm(minus(at(p, initial_), a)) < norm(minus(at(q, initial_), a));
    });
    links.span = norm(minus(at(*far, initial_), a));
    if (!(links.span > tolerance())) {
      throw std::invalid_argument("the points of a rigid set all lie at one place");
    }
    links.anchors = {points[0], *far};
    const Vec b = at(*far, initial_);
    const Vec direction{(b[0] - a[0]) / links.span, (b[1] - a[1]) / links.span};
    links.placed.reserve(points.size());
    for (const std::uint32_t p : points) {
      if (p != links.anchors[0] && p != links.anchors[1]) {
        const Vec where = at(p, initial_);
        links.placed.push_back({p, dot(minus(where, a), direction), offLine(where, a, b)});
      }
    }
    return links;
  }

  double tolerance() const { return 1e-6 * std::max(1.0, scale_); }

  Ellipse ellipse(const Entity& entity) {
    if (!(entity.radius > 0.0) || !(entity.minorRadius > 0.0)) {
      throw std::invalid_argument("ellipse " + std::to_string(entity.id) + " needs two radii greater than zero");
    }
    if ((entity.p1 == 0) != (entity.p2 == 0)) {
      throw std::invalid_argument("a part of ellipse " + std::to_string(entity.id) + " needs a start and an end point");
    }
    Ellipse shape;
    shape.centre = entity.center;
    shape.start = entity.p1;
    shape.end = entity.p2;
    const Point& centre = pointOf(entity.center);
    if (shape.partial()) {
      pointOf(entity.p1);
      pointOf(entity.p2);
    }
    const Vec c{params_[centre.u - 1].val, params_[centre.v - 1].val};
    const double turn = entity.rotation * std::numbers::pi / 180.0;
    const Vec u{std::cos(turn), std::sin(turn)};
    shape.major = point(sketchGroup, c[0] + entity.radius * u[0], c[1] + entity.radius * u[1]);
    shape.minor = point(sketchGroup, c[0] - entity.minorRadius * u[1], c[1] + entity.minorRadius * u[0]);
    shape.majorAxis = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, centre.entity, shape.major.entity));
    shape.minorAxis = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, centre.entity, shape.minor.entity));
    return shape;
  }
  const Ellipse& ellipseOf(std::uint32_t id) const {
    const auto found = ellipses_.find(id);
    if (found == ellipses_.end()) {
      throw std::invalid_argument("the sketch has no ellipse " + std::to_string(id));
    }
    return found->second;
  }
  static Vec valueOf(const Point& point, const std::vector<double>& in) { return {in[point.u - 1], in[point.v - 1]}; }
  Axes axesOf(const Ellipse& shape, const std::vector<double>& in) const {
    Axes axes;
    axes.centre = at(shape.centre, in);
    const Vec major = minus(valueOf(shape.major, in), axes.centre);
    axes.a = norm(major);
    axes.b = norm(minus(valueOf(shape.minor, in), axes.centre));
    if (axes.a > 0.0) {
      axes.u = {major[0] / axes.a, major[1] / axes.a};
      axes.v = {-axes.u[1], axes.u[0]};
    }
    return axes;
  }
  // How far a point is off an ellipse, as a length that is smooth around it.
  double offEllipse(const Ellipse& shape, const Vec& p, const std::vector<double>& in) const {
    const Axes axes = axesOf(shape, in);
    const Vec d = minus(p, axes.centre);
    const double r = std::hypot(dot(d, axes.u) / std::max(axes.a, 1e-300), dot(d, axes.v) / std::max(axes.b, 1e-300));
    return (r - 1.0) * std::min(axes.a, axes.b);
  }
  // The equations an ellipse brings itself: its axes square, its ends on it.
  std::vector<double> ownEquations(const Ellipse& shape, const std::vector<double>& in) const {
    const Vec c = at(shape.centre, in);
    const Vec major = minus(valueOf(shape.major, in), c);
    const Vec minor = minus(valueOf(shape.minor, in), c);
    std::vector<double> result{dot(major, minor) / std::max(norm(minor), 1e-300)};
    if (shape.partial()) {
      result.push_back(offEllipse(shape, at(shape.start, in), in));
      result.push_back(offEllipse(shape, at(shape.end, in), in));
    }
    return result;
  }

  // The ends of an arc or of a part of an ellipse.
  std::vector<std::uint32_t> endsOf(std::uint32_t id) const {
    if (const auto shape = ellipses_.find(id); shape != ellipses_.end() && shape->second.partial()) {
      return {shape->second.start, shape->second.end};
    }
    if (const auto round = circles_.find(id); round != circles_.end() && round->second.isArc()) {
      return {round->second.start, round->second.end};
    }
    return {};
  }
  std::uint32_t centreOf(std::uint32_t id) const {
    if (const auto shape = ellipses_.find(id); shape != ellipses_.end()) {
      return shape->second.centre;
    }
    return circleOf(id).centre;
  }
  // A circle or an arc is read as an ellipse with equal radii.
  Axes conicOf(std::uint32_t id, const std::vector<double>& in) const {
    if (ellipses_.contains(id)) {
      return axesOf(ellipseOf(id), in);
    }
    Axes axes;
    const Circle& round = circleOf(id);
    axes.centre = at(round.centre, in);
    axes.a = radiusOf(round, in);
    axes.b = axes.a;
    return axes;
  }
  static Vec onConic(const Axes& k, double t) {
    return {k.centre[0] + k.a * std::cos(t) * k.u[0] + k.b * std::sin(t) * k.v[0], k.centre[1] + k.a * std::cos(t) * k.u[1] + k.b * std::sin(t) * k.v[1]};
  }
  static double conicParameter(const Axes& k, const Vec& p) {
    const Vec d = minus(p, k.centre);
    return std::atan2(dot(d, k.v) / std::max(k.b, 1e-300), dot(d, k.u) / std::max(k.a, 1e-300));
  }
  // Outwards, (b cos t, a sin t) in the frame of the axes.
  static Vec conicNormal(const Axes& k, double t) {
    const double x = k.b * std::cos(t);
    const double y = k.a * std::sin(t);
    return {x * k.u[0] + y * k.v[0], x * k.u[1] + y * k.v[1]};
  }
  // How far a point is off a conic, as a length; exact for a circle.
  static double offConic(const Axes& k, const Vec& p) {
    const Vec d = minus(p, k.centre);
    return (std::hypot(dot(d, k.u) / std::max(k.a, 1e-300), dot(d, k.v) / std::max(k.b, 1e-300)) - 1.0) * std::min(k.a, k.b);
  }
  // How far `second` is off `first` where it comes nearest or farthest, near `from`: the extremum along `first`
  // of the level of `second`, by Newton's method on one parameter. Null exactly where they touch and smooth
  // there, where the distance between the nearest points of two curves has no first order.
  static double conicGap(const Axes& first, const Axes& second, const Vec& from) {
    const auto slope = [&](double s) {
      const double h = 1e-6;
      return (offConic(second, onConic(first, s + h)) - offConic(second, onConic(first, s - h))) / (2.0 * h);
    };
    double s = conicParameter(first, from);
    for (int step = 0; step < 30; ++step) {
      const double h = 1e-4;
      const double curvature = (slope(s + h) - slope(s - h)) / (2.0 * h);
      if (!(std::abs(curvature) > 1e-300)) {
        break;
      }
      const double move = std::clamp(slope(s) / curvature, -0.5, 0.5);
      s -= move;
      if (std::abs(move) < 1e-13) {
        break;
      }
    }
    return offConic(second, onConic(first, s));
  }

  // The run of a sketch given already solved, as a replay gives each of its sketches, without the solver:
  // on equations that repeat one another it takes hundreds of milliseconds for a few lines, even where
  // nothing has to move. Held is far tighter than `tolerance()`, as the points are left where they are and
  // the curves of a profile must still meet within the kernel's confusion. The equations of `equations` do
  // not read the helper points of a tangency, so the helpers stay where they start. Ellipses and seeded
  // constraints are left to the solver.
  std::optional<Run> alreadyHeld() const {
    if (!ellipses_.empty() || std::any_of(built_.begin(), built_.end(), [](const Built& b) { return !b.seeds.empty(); })) {
      return std::nullopt;
    }
    const std::vector<double> given = values();
    const double close = 1e-9 * std::max(1.0, scale_);
    const auto holds = [&](const std::vector<double>& residuals) { return std::all_of(residuals.begin(), residuals.end(), [&](double v) { return std::abs(v) <= close; }); };
    if (!std::all_of(built_.begin(), built_.end(), [&](const Built& b) { return holds(equations(b, given)); })) {
      return std::nullopt;
    }
    for (const auto& [id, circle] : circles_) {
      if (circle.isArc() && !holds({norm(minus(at(circle.start, given), at(circle.centre, given))) - norm(minus(at(circle.end, given), at(circle.centre, given)))})) {
        return std::nullopt;
      }
    }
    const Derivatives linear = derivatives(given);
    const int full = rank(linear, built_.size());
    Run run;
    run.satisfied = true;
    run.independent = static_cast<std::size_t>(full) == linear.rows.size();
    run.dof = static_cast<int>(unknowns_.size()) - full;
    run.values = given;
    return run;
  }

  // Solves the system reduced to some of the sketch's constraints, from the
  // sketch as it was given.
  Run solveWith(const std::vector<std::size_t>& chosen, const std::optional<Drag>& drag) const {
    std::vector<Slvs_Param> params = params_;
    std::vector<Slvs_Constraint> constraints;
    std::vector<bool> active(built_.size(), false);
    for (Slvs_Constraint part : permanent_.parts) {
      part.h = static_cast<Slvs_hConstraint>(constraints.size() + 1);
      constraints.push_back(part);
    }
    for (const std::size_t index : chosen) {
      active[index] = true;
      for (Slvs_Constraint part : built_[index].parts) {
        part.h = static_cast<Slvs_hConstraint>(constraints.size() + 1);
        constraints.push_back(part);
      }
    }
    for (std::size_t index = 0; index < built_.size(); ++index) {
      if (!active[index]) {
        for (const Slvs_hParam helper : built_[index].helpers) {
          params[helper - 1].group = fixedGroup;
        }
      } else {
        for (const auto& [seeded, value] : built_[index].seeds) {
          params[seeded - 1].val = value;
        }
      }
    }
    Slvs_System system{};
    if (drag) {
      const auto& dragged = pointOf(drag->point);
      params[dragged.u - 1].val = drag->x;
      params[dragged.v - 1].val = drag->y;
      system.dragged[0] = dragged.u;
      system.dragged[1] = dragged.v;
    }
    std::vector<Slvs_Entity> entities = entities_;
    std::vector<Slvs_hConstraint> failed(constraints.size() + 1);
    system.param = params.data();
    system.params = static_cast<int>(params.size());
    system.entity = entities.data();
    system.entities = static_cast<int>(entities.size());
    system.constraint = constraints.data();
    system.constraints = static_cast<int>(constraints.size());
    system.failed = failed.data();
    system.faileds = static_cast<int>(failed.size());
    system.calculateFaileds = 0;
    Slvs_Solve(&system, sketchGroup);

    Run run;
    run.independent = system.result == SLVS_RESULT_OKAY;
    run.dof = system.dof;
    for (const Slvs_Param& p : params) {
      run.values.push_back(p.val);
    }
    // The solver gives one verdict, "inconsistent", both for constraints that
    // contradict each other and for constraints that repeat each other and are
    // all satisfied. Only the geometry it returns tells the two apart.
    run.satisfied = run.independent;
    if (system.result == SLVS_RESULT_INCONSISTENT) {
      const auto holds = [&](const std::vector<double>& values) {
        return std::all_of(values.begin(), values.end(), [&](double value) { return std::abs(value) <= tolerance(); });
      };
      run.satisfied = std::all_of(chosen.begin(), chosen.end(), [&](std::size_t index) { return holds(equations(built_[index], run.values)); }) &&
                      std::all_of(ellipses_.begin(), ellipses_.end(), [&](const auto& entry) { return holds(ownEquations(entry.second, run.values)); });
    }
    return run;
  }

  // The equations of a constraint, each a signed length that is null when the
  // constraint holds. They are smooth around a solution, so that their
  // derivatives tell which constraints depend on one another.
  std::vector<double> equations(const Built& built, const std::vector<double>& in) const {
    const Constraint& c = built.source;
    const auto ref = [&](std::size_t index) { return c.refs.at(index); };
    const auto p = [&](std::size_t index) { return at(ref(index), in); };
    const auto direction = [&](std::size_t index) {
      const Line& line = lineOf(ref(index));
      return minus(at(line.p2, in), at(line.p1, in));
    };
    const auto toLine = [&](const Vec& from, std::size_t index) {
      const Line& line = lineOf(ref(index));
      return offLine(from, at(line.p1, in), at(line.p2, in));
    };
    const auto centre = [&](std::size_t index) { return at(circleOf(ref(index)).centre, in); };
    const auto radius = [&](std::size_t index) { return radiusOf(circleOf(ref(index)), in); };
    // The sine or cosine of the angle between two vectors, as a length.
    const auto turned = [&](double product, const Vec& a, const Vec& b) {
      return product / std::max(norm(a) * norm(b), 1e-300) * std::max(norm(a), norm(b));
    };

    if (c.type == "coincident") {
      return {p(0)[0] - p(1)[0], p(0)[1] - p(1)[1]};
    }
    if (c.type == "horizontal") {
      return {direction(0)[1]};
    }
    if (c.type == "vertical") {
      return {direction(0)[0]};
    }
    if (c.type == "parallel") {
      return {turned(cross(direction(0), direction(1)), direction(0), direction(1))};
    }
    if (c.type == "perpendicular") {
      return {turned(dot(direction(0), direction(1)), direction(0), direction(1))};
    }
    if (c.type == "equal") {
      return {norm(direction(0)) - norm(direction(1))};
    }
    if (c.type == "equalRadius" && ellipses_.contains(ref(0))) {
      const Axes first = axesOf(ellipseOf(ref(0)), in);
      const Axes second = axesOf(ellipseOf(ref(1)), in);
      return {first.a - second.a, first.b - second.b};
    }
    if (c.type == "equalRadius") {
      return {radius(0) - radius(1)};
    }
    if (isEllipseImage(c)) {
      const Vec a = valueOf(ellipseOf(ref(0)).major, in);
      const Vec b = valueOf(ellipseOf(ref(1)).major, in);
      std::vector<double> result;
      if (c.type == "symmetric") {
        const Vec along = direction(2);
        result = {toLine({(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0}, 2), dot(minus(a, b), along) / std::max(norm(along), 1e-300)};
      } else if (c.type == "translated") {
        const Vec moved = minus(b, a);
        const double length = std::max(norm(direction(2)), 1e-300);
        result = {dot(moved, direction(2)) / length - c.value, cross(direction(2), moved) / length};
      } else {
        const double angle = c.value * std::numbers::pi / 180.0;
        const Vec arm = minus(a, p(2));
        result = {b[0] - p(2)[0] - (std::cos(angle) * arm[0] - std::sin(angle) * arm[1]),
                  b[1] - p(2)[1] - (std::sin(angle) * arm[0] + std::cos(angle) * arm[1])};
      }
      result.push_back(axesOf(ellipseOf(ref(0)), in).b - axesOf(ellipseOf(ref(1)), in).b);
      return result;
    }
    if (c.type == "tangent" && (ellipses_.contains(ref(0)) || ellipses_.contains(ref(1))) && !lines_.contains(ref(0)) && !lines_.contains(ref(1))) {
      const bool firstIsEllipse = ellipses_.contains(ref(0));
      const Axes first = axesOf(ellipseOf(ref(firstIsEllipse ? 0 : 1)), in);
      const Axes second = conicOf(ref(firstIsEllipse ? 1 : 0), in);
      if (built.atCommonEnd) {
        const Vec end = at(built.tangentAt, in);
        const Vec n1 = conicNormal(first, conicParameter(first, end));
        const Vec n2 = conicNormal(second, conicParameter(second, end));
        return {turned(cross(n1, n2), n1, n2)};
      }
      return {conicGap(first, second, valueOf(built.touch, in))};
    }
    if (c.type == "tangent" && (ellipses_.contains(ref(0)) || ellipses_.contains(ref(1)))) {
      const bool firstIsLine = lines_.contains(ref(0));
      const Axes axes = axesOf(ellipseOf(ref(firstIsLine ? 1 : 0)), in);
      const Vec along = direction(firstIsLine ? 0 : 1);
      const double length = std::max(norm(along), 1e-300);
      const Vec n{-along[1] / length, along[0] / length};
      const Line& line = lineOf(ref(firstIsLine ? 0 : 1));
      const double apart = dot(n, minus(axes.centre, at(line.p1, in)));
      return {std::abs(apart) - std::hypot(axes.a * dot(n, axes.u), axes.b * dot(n, axes.v))};
    }
    if (c.type == "pointOnCircle" && ellipses_.contains(ref(1))) {
      return {offEllipse(ellipseOf(ref(1)), p(0), in)};
    }
    if (c.type == "majorRadius" || c.type == "minorRadius") {
      const Axes axes = axesOf(ellipseOf(ref(0)), in);
      return {(c.type == "majorRadius" ? axes.a : axes.b) - std::abs(c.value)};
    }
    if (c.type == "ellipseAngle") {
      const Axes axes = axesOf(ellipseOf(ref(0)), in);
      const double angle = c.value * std::numbers::pi / 180.0;
      return {cross({std::cos(angle), std::sin(angle)}, axes.u) * axes.a};
    }
    if (c.type == "tangent") {
      const bool firstIsLine = lines_.contains(ref(0));
      if (firstIsLine || lines_.contains(ref(1))) {
        const std::size_t line = firstIsLine ? 0 : 1;
        const std::size_t round = 1 - line;
        if (built.atCommonEnd) {
          const Vec spoke = minus(at(built.tangentAt, in), centre(round));
          return {turned(dot(direction(line), spoke), direction(line), spoke)};
        }
        return {std::abs(toLine(centre(round), line)) - radius(round)};
      }
      if (built.atCommonEnd) {
        const Vec first = minus(centre(0), at(built.tangentAt, in));
        const Vec second = minus(centre(1), at(built.tangentAt, in));
        return {turned(cross(first, second), first, second)};
      }
      const double apart = norm(minus(centre(0), centre(1)));
      const double outside = apart - radius(0) - radius(1);
      const double inside = apart - std::abs(radius(0) - radius(1));
      return {std::abs(outside) < std::abs(inside) ? outside : inside};
    }
    if (c.type == "pointOnLine") {
      return {toLine(p(0), 1)};
    }
    if (c.type == "pointOnCircle") {
      return {norm(minus(p(0), centre(1))) - radius(1)};
    }
    if (c.type == "midpoint" && circles_.contains(ref(1))) {
      const Vec middle = middleOf(circleOf(ref(1)), in);
      return {p(0)[0] - middle[0], p(0)[1] - middle[1]};
    }
    if (c.type == "midpoint") {
      const Line& line = lineOf(ref(1));
      const Vec a = at(line.p1, in);
      const Vec b = at(line.p2, in);
      return {p(0)[0] - (a[0] + b[0]) / 2.0, p(0)[1] - (a[1] + b[1]) / 2.0};
    }
    if (c.type == "fixed" && ellipses_.contains(ref(0))) {
      const Ellipse& shape = ellipseOf(ref(0));
      const Vec centre = at(shape.centre, initial_);
      const Vec major = valueOf(shape.major, initial_);
      const Vec centreNow = at(shape.centre, in);
      const Vec majorNow = valueOf(shape.major, in);
      std::vector<double> result{centreNow[0] - centre[0], centreNow[1] - centre[1], majorNow[0] - major[0], majorNow[1] - major[1],
                                 axesOf(shape, in).b - axesOf(shape, initial_).b};
      if (shape.partial()) {
        for (const std::uint32_t end : {shape.start, shape.end}) {
          result.push_back(offLine(at(end, in), centre, at(end, initial_)));
        }
      }
      return result;
    }
    if (c.type == "fixed") {
      const Vec placed = at(ref(0), initial_);
      return {p(0)[0] - placed[0], p(0)[1] - placed[1]};
    }
    if (c.type == "distance") {
      return {norm(minus(p(0), p(1))) - std::abs(c.value)};
    }
    if (c.type == "length") {
      return {norm(direction(0)) - std::abs(c.value)};
    }
    if (c.type == "hdistance") {
      return {p(0)[0] - p(1)[0] - built.signedValue};
    }
    if (c.type == "vdistance") {
      return {p(0)[1] - p(1)[1] - built.signedValue};
    }
    if (c.type == "pointLineDistance") {
      return {-toLine(p(0), 1) - built.signedValue};
    }
    if (c.type == "diameter") {
      return {2.0 * radius(0) - std::abs(c.value)};
    }
    if (c.type == "radius") {
      return {radius(0) - std::abs(c.value)};
    }
    if (c.type == "angle") {
      const double cosine = c.sector[0] * c.sector[1] * dot(direction(0), direction(1)) /
                            std::max(norm(direction(0)) * norm(direction(1)), 1e-300);
      return {(cosine - std::cos(c.value * std::numbers::pi / 180.0)) * std::max(norm(direction(0)), norm(direction(1)))};
    }
    if (c.type == "horizontalAlignment") {
      return {p(0)[1] - p(1)[1]};
    }
    if (c.type == "verticalAlignment") {
      return {p(0)[0] - p(1)[0]};
    }
    if (c.type == "constantLength") {
      const Line& line = lineOf(ref(0));
      return {norm(direction(0)) - lengthOf(line, initial_)};
    }
    if (c.type == "constantAngle") {
      const Line& line = lineOf(ref(0));
      const Vec kept = minus(at(line.p2, initial_), at(line.p1, initial_));
      return {cross(kept, direction(0)) / std::max(norm(kept), 1e-300)};
    }
    if (c.type == "rigidSet") {
      const RigidLinks links = rigidLinks(c);
      std::vector<double> result;
      result.reserve(1 + 2 * links.placed.size() + links.radii.size());
      if (links.span > 0.0) {
        const Vec a = at(links.anchors[0], in);
        const Vec b = at(links.anchors[1], in);
        const Vec along = minus(b, a);
        result.push_back(norm(along) - links.span);
        for (const auto& placed : links.placed) {
          const Vec where = at(placed.point, in);
          result.push_back(dot(minus(where, a), along) / std::max(norm(along), 1e-300) - placed.along);
          result.push_back(offLine(where, a, b) - placed.left);
        }
      }
      for (const auto& [round, radius] : links.radii) {
        result.push_back(radiusOf(circleOf(round), in) - radius);
      }
      return result;
    }
    if (c.type == "offset" && lines_.contains(ref(0))) {
      const Line& base = lineOf(ref(0));
      const Line& copy = lineOf(ref(1));
      const double length = std::max(norm(direction(0)), 1e-300);
      std::vector<double> values{toLine(at(copy.p1, in), 0) - c.value, toLine(at(copy.p2, in), 0) - c.value};
      if (c.ends == "first" || c.ends == "both") {
        values.push_back(dot(minus(at(copy.p1, in), at(base.p1, in)), direction(0)) / length);
      }
      if (c.ends == "second" || c.ends == "both") {
        values.push_back(dot(minus(at(copy.p2, in), at(base.p2, in)), direction(0)) / length);
      }
      return values;
    }
    if (c.type == "offset") {
      const Circle& base = circleOf(ref(0));
      const Circle& copy = circleOf(ref(1));
      std::vector<double> values;
      if (!built.sharedCentre) {
        values = {centre(0)[0] - centre(1)[0], centre(0)[1] - centre(1)[1]};
      }
      values.push_back(radius(1) - radius(0) - c.value);
      const auto level = [&](std::uint32_t copied, std::uint32_t original) {
        const Vec spoke = minus(at(original, in), centre(0));
        values.push_back(cross(spoke, minus(at(copied, in), centre(0))) / std::max(norm(spoke), 1e-300));
      };
      if (c.ends == "first" || c.ends == "both") {
        level(copy.start, base.start);
      }
      if (c.ends == "second" || c.ends == "both") {
        level(copy.end, base.end);
      }
      return values;
    }
    if (c.type == "translated") {
      const Vec moved = minus(p(1), p(0));
      const double length = std::max(norm(direction(2)), 1e-300);
      return {dot(moved, direction(2)) / length - c.value, cross(direction(2), moved) / length};
    }
    if (c.type == "rotated") {
      const double angle = c.value * std::numbers::pi / 180.0;
      const Vec arm = minus(p(0), p(2));
      return {p(1)[0] - p(2)[0] - (std::cos(angle) * arm[0] - std::sin(angle) * arm[1]),
              p(1)[1] - p(2)[1] - (std::sin(angle) * arm[0] + std::cos(angle) * arm[1])};
    }
    if (c.type == "collinear") {
      const Line& second = lineOf(ref(1));
      return {toLine(at(second.p1, in), 0), toLine(at(second.p2, in), 0)};
    }
    if (c.type == "concentric") {
      const Vec first = at(centreOf(ref(0)), in);
      const Vec second = at(centreOf(ref(1)), in);
      return {first[0] - second[0], first[1] - second[1]};
    }
    if (c.type == "symmetric") {
      const Vec across = minus(p(0), p(1));
      const Vec middle{(p(0)[0] + p(1)[0]) / 2.0, (p(0)[1] + p(1)[1]) / 2.0};
      const Vec along = direction(2);
      return {toLine(middle, 2), dot(across, along) / std::max(norm(along), 1e-300)};
    }
    if (c.type == "symmetricX") {
      return {p(0)[0] - p(1)[0], p(0)[1] + p(1)[1]};
    }
    if (c.type == "symmetricY") {
      return {p(0)[0] + p(1)[0], p(0)[1] - p(1)[1]};
    }
    if (c.type == "splineTangent") {
      return {};
    }
    throw std::invalid_argument("unknown constraint type: " + c.type);
  }

  // The point half-way along an arc, which runs counter-clockwise from its start to its end.
  Vec middleOf(const Circle& arc, const std::vector<double>& in) const {
    const Vec centre = at(arc.centre, in);
    const Vec first = minus(at(arc.start, in), centre);
    const Vec last = minus(at(arc.end, in), centre);
    double sweep = std::atan2(cross(first, last), dot(first, last));
    if (sweep <= 0.0) {
      sweep += 2.0 * std::numbers::pi;
    }
    const double c = std::cos(sweep / 2.0);
    const double s = std::sin(sweep / 2.0);
    return {centre[0] + c * first[0] - s * first[1], centre[1] + s * first[0] + c * first[1]};
  }

  void dependOnPoint(std::uint32_t id, std::set<Slvs_hParam>& on) const {
    if (const auto found = points_.find(id); found != points_.end()) {
      on.insert(found->second.u);
      on.insert(found->second.v);
    }
  }
  // The parameters the position, the size or the direction of an entity depends on.
  void dependOn(std::uint32_t id, std::set<Slvs_hParam>& on) const {
    dependOnPoint(id, on);
    if (const auto shape = ellipses_.find(id); shape != ellipses_.end()) {
      dependOnPoint(shape->second.centre, on);
      on.insert({shape->second.major.u, shape->second.major.v, shape->second.minor.u, shape->second.minor.v});
      if (shape->second.partial()) {
        dependOnPoint(shape->second.start, on);
        dependOnPoint(shape->second.end, on);
      }
    }
    if (const auto line = lines_.find(id); line != lines_.end()) {
      dependOnPoint(line->second.p1, on);
      dependOnPoint(line->second.p2, on);
    }
    if (const auto circle = circles_.find(id); circle != circles_.end()) {
      dependOnPoint(circle->second.centre, on);
      if (circle->second.isArc()) {
        dependOnPoint(circle->second.start, on);
        dependOnPoint(circle->second.end, on);
      } else {
        on.insert(circle->second.radius);
      }
    }
  }

  // The equations are those of the constraints, then one for each arc, whose
  // two ends are as far from its centre, and those of each ellipse. An equation is only differentiated by
  // the unknowns of the entities its constraint refers to: the cost grows with
  // the number of constraints, not with its product by the number of unknowns.
  Derivatives derivatives(const std::vector<double>& solution) const {
    std::vector<int> columnOf(params_.size(), -1);
    for (std::size_t k = 0; k < unknowns_.size(); ++k) {
      columnOf[unknowns_[k] - 1] = static_cast<int>(k);
    }
    Derivatives result;
    std::vector<double> moved = solution;
    const double step = 1e-6 * std::max(1.0, scale_);
    const auto differentiate = [&](std::size_t owner, const std::set<Slvs_hParam>& on, const auto& evaluate) {
      const std::size_t first = result.rows.size();
      const std::size_t count = evaluate(solution).size();
      result.rows.resize(first + count, std::vector<double>(unknowns_.size(), 0.0));
      result.owner.resize(first + count, owner);
      for (const Slvs_hParam unknown : on) {
        const int column = columnOf[unknown - 1];
        if (column < 0) {
          continue;
        }
        moved[unknown - 1] = solution[unknown - 1] + step;
        const auto forward = evaluate(moved);
        moved[unknown - 1] = solution[unknown - 1] - step;
        const auto back = evaluate(moved);
        moved[unknown - 1] = solution[unknown - 1];
        for (std::size_t row = 0; row < count; ++row) {
          result.rows[first + row][static_cast<std::size_t>(column)] = (forward[row] - back[row]) / (2.0 * step);
        }
      }
    };
    for (std::size_t index = 0; index < built_.size(); ++index) {
      std::set<Slvs_hParam> on;
      for (const std::uint32_t ref : built_[index].source.refs) {
        dependOn(ref, on);
      }
      differentiate(index, on, [&](const std::vector<double>& values) { return equations(built_[index], values); });
    }
    for (const auto& entry : circles_) {
      const Circle& circle = entry.second;
      if (circle.isArc()) {
        std::set<Slvs_hParam> on;
        dependOn(entry.first, on);
        differentiate(built_.size(), on, [&](const std::vector<double>& values) {
          return std::vector<double>{norm(minus(at(circle.start, values), at(circle.centre, values))) -
                                     norm(minus(at(circle.end, values), at(circle.centre, values)))};
        });
      }
    }
    for (const auto& entry : ellipses_) {
      std::set<Slvs_hParam> on;
      dependOn(entry.first, on);
      differentiate(built_.size(), on, [&](const std::vector<double>& values) { return ownEquations(entry.second, values); });
    }
    return result;
  }

  // Gaussian elimination with full pivoting, on rows that all have `columns`
  // values; a pivot a million times smaller than the first is the noise of
  // the differences above. With `whole`, the pivot columns are cleared in
  // every row, so that each pivot row gives one unknown in terms of those
  // left without a pivot.
  static Reduced reduce(const std::vector<const std::vector<double>*>& rows, const std::vector<std::size_t>& columns, bool whole) {
    Reduced result;
    result.columns = columns.size();
    const std::size_t width = columns.size();
    result.values.reserve(rows.size() * width);
    for (const auto* row : rows) {
      for (const std::size_t column : columns) {
        result.values.push_back((*row)[column]);
      }
    }
    std::vector<double>& values = result.values;
    std::vector<char> usedRow(rows.size(), 0);
    std::vector<char> usedColumn(width, 0);
    double first = 0.0;
    while (true) {
      double best = 0.0;
      std::size_t pivotRow = 0;
      std::size_t pivotColumn = 0;
      for (std::size_t row = 0; row < rows.size(); ++row) {
        if (usedRow[row] != 0) {
          continue;
        }
        const double* line = &values[row * width];
        for (std::size_t column = 0; column < width; ++column) {
          if (usedColumn[column] == 0 && std::abs(line[column]) > best) {
            best = std::abs(line[column]);
            pivotRow = row;
            pivotColumn = column;
          }
        }
      }
      if (result.rank == 0) {
        first = best;
      }
      if (!(best > 1e-6 * first) || !(best > 0.0)) {
        break;
      }
      ++result.rank;
      usedRow[pivotRow] = 1;
      usedColumn[pivotColumn] = 1;
      result.pivotRow.push_back(pivotRow);
      result.pivotColumn.push_back(pivotColumn);
      const double* pivot = &values[pivotRow * width];
      for (std::size_t row = 0; row < rows.size(); ++row) {
        if (row == pivotRow || (usedRow[row] != 0 && !whole)) {
          continue;
        }
        double* line = &values[row * width];
        const double factor = line[pivotColumn] / pivot[pivotColumn];
        if (factor == 0.0) {
          continue;
        }
        for (std::size_t column = 0; column < width; ++column) {
          if (usedColumn[column] == 0) {
            line[column] -= factor * pivot[column];
          }
        }
        line[pivotColumn] = 0.0;
      }
    }
    return result;
  }

  // The rank of the equations of the chosen constraints and of the arcs.
  int rankOf(const Derivatives& all, const std::vector<std::size_t>& chosen) const {
    std::vector<char> in(built_.size() + 1, 0);
    in[built_.size()] = 1;
    for (const std::size_t index : chosen) {
      in[index] = 1;
    }
    std::vector<const std::vector<double>*> rows;
    for (std::size_t row = 0; row < all.rows.size(); ++row) {
      if (in[all.owner[row]] != 0) {
        rows.push_back(&all.rows[row]);
      }
    }
    std::vector<std::size_t> columns(unknowns_.size());
    for (std::size_t k = 0; k < columns.size(); ++k) {
      columns[k] = k;
    }
    return reduce(rows, columns, false).rank;
  }

  // The number of independent equations, those of one constraint left out.
  int rank(const Derivatives& all, std::size_t except) const {
    std::vector<const std::vector<double>*> rows;
    for (std::size_t row = 0; row < all.rows.size(); ++row) {
      if (all.owner[row] != except || except == built_.size()) {
        rows.push_back(&all.rows[row]);
      }
    }
    std::vector<std::size_t> columns(unknowns_.size());
    for (std::size_t k = 0; k < columns.size(); ++k) {
      columns[k] = k;
    }
    return reduce(rows, columns, false).rank;
  }

  // What the constraints leave each point and each curve free to do. The
  // motions that change no equation to the first order are the combinations
  // of one vector for each unknown without a pivot, and a point is free along
  // the directions those vectors move it in. Unknowns that no equation ties
  // together, directly or through others, are worked out apart: the cost is
  // the sum of the cubes of the sizes of those groups, not the cube of the sum.
  void report(Outcome& outcome, const Sketch& sketch, const Derivatives& all) const {
    constexpr double still = 1e-6;
    const std::size_t count = unknowns_.size();
    std::vector<std::size_t> group(count);
    for (std::size_t k = 0; k < count; ++k) {
      group[k] = k;
    }
    const auto root = [&](std::size_t k) {
      while (group[k] != k) {
        group[k] = group[group[k]];
        k = group[k];
      }
      return k;
    };
    std::vector<std::size_t> rowGroup(all.rows.size(), count);
    for (std::size_t row = 0; row < all.rows.size(); ++row) {
      for (std::size_t column = 0; column < count; ++column) {
        if (all.rows[row][column] != 0.0) {
          if (rowGroup[row] == count) {
            rowGroup[row] = root(column);
          } else {
            group[root(column)] = root(rowGroup[row]);
          }
        }
      }
    }
    std::map<std::size_t, std::vector<std::size_t>> columnsOf;
    for (std::size_t column = 0; column < count; ++column) {
      columnsOf[root(column)].push_back(column);
    }
    std::map<std::size_t, std::vector<const std::vector<double>*>> rowsOf;
    for (std::size_t row = 0; row < all.rows.size(); ++row) {
      if (rowGroup[row] != count) {
        rowsOf[root(rowGroup[row])].push_back(&all.rows[row]);
      }
    }
    // For each unknown, what each motion of its group changes it by.
    std::vector<std::vector<double>> moves(count);
    for (const auto& [key, columns] : columnsOf) {
      const Reduced reduced = reduce(rowsOf[key], columns, true);
      std::vector<char> hasPivot(columns.size(), 0);
      for (const std::size_t column : reduced.pivotColumn) {
        hasPivot[column] = 1;
      }
      for (std::size_t loose = 0; loose < columns.size(); ++loose) {
        if (hasPivot[loose] != 0) {
          continue;
        }
        for (std::size_t column = 0; column < columns.size(); ++column) {
          moves[columns[column]].push_back(column == loose ? 1.0 : 0.0);
        }
        for (std::size_t k = 0; k < reduced.pivotRow.size(); ++k) {
          const std::size_t row = reduced.pivotRow[k];
          const std::size_t column = reduced.pivotColumn[k];
          moves[columns[column]].back() = -reduced.at(row, loose) / reduced.at(row, column);
        }
      }
    }
    std::map<Slvs_hParam, std::size_t> columnOf;
    for (std::size_t k = 0; k < count; ++k) {
      columnOf[unknowns_[k]] = k;
    }
    const auto statusOf = [&](std::uint32_t id) {
      PointStatus status{id, 0, {0.0, 0.0}, {}};
      const Point& point = pointOf(id);
      const auto u = columnOf.find(point.u);
      const auto v = columnOf.find(point.v);
      if (u == columnOf.end() || v == columnOf.end()) {
        return status;
      }
      // The directions the motions move the point in span a line or the plane:
      // the two eigenvalues of the sum of their squares tell which.
      const std::vector<double>& alongX = moves[u->second];
      const std::vector<double>& alongY = moves[v->second];
      double xx = 0.0;
      double xy = 0.0;
      double yy = 0.0;
      for (const double move : alongX) {
        xx += move * move;
      }
      for (const double move : alongY) {
        yy += move * move;
      }
      if (root(u->second) == root(v->second)) {
        for (std::size_t k = 0; k < alongX.size(); ++k) {
          xy += alongX[k] * alongY[k];
        }
      }
      const double spread = std::hypot((xx - yy) / 2.0, xy);
      const double larger = (xx + yy) / 2.0 + spread;
      const double smaller = (xx + yy) / 2.0 - spread;
      if (!(std::sqrt(std::max(larger, 0.0)) > still)) {
        return status;
      }
      if (smaller > still * still * larger) {
        status.dof = 2;
        return status;
      }
      status.dof = 1;
      const double angle = 0.5 * std::atan2(2.0 * xy, xx - yy);
      status.direction = {std::cos(angle), std::sin(angle)};
      for (double& component : status.direction) {
        component = std::abs(component) < 1e-9 ? 0.0 : component;
      }
      // Of the two opposite unit vectors, the one that points to positive x, or straight up.
      if (status.direction[0] < 0.0 || (status.direction[0] == 0.0 && status.direction[1] < 0.0)) {
        status.direction = {-status.direction[0], -status.direction[1]};
      }
      return status;
    };
    const auto held = [&](std::uint32_t id) { return statusOf(id).dof == 0; };
    // How many independent motions some unknowns have together: the rank of
    // their moves, group by group, since motions of different groups are apart.
    const auto freedom = [&](const std::vector<Slvs_hParam>& params) {
      std::map<std::size_t, std::vector<std::vector<double>>> byGroup;
      for (const Slvs_hParam param : params) {
        const auto column = columnOf.find(param);
        if (column == columnOf.end()) {
          continue;
        }
        std::vector<double> row = moves[column->second];
        // Noise of the differences would otherwise count as a motion.
        for (double& move : row) {
          move = std::abs(move) > still ? move : 0.0;
        }
        byGroup[root(column->second)].push_back(std::move(row));
      }
      int dof = 0;
      for (const auto& [key, rows] : byGroup) {
        std::vector<const std::vector<double>*> pointers;
        for (const auto& row : rows) {
          pointers.push_back(&row);
        }
        std::vector<std::size_t> columns(rows.front().size());
        for (std::size_t k = 0; k < columns.size(); ++k) {
          columns[k] = k;
        }
        dof += columns.empty() ? 0 : reduce(pointers, columns, false).rank;
      }
      return dof;
    };
    const auto unknownsOfPoints = [&](const std::vector<std::uint32_t>& ids) {
      std::vector<Slvs_hParam> params;
      for (const std::uint32_t id : ids) {
        params.push_back(pointOf(id).u);
        params.push_back(pointOf(id).v);
      }
      return params;
    };
    // The entities the constraints of the conflict, or the redundant ones, refer to.
    const std::set<std::uint32_t> failed(outcome.failed.begin(), outcome.failed.end());
    const std::set<std::uint32_t> redundant(outcome.redundant.begin(), outcome.redundant.end());
    std::set<std::uint32_t> inConflict;
    std::set<std::uint32_t> overconstrained;
    for (const Built& built : built_) {
      const Constraint& constraint = built.source;
      const std::string state = failed.contains(constraint.id) ? "conflicting" : redundant.contains(constraint.id) ? "redundant" : "ok";
      outcome.constraints.push_back({constraint.id, state});
      if (state == "ok") {
        continue;
      }
      for (const std::uint32_t ref : constraint.refs) {
        if (ref != originPoint && ref < firstReservedId) {
          (state == "conflicting" ? inConflict : overconstrained).insert(ref);
        }
      }
    }
    const auto stateOf = [&](const Entity& entity, int dof, int alone) -> std::string {
      std::vector<std::uint32_t> ids{entity.id};
      if (entity.type == "line" || entity.type == "arc" || (entity.type == "ellipse" && entity.p1 != 0)) {
        ids.insert(ids.end(), {entity.p1, entity.p2});
      }
      if (entity.type == "circle" || entity.type == "arc" || entity.type == "ellipse") {
        ids.push_back(entity.center);
      }
      ids.insert(ids.end(), entity.points.begin(), entity.points.end());
      const auto marked = [&](const std::set<std::uint32_t>& set) {
        return std::any_of(ids.begin(), ids.end(), [&](std::uint32_t id) { return set.contains(id); });
      };
      if (marked(inConflict)) {
        return "conflicting";
      }
      if (marked(overconstrained)) {
        return "overconstrained";
      }
      return dof == 0 ? "fully" : dof >= alone ? "unconstrained" : "partially";
    };
    for (const Entity& entity : sketch.entities) {
      if (entity.type == "point") {
        PointStatus status = statusOf(entity.id);
        status.state = stateOf(entity, status.dof, 2);
        outcome.points.push_back(status);
      } else if (entity.type == "line") {
        const int dof = freedom(unknownsOfPoints({entity.p1, entity.p2}));
        outcome.curves.push_back({entity.id, held(entity.p1) && held(entity.p2), dof, stateOf(entity, dof, 4)});
      } else if (entity.type == "arc") {
        const int dof = freedom(unknownsOfPoints({entity.center, entity.p1, entity.p2}));
        outcome.curves.push_back({entity.id, held(entity.center) && held(entity.p1) && held(entity.p2), dof, stateOf(entity, dof, 5)});
      } else if (entity.type == "ellipse") {
        const Ellipse& shape = ellipses_.at(entity.id);
        std::vector<std::uint32_t> ids{shape.centre};
        if (shape.partial()) {
          ids.insert(ids.end(), {shape.start, shape.end});
        }
        std::vector<Slvs_hParam> params = unknownsOfPoints(ids);
        params.insert(params.end(), {shape.major.u, shape.major.v, shape.minor.u, shape.minor.v});
        const int dof = freedom(params);
        outcome.curves.push_back({entity.id, dof == 0, dof, stateOf(entity, dof, shape.partial() ? 7 : 5)});
      } else if (entity.type == "spline") {
        const int dof = freedom(unknownsOfPoints(entity.points));
        const bool still = std::all_of(entity.points.begin(), entity.points.end(), [&](std::uint32_t id) { return held(id); });
        outcome.curves.push_back({entity.id, still, dof, stateOf(entity, dof, 2 * static_cast<int>(entity.points.size()))});
      } else {
        const Slvs_hParam radiusParam = circles_.at(entity.id).radius;
        const std::vector<double>& radius = moves[columnOf.at(radiusParam)];
        const bool sized = std::none_of(radius.begin(), radius.end(), [&](double move) { return std::abs(move) > still; });
        std::vector<Slvs_hParam> params = unknownsOfPoints({entity.center});
        params.push_back(radiusParam);
        const int dof = freedom(params);
        outcome.curves.push_back({entity.id, held(entity.center) && sized, dof, stateOf(entity, dof, 3)});
      }
    }
  }

  void add(Built& built, int type, double value, Slvs_hEntity ptA, Slvs_hEntity ptB, Slvs_hEntity entityA,
           Slvs_hEntity entityB, bool other = false, bool other2 = false) {
    auto constraint = Slvs_MakeConstraint(0, sketchGroup, type, workplane_, value, ptA, ptB, entityA, entityB);
    constraint.other = other ? 1 : 0;
    constraint.other2 = other2 ? 1 : 0;
    built.parts.push_back(constraint);
  }

  // A point of the sketch on a line, as a null distance to it. The solver's
  // own point-on-line adds an unknown, the position along the line, that it
  // starts from zero at every solve: the point then creeps towards the first
  // end of the line each time the sketch is solved.
  void onLine(Built& built, Slvs_hEntity point, Slvs_hEntity line) {
    add(built, SLVS_C_PT_LINE_DISTANCE, 0.0, point, 0, line, 0);
  }

  // A point on an ellipse by de La Hire's construction, returning its two helpers: `outer` on the circle
  // of the major radius and `inner` on that of the minor one, on one ray from the centre, the point level
  // with `outer` across the minor axis and with `inner` across the major one; no equation degenerates at
  // the vertices. With `offVertex`, helpers that would start on an axis start a little off it, where the
  // solver's first step is singular when a tangent shares the end; elsewhere the start is kept exact,
  // since the point would take part of the step back.
  Hire onEllipse(Built& built, Slvs_hEntity target, const Vec& where, const Ellipse& shape, bool offVertex = false) {
    const Axes axes = axesOf(shape, values());
    const Vec d = minus(where, axes.centre);
    double t = std::atan2(dot(d, axes.v) / axes.b, dot(d, axes.u) / axes.a);
    if (offVertex && std::abs(std::sin(2.0 * t)) < 1e-6) {
      t += 1e-3;
    }
    const auto onCircle = [&](double r) {
      return Vec{axes.centre[0] + r * (std::cos(t) * axes.u[0] + std::sin(t) * axes.v[0]),
                 axes.centre[1] + r * (std::cos(t) * axes.u[1] + std::sin(t) * axes.v[1])};
    };
    const Point outer = helper(built, onCircle(axes.a));
    const Point inner = helper(built, onCircle(axes.b));
    const Slvs_hEntity centre = pointOf(shape.centre).entity;
    const auto toOuter = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, centre, outer.entity));
    const auto toInner = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, centre, inner.entity));
    add(built, SLVS_C_EQUAL_LENGTH_LINES, 0.0, 0, 0, toOuter, shape.majorAxis);
    add(built, SLVS_C_EQUAL_LENGTH_LINES, 0.0, 0, 0, toInner, shape.minorAxis);
    onLine(built, inner.entity, toOuter);
    // Distances to a line are signed in a workplane, so these do not let the point flip across an axis.
    add(built, SLVS_C_EQ_PT_LN_DISTANCES, 0.0, target, outer.entity, shape.minorAxis, shape.minorAxis);
    add(built, SLVS_C_EQ_PT_LN_DISTANCES, 0.0, target, inner.entity, shape.majorAxis, shape.majorAxis);
    return {outer, inner};
  }
  Hire onEllipse(Built& built, std::uint32_t pointId, const Ellipse& shape, bool offVertex = false) {
    return onEllipse(built, pointOf(pointId).entity, at(pointId, values()), shape, offVertex);
  }

  // A line touches an ellipse at a helper point on both, where the normal of
  // the ellipse is square to the line. In the frame of the axes the normal at
  // the point of `outer` (a cos t, a sin t) and `inner` (b cos t, b sin t) runs
  // along (b cos t, a sin t): from the centre to a point level with `inner`
  // across the minor axis and with `outer` across the major one.
  void tangentToEllipse(Built& built, const Line& line, const Ellipse& shape) {
    const std::vector<double> now = values();
    const Axes axes = axesOf(shape, now);
    const Vec along = minus(at(line.p2, now), at(line.p1, now));
    const double length = norm(along);
    if (!(length > 0.0)) {
      throw std::invalid_argument("a line without length cannot be made tangent");
    }
    const Vec n{-along[1] / length, along[0] / length};
    const Vec across{dot(n, axes.u), dot(n, axes.v)};
    const double reach = std::hypot(axes.a * across[0], axes.b * across[1]);
    // The touching point on the side of the line.
    const double side = dot(n, minus(axes.centre, at(line.p1, now))) > 0.0 ? -1.0 : 1.0;
    const double x = side * axes.a * axes.a * across[0] / reach;
    const double y = side * axes.b * axes.b * across[1] / reach;
    const Vec where{axes.centre[0] + x * axes.u[0] + y * axes.v[0], axes.centre[1] + x * axes.u[1] + y * axes.v[1]};
    const Point touch = helper(built, where);
    const auto [outer, inner] = onEllipse(built, touch.entity, where, shape);
    onLine(built, touch.entity, line.entity);
    add(built, SLVS_C_PERPENDICULAR, 0.0, 0, 0, normalOf(built, shape, outer, inner), line.entity);
  }

  // A segment from the centre of an ellipse along its normal at the point of the helpers `outer` and `inner`: to a
  // point level with `inner` across the minor axis and with `outer` across the major one.
  Slvs_hEntity normalOf(Built& built, const Ellipse& shape, const Point& outer, const Point& inner) {
    const std::vector<double> now = values();
    const Axes axes = axesOf(shape, now);
    const double nx = dot(minus(valueOf(inner, now), axes.centre), axes.u);
    const double ny = dot(minus(valueOf(outer, now), axes.centre), axes.v);
    const Point normal = helper(built, {axes.centre[0] + nx * axes.u[0] + ny * axes.v[0], axes.centre[1] + nx * axes.u[1] + ny * axes.v[1]});
    add(built, SLVS_C_EQ_PT_LN_DISTANCES, 0.0, normal.entity, inner.entity, shape.minorAxis, shape.minorAxis);
    add(built, SLVS_C_EQ_PT_LN_DISTANCES, 0.0, normal.entity, outer.entity, shape.majorAxis, shape.majorAxis);
    return add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, pointOf(shape.centre).entity, normal.entity));
  }

  // An ellipse touches a round or another ellipse where both pass with their normals on one line: through the
  // centre of the round, or along the normal of the other ellipse. Where they share an end they touch there;
  // elsewhere the touching point starts on the ellipse where it comes nearest the other curve, so that the
  // tangency is outside or inside as drawn.
  void tangentToConic(Built& built, std::uint32_t ellipseId, std::uint32_t otherId) {
    if (ellipseId == otherId) {
      throw std::invalid_argument("a curve cannot be made tangent to itself");
    }
    const Ellipse& shape = ellipseOf(ellipseId);
    const bool round = circles_.contains(otherId);
    const Ellipse* second = round ? nullptr : &ellipseOf(otherId);
    std::vector<std::pair<std::uint32_t, const Hire*>> theirs;
    if (round && circleOf(otherId).isArc()) {
      theirs = {{circleOf(otherId).start, nullptr}, {circleOf(otherId).end, nullptr}};
    } else if (!round && second->partial()) {
      theirs = {{second->start, &second->startHire}, {second->end, &second->endHire}};
    }
    if (shape.partial()) {
      for (const auto& [mine, hire] : {std::pair{shape.start, &shape.startHire}, std::pair{shape.end, &shape.endHire}}) {
        for (const auto& [other, otherHire] : theirs) {
          if (!same(mine, other)) {
            continue;
          }
          built.atCommonEnd = true;
          built.tangentAt = mine;
          const auto spoke = normalOf(built, shape, hire->outer, hire->inner);
          const auto across = round ? add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, pointOf(circleOf(otherId).centre).entity, pointOf(mine).entity))
                                    : normalOf(built, *second, otherHire->outer, otherHire->inner);
          add(built, SLVS_C_PARALLEL, 0.0, 0, 0, spoke, across);
          return;
        }
      }
    }
    const Axes axes = axesOf(shape, initial_);
    const Axes other = conicOf(otherId, initial_);
    double nearest = 0.0;
    double gap = std::numeric_limits<double>::infinity();
    for (int k = 0; k < 720; ++k) {
      const double t = k * std::numbers::pi / 360.0;
      const double off = std::abs(offConic(other, onConic(axes, t)));
      if (off < gap) {
        gap = off;
        nearest = t;
      }
    }
    const Vec where = onConic(axes, nearest);
    const Point touch = helper(built, where);
    built.touch = touch;
    const auto [outer, inner] = onEllipse(built, touch.entity, where, shape);
    const auto spoke = normalOf(built, shape, outer, inner);
    if (round) {
      const Circle& circle = circleOf(otherId);
      add(built, SLVS_C_PT_ON_CIRCLE, 0.0, touch.entity, 0, circle.entity, 0);
      const auto across = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, pointOf(circle.centre).entity, touch.entity));
      add(built, SLVS_C_PARALLEL, 0.0, 0, 0, spoke, across);
      return;
    }
    const auto [outerOther, innerOther] = onEllipse(built, touch.entity, where, *second);
    add(built, SLVS_C_PARALLEL, 0.0, 0, 0, spoke, normalOf(built, *second, outerOther, innerOther));
  }

  // Fixed on an ellipse holds its centre, the end of its major radius and its minor radius, and each end of a part
  // on the ray from the centre it lies on: the end of the minor radius held too would repeat the axes kept square.
  void fixEllipse(Built& built, const Ellipse& shape) {
    const Point& centre = pointOf(shape.centre);
    add(built, SLVS_C_WHERE_DRAGGED, 0.0, centre.entity, 0, 0, 0);
    add(built, SLVS_C_WHERE_DRAGGED, 0.0, shape.major.entity, 0, 0, 0);
    add(built, SLVS_C_PT_PT_DISTANCE, axesOf(shape, initial_).b, centre.entity, shape.minor.entity, 0, 0);
    if (shape.partial()) {
      const Vec from = at(shape.centre, initial_);
      for (const std::uint32_t end : {shape.start, shape.end}) {
        const Vec to = at(end, initial_);
        const Point a = point(fixedGroup, from[0], from[1]);
        const Point b = point(fixedGroup, to[0], to[1]);
        onLine(built, pointOf(end).entity, add(Slvs_MakeLineSegment(nextEntity_, fixedGroup, workplane_, a.entity, b.entity)));
      }
    }
  }

  // A point that only one constraint uses, where two curves are to touch.
  Point helper(Built& built, const Vec& where) {
    const Point touch = point(sketchGroup, where[0], where[1]);
    built.helpers.push_back(touch.u);
    built.helpers.push_back(touch.v);
    return touch;
  }

  // The solver's own tangencies only hold between curves that end on a common
  // point. Elsewhere a tangency is written with a helper point: on both curves,
  // and on a line from a centre that is perpendicular to the tangent line, or
  // that passes through the other centre.
  void tangent(Built& built) {
    const Constraint& c = built.source;
    if (c.refs.size() < 2) {
      throw std::invalid_argument("constraint tangent is missing a reference");
    }
    const bool firstIsLine = lines_.contains(c.refs[0]);
    const bool secondIsLine = lines_.contains(c.refs[1]);
    if (firstIsLine && secondIsLine) {
      throw std::invalid_argument("two lines cannot be tangent: make them parallel or collinear");
    }
    if (ellipses_.contains(c.refs[0]) || ellipses_.contains(c.refs[1])) {
      if (!firstIsLine && !secondIsLine) {
        const bool firstIsEllipse = ellipses_.contains(c.refs[0]);
        tangentToConic(built, c.refs[firstIsEllipse ? 0 : 1], c.refs[firstIsEllipse ? 1 : 0]);
        return;
      }
      tangentToEllipse(built, lineOf(c.refs[firstIsLine ? 0 : 1]), ellipseOf(c.refs[firstIsLine ? 1 : 0]));
      return;
    }
    if (firstIsLine || secondIsLine) {
      const Line& line = lineOf(c.refs[firstIsLine ? 0 : 1]);
      const Circle& round = circleOf(c.refs[firstIsLine ? 1 : 0]);
      if (round.isArc()) {
        const bool atStart = same(round.start, line.p1) || same(round.start, line.p2);
        const bool atEnd = same(round.end, line.p1) || same(round.end, line.p2);
        if (atStart || atEnd) {
          add(built, SLVS_C_ARC_LINE_TANGENT, 0.0, 0, 0, round.entity, line.entity, !atStart);
          built.atCommonEnd = true;
          built.tangentAt = atStart ? round.start : round.end;
          return;
        }
      }
      const Vec a = at(line.p1, initial_);
      const Vec along = minus(at(line.p2, initial_), a);
      const Vec centre = at(round.centre, initial_);
      const double length = norm(along);
      if (!(length > 0.0)) {
        throw std::invalid_argument("a line without length cannot be made tangent");
      }
      const double t = dot(minus(centre, a), along) / (length * length);
      Vec foot{a[0] + along[0] * t, a[1] + along[1] * t};
      if (norm(minus(foot, centre)) < 1e-9 * std::max(1.0, length)) {
        // The line passes through the centre: the foot of the perpendicular is
        // the centre itself, which gives the helper radius no direction.
        const double r = radiusOf(round, initial_);
        foot = {centre[0] - along[1] / length * r, centre[1] + along[0] / length * r};
      }
      const Point touch = helper(built, foot);
      const auto spoke = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, pointOf(round.centre).entity, touch.entity));
      onLine(built, touch.entity, line.entity);
      add(built, SLVS_C_PT_ON_CIRCLE, 0.0, touch.entity, 0, round.entity, 0);
      add(built, SLVS_C_PERPENDICULAR, 0.0, 0, 0, spoke, line.entity);
      return;
    }
    const Circle& first = circleOf(c.refs[0]);
    const Circle& second = circleOf(c.refs[1]);
    if (first.isArc() && second.isArc()) {
      for (const bool firstEnd : {false, true}) {
        for (const bool secondEnd : {false, true}) {
          if (same(firstEnd ? first.end : first.start, secondEnd ? second.end : second.start)) {
            add(built, SLVS_C_CURVE_CURVE_TANGENT, 0.0, 0, 0, first.entity, second.entity, firstEnd, secondEnd);
            built.atCommonEnd = true;
            built.tangentAt = firstEnd ? first.end : first.start;
            return;
          }
        }
      }
    }
    const Vec c1 = at(first.centre, initial_);
    const Vec c2 = at(second.centre, initial_);
    const double apart = norm(minus(c2, c1));
    if (!(apart > 0.0)) {
      throw std::invalid_argument("circles with the same centre cannot be made tangent");
    }
    // The circles touch on the line of their centres, on the side of the first
    // circle that is nearer to the edge of the second: outside it or inside it
    // as drawn.
    const double r1 = radiusOf(first, initial_);
    const double r2 = radiusOf(second, initial_);
    const Vec unit{(c2[0] - c1[0]) / apart, (c2[1] - c1[1]) / apart};
    const Vec towards{c1[0] + unit[0] * r1, c1[1] + unit[1] * r1};
    const Vec away{c1[0] - unit[0] * r1, c1[1] - unit[1] * r1};
    const auto gap = [&](const Vec& candidate) { return std::abs(norm(minus(candidate, c2)) - r2); };
    const Point touch = helper(built, gap(towards) <= gap(away) ? towards : away);
    const auto centres = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, pointOf(first.centre).entity,
                                                  pointOf(second.centre).entity));
    add(built, SLVS_C_PT_ON_CIRCLE, 0.0, touch.entity, 0, first.entity, 0);
    add(built, SLVS_C_PT_ON_CIRCLE, 0.0, touch.entity, 0, second.entity, 0);
    onLine(built, touch.entity, centres);
  }

  // Two lines: both ends of the copy at the signed distance from the base,
  // which the solver counts positive on the right. Two rounds: the same centre
  // and radii that differ by the distance, a radius being for the solver the
  // length of a segment from the centre to a point of the curve.
  void offset(Built& built) {
    const Constraint& c = built.source;
    if (c.refs.size() < 2) {
      throw std::invalid_argument("constraint offset is missing a reference");
    }
    if (!c.ends.empty() && c.ends != "first" && c.ends != "second" && c.ends != "both") {
      throw std::invalid_argument("the ends of an offset are first, second or both");
    }
    const bool first = c.ends == "first" || c.ends == "both";
    const bool second = c.ends == "second" || c.ends == "both";
    if (lines_.contains(c.refs[0]) != lines_.contains(c.refs[1])) {
      throw std::invalid_argument("an offset relates two lines, or two circles or arcs");
    }
    if (c.refs[0] == c.refs[1]) {
      throw std::invalid_argument("a curve cannot be the offset of itself");
    }
    if (lines_.contains(c.refs[0])) {
      const Line& base = lineOf(c.refs[0]);
      const Line& copy = segmentOf(c.refs[1]);
      if (!(lengthOf(base, initial_) > 0.0)) {
        throw std::invalid_argument("a line without length cannot be offset");
      }
      add(built, SLVS_C_PT_LINE_DISTANCE, -c.value, pointOf(copy.p1).entity, 0, base.entity, 0);
      add(built, SLVS_C_PT_LINE_DISTANCE, -c.value, pointOf(copy.p2).entity, 0, base.entity, 0);
      if (first) {
        add(built, SLVS_C_PROJ_PT_DISTANCE, 0.0, pointOf(copy.p1).entity, pointOf(base.p1).entity, base.entity, 0);
      }
      if (second) {
        add(built, SLVS_C_PROJ_PT_DISTANCE, 0.0, pointOf(copy.p2).entity, pointOf(base.p2).entity, base.entity, 0);
      }
      return;
    }
    const Circle& base = circleOf(c.refs[0]);
    const Circle& copy = circleOf(c.refs[1]);
    if ((first || second) && !(base.isArc() && copy.isArc())) {
      throw std::invalid_argument("only two arcs have ends to hold level");
    }
    built.sharedCentre = same(base.centre, copy.centre);
    if (!built.sharedCentre) {
      add(built, SLVS_C_POINTS_COINCIDENT, 0.0, pointOf(base.centre).entity, pointOf(copy.centre).entity, 0, 0);
    }
    const auto spoke = [&](const Circle& round) {
      Slvs_hEntity rim = 0;
      if (round.isArc()) {
        rim = pointOf(round.start).entity;
      } else {
        const Vec centre = at(round.centre, initial_);
        const Point on = helper(built, {centre[0] + radiusOf(round, initial_), centre[1]});
        add(built, SLVS_C_PT_ON_CIRCLE, 0.0, on.entity, 0, round.entity, 0);
        add(built, SLVS_C_HORIZONTAL, 0.0, pointOf(round.centre).entity, on.entity, 0, 0);
        rim = on.entity;
      }
      return add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, pointOf(round.centre).entity, rim));
    };
    const auto baseSpoke = spoke(base);
    const auto copySpoke = spoke(copy);
    add(built, SLVS_C_LENGTH_DIFFERENCE, c.value, 0, 0, copySpoke, baseSpoke);
    const auto level = [&](std::uint32_t copied, std::uint32_t original) {
      const auto ray = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, pointOf(base.centre).entity,
                                                pointOf(original).entity));
      onLine(built, pointOf(copied).entity, ray);
    };
    if (first) {
      level(copy.start, base.start);
    }
    if (second) {
      level(copy.end, base.end);
    }
  }

  // A turn by an angle about a centre is a reflection in a line through the centre followed by one in
  // a second line at half the angle: every equation is linear or bilinear, with one solution whatever
  // the angle. The solver's own angle is a cosine, which cannot tell a turn from the opposite turn and
  // degenerates at 180 degrees.
  //
  // A mirror or a pattern copy of an ellipse: its centre and ends are placed by relations of their own,
  // and the end of its major radius by the same relation as a point, which carries the rotation and
  // the major radius; the minor radius is kept equal.
  bool isEllipseImage(const Constraint& c) const {
    return (c.type == "symmetric" || c.type == "translated" || c.type == "rotated") && c.refs.size() >= 3 && ellipses_.contains(c.refs[0]);
  }
  void ellipseImage(Built& built) {
    const Constraint& c = built.source;
    const Ellipse& source = ellipseOf(c.refs[0]);
    const Ellipse& image = ellipseOf(c.refs[1]);
    if (c.refs[0] == c.refs[1]) {
      throw std::invalid_argument("an ellipse cannot be the image of itself");
    }
    add(built, SLVS_C_EQUAL_LENGTH_LINES, 0.0, 0, 0, source.minorAxis, image.minorAxis);
    if (c.type == "symmetric") {
      add(built, SLVS_C_SYMMETRIC_LINE, 0.0, source.major.entity, image.major.entity, lineOf(c.refs[2]).entity, 0);
    } else if (c.type == "translated") {
      const Line& along = lineOf(c.refs[2]);
      if (!(lengthOf(along, initial_) > 0.0)) {
        throw std::invalid_argument("a line without length gives no direction to move along");
      }
      const auto step = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, source.major.entity, image.major.entity));
      add(built, SLVS_C_PROJ_PT_DISTANCE, c.value, image.major.entity, source.major.entity, along.entity, 0);
      add(built, SLVS_C_PARALLEL, 0.0, 0, 0, step, along.entity);
    } else {
      rotated(built, source.major, image.major, c.refs[2], valueOf(source.major, initial_));
    }
  }

  void rotated(Built& built) {
    const Constraint& c = built.source;
    if (c.refs.size() < 3) {
      throw std::invalid_argument("constraint rotated is missing a reference");
    }
    if (c.refs[1] == c.refs[2] || c.refs[0] == c.refs[1]) {
      throw std::invalid_argument("a point turned about a centre is neither the centre nor the point it comes from");
    }
    rotated(built, pointOf(c.refs[0]), pointOf(c.refs[1]), c.refs[2], at(c.refs[0], initial_));
  }
  void rotated(Built& built, const Point& source, const Point& image, std::uint32_t centreId, const Vec& from) {
    const Constraint& c = built.source;
    const Point& centre = pointOf(centreId);
    const Vec about = at(centreId, initial_);
    const double half = c.value * std::numbers::pi / 360.0;
    const double reach = std::max(1.0, norm(minus(from, about)));
    const auto mirror = [&](double angle) {
      const Vec along{reach * std::cos(angle), reach * std::sin(angle)};
      const Point end = helper(built, {about[0] + along[0], about[1] + along[1]});
      add(built, SLVS_C_PROJ_PT_DISTANCE, along[0], end.entity, centre.entity, xAxis_, 0);
      add(built, SLVS_C_PROJ_PT_DISTANCE, along[1], end.entity, centre.entity, yAxis_, 0);
      return add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, centre.entity, end.entity));
    };
    const auto firstMirror = mirror(0.0);
    const auto secondMirror = mirror(half);
    const Point between = helper(built, {from[0], 2.0 * about[1] - from[1]});
    add(built, SLVS_C_SYMMETRIC_LINE, 0.0, source.entity, between.entity, firstMirror, 0);
    add(built, SLVS_C_SYMMETRIC_LINE, 0.0, between.entity, image.entity, secondMirror, 0);
  }

  void constrain(Built& built) {
    const Constraint& c = built.source;
    const auto ref = [&](std::size_t index) {
      if (index >= c.refs.size()) {
        throw std::invalid_argument("constraint " + c.type + " is missing a reference");
      }
      return c.refs[index];
    };
    const auto x = [&](std::uint32_t pointId) { return at(pointId, initial_)[0]; };
    const auto y = [&](std::uint32_t pointId) { return at(pointId, initial_)[1]; };
    // The solver's distances along a direction and to a line are signed. The
    // sign is taken from where things currently are, so that a dimension keeps
    // a point on the side it was drawn on.
    const auto signedLike = [&](double current) {
      built.signedValue = current < 0.0 ? -std::abs(c.value) : std::abs(c.value);
      return built.signedValue;
    };

    if (isEllipseImage(c)) {
      ellipseImage(built);
    } else if (c.type == "coincident") {
      add(built, SLVS_C_POINTS_COINCIDENT, 0.0, pointOf(ref(0)).entity, pointOf(ref(1)).entity, 0, 0);
    } else if (c.type == "horizontal") {
      add(built, SLVS_C_HORIZONTAL, 0.0, 0, 0, segmentOf(ref(0)).entity, 0);
    } else if (c.type == "vertical") {
      add(built, SLVS_C_VERTICAL, 0.0, 0, 0, segmentOf(ref(0)).entity, 0);
    } else if (c.type == "parallel") {
      add(built, SLVS_C_PARALLEL, 0.0, 0, 0, lineOf(ref(0)).entity, lineOf(ref(1)).entity);
    } else if (c.type == "perpendicular") {
      add(built, SLVS_C_PERPENDICULAR, 0.0, 0, 0, lineOf(ref(0)).entity, lineOf(ref(1)).entity);
    } else if (c.type == "equal") {
      add(built, SLVS_C_EQUAL_LENGTH_LINES, 0.0, 0, 0, segmentOf(ref(0)).entity, segmentOf(ref(1)).entity);
    } else if (c.type == "equalRadius" && (ellipses_.contains(ref(0)) || ellipses_.contains(ref(1)))) {
      if (!ellipses_.contains(ref(0)) || !ellipses_.contains(ref(1))) {
        throw std::invalid_argument("an ellipse can be made equal only to another ellipse");
      }
      add(built, SLVS_C_EQUAL_LENGTH_LINES, 0.0, 0, 0, ellipseOf(ref(0)).majorAxis, ellipseOf(ref(1)).majorAxis);
      add(built, SLVS_C_EQUAL_LENGTH_LINES, 0.0, 0, 0, ellipseOf(ref(0)).minorAxis, ellipseOf(ref(1)).minorAxis);
    } else if (c.type == "equalRadius") {
      add(built, SLVS_C_EQUAL_RADIUS, 0.0, 0, 0, circleOf(ref(0)).entity, circleOf(ref(1)).entity);
    } else if (c.type == "tangent") {
      tangent(built);
    } else if (c.type == "pointOnLine") {
      onLine(built, pointOf(ref(0)).entity, lineOf(ref(1)).entity);
    } else if (c.type == "pointOnCircle" && ellipses_.contains(ref(1))) {
      onEllipse(built, ref(0), ellipseOf(ref(1)));
    } else if (c.type == "majorRadius" || c.type == "minorRadius") {
      const Ellipse& shape = ellipseOf(ref(0));
      add(built, SLVS_C_PT_PT_DISTANCE, std::abs(c.value), pointOf(shape.centre).entity,
          (c.type == "majorRadius" ? shape.major : shape.minor).entity, 0, 0);
    } else if (c.type == "ellipseAngle") {
      const Ellipse& shape = ellipseOf(ref(0));
      const double angle = c.value * std::numbers::pi / 180.0;
      const Point to = point(fixedGroup, std::cos(angle), std::sin(angle));
      const auto kept = add(Slvs_MakeLineSegment(nextEntity_, fixedGroup, workplane_, pointOf(originPoint).entity, to.entity));
      add(built, SLVS_C_PARALLEL, 0.0, 0, 0, shape.majorAxis, kept);
    } else if (c.type == "pointOnCircle") {
      add(built, SLVS_C_PT_ON_CIRCLE, 0.0, pointOf(ref(0)).entity, 0, circleOf(ref(1)).entity, 0);
    } else if (c.type == "midpoint" && circles_.contains(ref(1))) {
      const Circle& arc = circleOf(ref(1));
      if (!arc.isArc()) {
        throw std::invalid_argument("a circle has no middle: the midpoint constraint takes a line or an arc");
      }
      if (ref(0) == arc.start || ref(0) == arc.end || ref(0) == arc.centre) {
        throw std::invalid_argument("the middle of an arc cannot be one of its own points");
      }
      // On the arc and as far from both its ends: the middle of the arc, or
      // the point opposite. The solver is started from the middle unless the
      // point is held where it is.
      const Point& middle = pointOf(ref(0));
      const auto toStart = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, middle.entity, pointOf(arc.start).entity));
      const auto toEnd = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, middle.entity, pointOf(arc.end).entity));
      add(built, SLVS_C_PT_ON_CIRCLE, 0.0, middle.entity, 0, arc.entity, 0);
      add(built, SLVS_C_EQUAL_LENGTH_LINES, 0.0, 0, 0, toStart, toEnd);
      if (!fixed_.contains(ref(0)) && ref(0) != originPoint) {
        const Vec where = middleOf(arc, initial_);
        built.seeds = {{middle.u, where[0]}, {middle.v, where[1]}};
      }
    } else if (c.type == "midpoint") {
      add(built, SLVS_C_AT_MIDPOINT, 0.0, pointOf(ref(0)).entity, 0, segmentOf(ref(1)).entity, 0);
    } else if (c.type == "fixed" && ellipses_.contains(ref(0))) {
      fixEllipse(built, ellipseOf(ref(0)));
    } else if (c.type == "fixed") {
      add(built, SLVS_C_WHERE_DRAGGED, 0.0, pointOf(ref(0)).entity, 0, 0, 0);
    } else if (c.type == "distance") {
      add(built, SLVS_C_PT_PT_DISTANCE, std::abs(c.value), pointOf(ref(0)).entity, pointOf(ref(1)).entity, 0, 0);
    } else if (c.type == "length") {
      const Line& line = segmentOf(ref(0));
      add(built, SLVS_C_PT_PT_DISTANCE, std::abs(c.value), pointOf(line.p1).entity, pointOf(line.p2).entity, 0, 0);
    } else if (c.type == "hdistance") {
      // The solver measures a projected distance from the second point to the first.
      add(built, SLVS_C_PROJ_PT_DISTANCE, signedLike(x(ref(0)) - x(ref(1))), pointOf(ref(0)).entity,
          pointOf(ref(1)).entity, xAxis_, 0);
    } else if (c.type == "vdistance") {
      add(built, SLVS_C_PROJ_PT_DISTANCE, signedLike(y(ref(0)) - y(ref(1))), pointOf(ref(0)).entity,
          pointOf(ref(1)).entity, yAxis_, 0);
    } else if (c.type == "pointLineDistance") {
      const Line& line = lineOf(ref(1));
      const double du = x(line.p2) - x(line.p1);
      const double dv = y(line.p2) - y(line.p1);
      const double side = du * (y(line.p1) - y(ref(0))) - dv * (x(line.p1) - x(ref(0)));
      add(built, SLVS_C_PT_LINE_DISTANCE, signedLike(side), pointOf(ref(0)).entity, 0, line.entity, 0);
    } else if (c.type == "diameter") {
      add(built, SLVS_C_DIAMETER, std::abs(c.value), 0, 0, circleOf(ref(0)).entity, 0);
    } else if (c.type == "radius") {
      add(built, SLVS_C_DIAMETER, 2.0 * std::abs(c.value), 0, 0, circleOf(ref(0)).entity, 0);
    } else if (c.type == "angle") {
      if (std::abs(c.sector[0]) != 1 || std::abs(c.sector[1]) != 1) {
        throw std::invalid_argument("the sector of an angle is two signs, each 1 or -1");
      }
      // The solver turns the first line round to measure the supplementary angle.
      add(built, SLVS_C_ANGLE, c.value, 0, 0, lineOf(ref(0)).entity, lineOf(ref(1)).entity, c.sector[0] * c.sector[1] < 0);
    } else if (c.type == "horizontalAlignment") {
      add(built, SLVS_C_HORIZONTAL, 0.0, pointOf(ref(0)).entity, pointOf(ref(1)).entity, 0, 0);
    } else if (c.type == "verticalAlignment") {
      add(built, SLVS_C_VERTICAL, 0.0, pointOf(ref(0)).entity, pointOf(ref(1)).entity, 0, 0);
    } else if (c.type == "rigidSet") {
      // The solver's projected distance runs from its second point to its first, and its distance to a
      // line is positive on the right.
      const RigidLinks links = rigidLinks(c);
      if (links.span > 0.0) {
        const auto& first = pointOf(links.anchors[0]);
        add(built, SLVS_C_PT_PT_DISTANCE, links.span, first.entity, pointOf(links.anchors[1]).entity, 0, 0);
        const auto through = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, first.entity, pointOf(links.anchors[1]).entity));
        for (const auto& placed : links.placed) {
          add(built, SLVS_C_PROJ_PT_DISTANCE, placed.along, pointOf(placed.point).entity, first.entity, through, 0);
          add(built, SLVS_C_PT_LINE_DISTANCE, -placed.left, pointOf(placed.point).entity, 0, through, 0);
        }
      }
      for (const auto& [round, radius] : links.radii) {
        add(built, SLVS_C_DIAMETER, 2.0 * radius, 0, 0, circleOf(round).entity, 0);
      }
    } else if (c.type == "constantLength") {
      const Line& line = segmentOf(ref(0));
      const double length = lengthOf(line, initial_);
      if (!(length > 0.0)) {
        throw std::invalid_argument("a line without length has no length to keep");
      }
      add(built, SLVS_C_PT_PT_DISTANCE, length, pointOf(line.p1).entity, pointOf(line.p2).entity, 0, 0);
    } else if (c.type == "constantAngle") {
      const Line& line = segmentOf(ref(0));
      if (!(lengthOf(line, initial_) > 0.0)) {
        throw std::invalid_argument("a line without length has no direction to keep");
      }
      const Point from = point(fixedGroup, x(line.p1), y(line.p1));
      const Point to = point(fixedGroup, x(line.p2), y(line.p2));
      const auto kept = add(Slvs_MakeLineSegment(nextEntity_, fixedGroup, workplane_, from.entity, to.entity));
      add(built, SLVS_C_PARALLEL, 0.0, 0, 0, line.entity, kept);
    } else if (c.type == "offset") {
      offset(built);
    } else if (c.type == "translated") {
      const Line& along = lineOf(ref(2));
      if (!(lengthOf(along, initial_) > 0.0)) {
        throw std::invalid_argument("a line without length gives no direction to move along");
      }
      // The solver's projected distance runs from its second point to its first.
      // Its equality of two distances to a line ignores their sides, so the
      // step is kept along the line by a segment parallel to it instead.
      const auto step = add(Slvs_MakeLineSegment(nextEntity_, sketchGroup, workplane_, pointOf(ref(0)).entity, pointOf(ref(1)).entity));
      add(built, SLVS_C_PROJ_PT_DISTANCE, c.value, pointOf(ref(1)).entity, pointOf(ref(0)).entity, along.entity, 0);
      add(built, SLVS_C_PARALLEL, 0.0, 0, 0, step, along.entity);
    } else if (c.type == "rotated") {
      rotated(built);
    } else if (c.type == "collinear") {
      const Line& second = lineOf(ref(1));
      onLine(built, pointOf(second.p1).entity, lineOf(ref(0)).entity);
      onLine(built, pointOf(second.p2).entity, lineOf(ref(0)).entity);
    } else if (c.type == "concentric") {
      add(built, SLVS_C_POINTS_COINCIDENT, 0.0, pointOf(centreOf(ref(0))).entity, pointOf(centreOf(ref(1))).entity, 0, 0);
    } else if (c.type == "symmetric") {
      add(built, SLVS_C_SYMMETRIC_LINE, 0.0, pointOf(ref(0)).entity, pointOf(ref(1)).entity, lineOf(ref(2)).entity, 0);
    } else if (c.type == "symmetricX") {
      add(built, SLVS_C_SYMMETRIC_VERT, 0.0, pointOf(ref(0)).entity, pointOf(ref(1)).entity, 0, 0);
    } else if (c.type == "symmetricY") {
      add(built, SLVS_C_SYMMETRIC_HORIZ, 0.0, pointOf(ref(0)).entity, pointOf(ref(1)).entity, 0, 0);
    } else if (c.type == "splineTangent") {
      const auto spline = splines_.find(ref(0));
      if (spline == splines_.end()) {
        throw std::invalid_argument("constraint splineTangent takes a spline first");
      }
      if (spline->second.byPoles || spline->second.closed) {
        throw std::invalid_argument("only an open spline through points takes an end tangent");
      }
      if (!lines_.contains(ref(1)) && !circles_.contains(ref(1))) {
        throw std::invalid_argument("a spline can be made tangent only to a line, a circle or an arc");
      }
      if (c.ends != "start" && c.ends != "end") {
        throw std::invalid_argument("constraint splineTangent names the end of the spline: start or end");
      }
    } else {
      throw std::invalid_argument("unknown constraint type: " + c.type);
    }
  }

  std::vector<Slvs_Param> params_;
  std::vector<Slvs_Entity> entities_;
  std::vector<Built> built_;
  // The parameter values of the sketch as given, indexed like params_.
  std::vector<double> initial_;
  // The parameters the solver may change, helper points excluded.
  std::vector<Slvs_hParam> unknowns_;
  std::map<std::uint32_t, Point> points_;
  std::map<std::uint32_t, Line> lines_;
  std::map<std::uint32_t, Circle> circles_;
  std::map<std::uint32_t, Entity> splines_;
  std::map<std::uint32_t, Ellipse> ellipses_;
  // What the ellipses bring to every solve, whichever constraints are chosen.
  Built permanent_;
  std::map<std::uint32_t, std::uint32_t> joined_;
  // The points a "fixed" constraint holds where they are.
  std::set<std::uint32_t> fixed_;
  double scale_ = 0.0;
  Slvs_hEntity nextEntity_ = 1;
  Slvs_hEntity normal_ = 0;
  Slvs_hEntity workplane_ = 0;
  Slvs_hEntity xAxis_ = 0;
  Slvs_hEntity yAxis_ = 0;
};

// What a solve can leave out: points held by one `fixed` and nothing else, and the lines, arcs and splines
// made only of such points that no constraint names. They cannot move, so they bring no freedom and no
// conflict; a gear is hundreds of them, over which the dense eliminations of the solver took minutes.
struct Rigid {
  std::set<std::uint32_t> entities;
  std::set<std::uint32_t> constraints;
};

Rigid rigidPart(const Sketch& sketch, const std::optional<Drag>& drag) {
  std::map<std::uint32_t, const Entity*> byId;
  for (const Entity& entity : sketch.entities) {
    byId[entity.id] = &entity;
  }
  std::map<std::uint32_t, int> holds;
  std::set<std::uint32_t> named;
  for (const Constraint& constraint : sketch.constraints) {
    const auto found = constraint.refs.size() == 1 ? byId.find(constraint.refs[0]) : byId.end();
    if (constraint.type == "fixed" && found != byId.end() && found->second->type == "point") {
      ++holds[constraint.refs[0]];
    } else {
      named.insert(constraint.refs.begin(), constraint.refs.end());
    }
  }
  const auto held = [&](std::uint32_t id) {
    const auto found = holds.find(id);
    return id < firstReservedId && found != holds.end() && found->second == 1 && !named.contains(id) && !(drag && drag->point == id);
  };
  const auto still = [&](std::uint32_t id) { return id == originPoint || id >= firstReservedId || held(id); };
  Rigid rigid;
  std::set<std::uint32_t> used;
  for (const Entity& entity : sketch.entities) {
    if (entity.type == "point") {
      continue;
    }
    std::vector<std::uint32_t> ends = entity.points;
    if (entity.type != "spline") {
      ends.insert(ends.end(), {entity.p1, entity.p2, entity.center});
    }
    bool kept = (entity.type != "line" && entity.type != "arc" && entity.type != "spline") || entity.id >= firstReservedId;
    kept = kept || named.contains(entity.id) || !std::all_of(ends.begin(), ends.end(), still);
    kept = kept || (entity.type == "spline" && entity.points.size() < (entity.closed ? 3U : 2U));
    if (kept) {
      used.insert(ends.begin(), ends.end());
    } else {
      rigid.entities.insert(entity.id);
    }
  }
  for (const Entity& entity : sketch.entities) {
    if (entity.type == "point" && held(entity.id) && !used.contains(entity.id)) {
      rigid.entities.insert(entity.id);
    }
  }
  for (const Constraint& constraint : sketch.constraints) {
    if (constraint.type == "fixed" && constraint.refs.size() == 1 && rigid.entities.contains(constraint.refs[0])) {
      rigid.constraints.insert(constraint.id);
    }
  }
  return rigid;
}

}  // namespace

Outcome solve(Sketch& sketch, const std::optional<Drag>& drag, bool withStatus) {
  const Rigid rigid = rigidPart(sketch, drag);
  if (rigid.entities.empty()) {
    std::optional<timing::Stage> building(std::in_place, "sketch.build");
    System system(sketch);
    building.reset();
    return system.solve(sketch, drag, withStatus);
  }
  Sketch moving = sketch;
  std::erase_if(moving.entities, [&](const Entity& entity) { return rigid.entities.contains(entity.id); });
  std::erase_if(moving.constraints, [&](const Constraint& constraint) { return rigid.constraints.contains(constraint.id); });
  std::optional<timing::Stage> building(std::in_place, "sketch.build");
  System system(moving);
  building.reset();
  Outcome solved = system.solve(moving, drag, withStatus);
  std::map<std::uint32_t, const Entity*> moved;
  for (const Entity& entity : moving.entities) {
    moved[entity.id] = &entity;
  }
  for (Entity& entity : sketch.entities) {
    const auto found = moved.find(entity.id);
    if (found != moved.end()) {
      entity = *found->second;
    }
  }
  if (!withStatus) {
    return solved;
  }
  Outcome outcome;
  outcome.solved = solved.solved;
  outcome.dof = solved.dof;
  outcome.failed = std::move(solved.failed);
  outcome.redundant = std::move(solved.redundant);
  std::map<std::uint32_t, PointStatus> points;
  for (PointStatus& status : solved.points) {
    points[status.id] = std::move(status);
  }
  std::map<std::uint32_t, CurveStatus> curves;
  for (CurveStatus& status : solved.curves) {
    curves[status.id] = std::move(status);
  }
  std::map<std::uint32_t, ConstraintStatus> constraints;
  for (ConstraintStatus& status : solved.constraints) {
    constraints[status.id] = std::move(status);
  }
  for (const Entity& entity : sketch.entities) {
    const bool still = rigid.entities.contains(entity.id);
    if (entity.type == "point") {
      outcome.points.push_back(still ? PointStatus{entity.id, 0, {0.0, 0.0}, "fully"} : points.at(entity.id));
    } else {
      outcome.curves.push_back(still ? CurveStatus{entity.id, true, 0, "fully"} : curves.at(entity.id));
    }
  }
  for (const Constraint& constraint : sketch.constraints) {
    outcome.constraints.push_back(rigid.constraints.contains(constraint.id) ? ConstraintStatus{constraint.id, "ok"} : constraints.at(constraint.id));
  }
  return outcome;
}

}  // namespace sketch
