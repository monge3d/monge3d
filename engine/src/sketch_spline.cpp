// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <cmath>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>

#include "sketch/sketch.hpp"

// The interface draws splines with its own copy of this construction: the two
// must stay the same, or a profile would differ from what was drawn.
namespace sketch {
namespace {

using Vec = std::array<double, 2>;

Vec minus(const Vec& a, const Vec& b) { return {a[0] - b[0], a[1] - b[1]}; }
double norm(const Vec& a) { return std::hypot(a[0], a[1]); }

// Solves a * x = b for two right-hand sides at once, by elimination with
// partial pivoting; a is n x n, row after row.
std::vector<Vec> solveDense(std::vector<double> a, std::vector<Vec> b) {
  const std::size_t n = b.size();
  for (std::size_t col = 0; col < n; ++col) {
    std::size_t pivot = col;
    for (std::size_t row = col + 1; row < n; ++row) {
      if (std::abs(a[row * n + col]) > std::abs(a[pivot * n + col])) {
        pivot = row;
      }
    }
    if (std::abs(a[pivot * n + col]) < 1e-300) {
      throw std::invalid_argument("no spline could be passed through the points");
    }
    if (pivot != col) {
      for (std::size_t k = 0; k < n; ++k) {
        std::swap(a[pivot * n + k], a[col * n + k]);
      }
      std::swap(b[pivot], b[col]);
    }
    for (std::size_t row = col + 1; row < n; ++row) {
      const double factor = a[row * n + col] / a[col * n + col];
      if (factor == 0.0) {
        continue;
      }
      for (std::size_t k = col; k < n; ++k) {
        a[row * n + k] -= factor * a[col * n + k];
      }
      b[row] = {b[row][0] - factor * b[col][0], b[row][1] - factor * b[col][1]};
    }
  }
  std::vector<Vec> x(n);
  for (std::size_t row = n; row-- > 0;) {
    Vec sum = b[row];
    for (std::size_t k = row + 1; k < n; ++k) {
      sum = {sum[0] - a[row * n + k] * x[k][0], sum[1] - a[row * n + k] * x[k][1]};
    }
    x[row] = {sum[0] / a[row * n + row], sum[1] / a[row * n + row]};
  }
  return x;
}

const Entity* entityOf(const Sketch& sketch, std::uint32_t id) {
  for (const Entity& entity : sketch.entities) {
    if (entity.id == id) {
      return &entity;
    }
  }
  return nullptr;
}

Vec pointAt(const Sketch& sketch, std::uint32_t id) {
  if (id == originPoint) {
    return {0.0, 0.0};
  }
  const Entity* point = entityOf(sketch, id);
  if (point == nullptr || point->type != "point") {
    throw std::invalid_argument("the sketch has no point " + std::to_string(id));
  }
  return {point->x, point->y};
}

// The unit direction of the curve the spline is tangent to, at the end point:
// along the line from its first point, or counter-clockwise around the round,
// taken with the sense stored in the constraint. A sense read from where the
// next point lies would flip when that point crosses the normal of the curve.
Vec tangentAlong(const Sketch& sketch, std::uint32_t curve, const Vec& end, int sense) {
  Vec along{};
  if (curve == xAxisLine || curve == yAxisLine) {
    along = curve == xAxisLine ? Vec{1.0, 0.0} : Vec{0.0, 1.0};
  } else {
    const Entity* entity = entityOf(sketch, curve);
    if (entity == nullptr || (entity->type != "line" && entity->type != "circle" && entity->type != "arc")) {
      throw std::invalid_argument("a spline can be made tangent only to a line, a circle or an arc");
    }
    if (entity->type == "line") {
      along = minus(pointAt(sketch, entity->p2), pointAt(sketch, entity->p1));
    } else {
      const Vec spoke = minus(end, pointAt(sketch, entity->center));
      along = {-spoke[1], spoke[0]};
    }
  }
  const double length = norm(along);
  if (length < 1e-12) {
    throw std::invalid_argument("the curve the spline is tangent to has no direction at its end");
  }
  const double sign = sense < 0 ? -1.0 : 1.0;
  return {sign * along[0] / length, sign * along[1] / length};
}

SplineShape throughPoints(const std::vector<Vec>& at, bool closed, const std::optional<Vec>& start, const std::optional<Vec>& end) {
  const std::size_t n = at.size();
  const std::size_t segments = closed ? n : n - 1;
  std::vector<double> h(segments);
  for (std::size_t i = 0; i < segments; ++i) {
    h[i] = norm(minus(at[(i + 1) % n], at[i]));
    if (h[i] < 1e-9) {
      throw std::invalid_argument("two points in a row of the spline are at the same place");
    }
  }
  // The derivatives at the points, by unit of chord length, from the C2 conditions.
  std::vector<double> a(n * n, 0.0);
  std::vector<Vec> b(n);
  for (std::size_t i = 0; i < n; ++i) {
    const auto row = [&](std::size_t col, double value) { a[i * n + col] += value; };
    const bool first = !closed && i == 0;
    const bool last = !closed && i == n - 1;
    if ((first && start) || (last && end)) {
      row(i, 1.0);
      b[i] = first ? *start : *end;
    } else if (first) {
      row(0, 2.0);
      row(1, 1.0);
      const Vec d = minus(at[1], at[0]);
      b[i] = {3.0 * d[0] / h[0], 3.0 * d[1] / h[0]};
    } else if (last) {
      row(n - 2, 1.0);
      row(n - 1, 2.0);
      const Vec d = minus(at[n - 1], at[n - 2]);
      b[i] = {3.0 * d[0] / h[n - 2], 3.0 * d[1] / h[n - 2]};
    } else {
      const std::size_t before = (i + n - 1) % n;
      const std::size_t after = (i + 1) % n;
      const double hb = h[before];
      const double ha = h[i];
      row(before, ha);
      row(i, 2.0 * (hb + ha));
      row(after, hb);
      const Vec db = minus(at[i], at[before]);
      const Vec da = minus(at[after], at[i]);
      b[i] = {3.0 * (ha * db[0] / hb + hb * da[0] / ha), 3.0 * (ha * db[1] / hb + hb * da[1] / ha)};
    }
  }
  const std::vector<Vec> d = solveDense(std::move(a), std::move(b));
  SplineShape shape;
  shape.degree = 3;
  double u = 0.0;
  shape.poles.push_back(at[0]);
  shape.knots.push_back(u);
  shape.multiplicities.push_back(4);
  for (std::size_t i = 0; i < segments; ++i) {
    const std::size_t j = (i + 1) % n;
    const double third = h[i] / 3.0;
    shape.poles.push_back({at[i][0] + d[i][0] * third, at[i][1] + d[i][1] * third});
    shape.poles.push_back({at[j][0] - d[j][0] * third, at[j][1] - d[j][1] * third});
    shape.poles.push_back(at[j]);
    u += h[i];
    shape.knots.push_back(u);
    shape.multiplicities.push_back(i + 1 == segments ? 4 : 3);
  }
  return shape;
}

SplineShape byPoles(const std::vector<Vec>& at, bool closed, int degree) {
  const int n = static_cast<int>(at.size());
  SplineShape shape;
  shape.degree = std::clamp(degree, 1, n - 1);
  shape.poles = at;
  shape.periodic = closed;
  if (closed) {
    for (int k = 0; k <= n; ++k) {
      shape.knots.push_back(k);
      shape.multiplicities.push_back(1);
    }
    return shape;
  }
  const int spans = n - shape.degree;
  for (int k = 0; k <= spans; ++k) {
    shape.knots.push_back(k);
    shape.multiplicities.push_back(k == 0 || k == spans ? shape.degree + 1 : 1);
  }
  return shape;
}

SplineShape byKnots(const std::vector<Vec>& at, int degree, const std::vector<double>& knots) {
  const std::size_t order = static_cast<std::size_t>(degree) + 1;
  if (degree < 1 || at.size() < order || knots.size() != at.size() + order || !std::is_sorted(knots.begin(), knots.end())) {
    throw std::invalid_argument("the knots of a spline are one more than its degree beyond its poles, in order");
  }
  SplineShape shape;
  shape.degree = degree;
  shape.poles = at;
  for (const double knot : knots) {
    if (shape.knots.empty() || knot > shape.knots.back()) {
      shape.knots.push_back(knot);
      shape.multiplicities.push_back(0);
    }
    ++shape.multiplicities.back();
  }
  const auto ends = [&](int multiplicity) { return multiplicity == degree + 1; };
  if (shape.knots.size() < 2 || !ends(shape.multiplicities.front()) || !ends(shape.multiplicities.back()) ||
      std::any_of(shape.multiplicities.begin() + 1, shape.multiplicities.end() - 1, [&](int m) { return m > degree; })) {
    throw std::invalid_argument("the knots of a spline are clamped at its ends, none inside repeated more than its degree");
  }
  return shape;
}

}  // namespace

SplineShape splineShape(const Sketch& sketch, const Entity& spline) {
  std::vector<Vec> at;
  at.reserve(spline.points.size());
  for (const std::uint32_t id : spline.points) {
    at.push_back(pointAt(sketch, id));
  }
  if (spline.closed && at.size() < 3) {
    throw std::invalid_argument("a closed spline needs three points at least");
  }
  if (at.size() < 2) {
    throw std::invalid_argument("a spline needs two points at least");
  }
  if (!spline.knots.empty()) {
    if (!spline.byPoles || spline.closed) {
      throw std::invalid_argument("only an open spline by poles carries knots");
    }
    return byKnots(at, spline.degree, spline.knots);
  }
  if (spline.byPoles) {
    return byPoles(at, spline.closed, spline.degree);
  }
  std::optional<Vec> start;
  std::optional<Vec> end;
  for (const Constraint& constraint : sketch.constraints) {
    if (constraint.type != "splineTangent" || constraint.refs.size() < 2 || constraint.refs[0] != spline.id) {
      continue;
    }
    const bool atStart = constraint.ends == "start";
    const Vec& from = atStart ? at.front() : at.back();
    const Vec direction = tangentAlong(sketch, constraint.refs[1], from, constraint.sector[0]);
    (atStart ? start : end) = atStart ? direction : Vec{-direction[0], -direction[1]};
  }
  return throughPoints(at, spline.closed, start, end);
}

}  // namespace sketch
