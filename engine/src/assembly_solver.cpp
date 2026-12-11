// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_solver.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <numbers>
#include <numeric>
#include <optional>

namespace model::assembly {

namespace {

using Clock = std::chrono::steady_clock;

// An eigenvalue of J^T J below this is a direction nothing holds.
constexpr double free = 1e-10;
// A pivot of J^T J below this share of the largest is a direction nothing holds.
constexpr double rankTolerance = 1e-11;
constexpr int maxIterations = 100;

Vec3 operator+(const Vec3& a, const Vec3& b) { return {a[0] + b[0], a[1] + b[1], a[2] + b[2]}; }
Vec3 operator-(const Vec3& a, const Vec3& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }
Vec3 operator*(const Vec3& a, double k) { return {a[0] * k, a[1] * k, a[2] * k}; }
double dot(const Vec3& a, const Vec3& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
Vec3 cross(const Vec3& a, const Vec3& b) {
  return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
}
double norm(const Vec3& a) { return std::sqrt(dot(a, a)); }
Vec3 unit(const Vec3& a) {
  const double length = norm(a);
  return length > 0.0 ? a * (1.0 / length) : a;
}

// The axis of the world a direction has least to do with: X before Y before Z
// when rounding alone tells them apart.
std::size_t leastAlong(const Vec3& d) {
  const auto size = [&](std::size_t k) { return std::abs(d[k]) < 1e-9 ? 0.0 : std::abs(d[k]); };
  return size(0) <= size(1) && size(0) <= size(2) ? 0 : size(1) <= size(2) ? 1 : 2;
}

using Matrix3 = std::array<Vec3, 3>;

// world = r * local + t, the rows of r being those of the rotation.
struct Rigid {
  Matrix3 r{Vec3{1.0, 0.0, 0.0}, Vec3{0.0, 1.0, 0.0}, Vec3{0.0, 0.0, 1.0}};
  Vec3 t{};
};

Rigid rigidOf(const kernel::Placement& p) {
  Rigid g;
  for (std::size_t i = 0; i < 3; ++i) {
    g.r[i] = {p.x[i], p.y[i], p.z[i]};
  }
  g.t = p.origin;
  return g;
}

kernel::Placement placementOf(const Rigid& g) {
  // The product of many small turns drifts from a rotation by rounding only: it is squared up once, here.
  Vec3 x = unit({g.r[0][0], g.r[1][0], g.r[2][0]});
  Vec3 y{g.r[0][1], g.r[1][1], g.r[2][1]};
  y = unit(y - x * dot(x, y));
  return {g.t, x, y, cross(x, y)};
}

Vec3 rotate(const Matrix3& r, const Vec3& v) { return {dot(r[0], v), dot(r[1], v), dot(r[2], v)}; }
Vec3 unrotate(const Matrix3& r, const Vec3& v) {
  return {r[0][0] * v[0] + r[1][0] * v[1] + r[2][0] * v[2], r[0][1] * v[0] + r[1][1] * v[1] + r[2][1] * v[2],
          r[0][2] * v[0] + r[1][2] * v[1] + r[2][2] * v[2]};
}
Vec3 place(const Rigid& g, const Vec3& v) { return rotate(g.r, v) + g.t; }

Matrix3 product(const Matrix3& a, const Matrix3& b) {
  Matrix3 c;
  for (std::size_t i = 0; i < 3; ++i) {
    for (std::size_t j = 0; j < 3; ++j) {
      c[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return c;
}

// The rotation of a rotation vector: its direction is the axis, its length the angle.
Matrix3 rotationOf(const Vec3& w) {
  const double angle = norm(w);
  const double a = angle > 1e-8 ? std::sin(angle) / angle : 1.0 - angle * angle / 6.0;
  const double b = angle > 1e-8 ? (1.0 - std::cos(angle)) / (angle * angle) : 0.5;
  const Matrix3 k{Vec3{0.0, -w[2], w[1]}, Vec3{w[2], 0.0, -w[0]}, Vec3{-w[1], w[0], 0.0}};
  const Matrix3 kk = product(k, k);
  Matrix3 r;
  for (std::size_t i = 0; i < 3; ++i) {
    for (std::size_t j = 0; j < 3; ++j) {
      r[i][j] = (i == j ? 1.0 : 0.0) + a * k[i][j] + b * kk[i][j];
    }
  }
  return r;
}

Rigid turnedAbout(const Rigid& pose, const Vec3& centre, const Matrix3& turn, const Vec3& shift) {
  Rigid next;
  next.r = product(turn, pose.r);
  next.t = centre + rotate(turn, pose.t - centre) + shift;
  return next;
}

void eigen(std::vector<double>& a, int n, std::vector<double>& values, std::vector<double>& vectors);

}  // namespace

void symmetricEigen(std::vector<double>& matrix, int order, std::vector<double>& values, std::vector<double>& vectors) {
  eigen(matrix, order, values, vectors);
}

namespace {

void eigen(std::vector<double>& a, int n, std::vector<double>& values, std::vector<double>& vectors) {
  const auto order = static_cast<std::size_t>(n);
  const auto at = [order](std::vector<double>& m, int i, int j) -> double& { return m[static_cast<std::size_t>(i) * order + static_cast<std::size_t>(j)]; };
  vectors.assign(order * order, 0.0);
  for (int i = 0; i < n; ++i) {
    at(vectors, i, i) = 1.0;
  }
  for (int sweep = 0; sweep < 60; ++sweep) {
    double off = 0.0;
    double diagonal = 0.0;
    for (int i = 0; i < n; ++i) {
      diagonal += at(a, i, i) * at(a, i, i);
      for (int j = i + 1; j < n; ++j) {
        off += at(a, i, j) * at(a, i, j);
      }
    }
    if (off <= 1e-30 * std::max(diagonal, 1e-300)) {
      break;
    }
    for (int p = 0; p < n; ++p) {
      for (int q = p + 1; q < n; ++q) {
        const double apq = at(a, p, q);
        if (std::abs(apq) < 1e-300) {
          continue;
        }
        const double theta = (at(a, q, q) - at(a, p, p)) / (2.0 * apq);
        const double t = (theta >= 0.0 ? 1.0 : -1.0) / (std::abs(theta) + std::sqrt(theta * theta + 1.0));
        const double c = 1.0 / std::sqrt(t * t + 1.0);
        const double s = t * c;
        for (int k = 0; k < n; ++k) {
          const double akp = at(a, k, p);
          const double akq = at(a, k, q);
          at(a, k, p) = c * akp - s * akq;
          at(a, k, q) = s * akp + c * akq;
        }
        for (int k = 0; k < n; ++k) {
          const double apk = at(a, p, k);
          const double aqk = at(a, q, k);
          at(a, p, k) = c * apk - s * aqk;
          at(a, q, k) = s * apk + c * aqk;
        }
        for (int k = 0; k < n; ++k) {
          const double vkp = at(vectors, k, p);
          const double vkq = at(vectors, k, q);
          at(vectors, k, p) = c * vkp - s * vkq;
          at(vectors, k, q) = s * vkp + c * vkq;
        }
      }
    }
  }
  values.resize(static_cast<std::size_t>(n));
  for (int i = 0; i < n; ++i) {
    values[static_cast<std::size_t>(i)] = at(a, i, i);
  }
}

// Solves m x = rhs for a symmetric positive definite m of order n, of which
// the lower triangle is read, in place. Zeros at the start of a row stay
// zeros in its factor, and are skipped. False when m is not positive definite.
bool choleskySolve(double* m, int n, double* rhs) {
  const auto order = static_cast<std::size_t>(n);
  std::vector<std::size_t> first(order);
  for (std::size_t i = 0; i < order; ++i) {
    const double* row = m + i * order;
    std::size_t j = 0;
    while (j < i && row[j] == 0.0) {
      ++j;
    }
    first[i] = j;
  }
  for (std::size_t i = 0; i < order; ++i) {
    double* row = m + i * order;
    for (std::size_t j = first[i]; j <= i; ++j) {
      const double* other = m + j * order;
      double sum = row[j];
      for (std::size_t k = std::max(first[i], first[j]); k < j; ++k) {
        sum -= row[k] * other[k];
      }
      if (i == j) {
        if (!(sum > 0.0)) {
          return false;
        }
        row[j] = std::sqrt(sum);
      } else {
        row[j] = sum / other[j];
      }
    }
  }
  for (std::size_t i = 0; i < order; ++i) {
    const double* row = m + i * order;
    double value = rhs[i];
    for (std::size_t k = first[i]; k < i; ++k) {
      value -= row[k] * rhs[k];
    }
    rhs[i] = value / row[i];
  }
  for (std::size_t i = order; i-- > 0;) {
    const double* row = m + i * order;
    rhs[i] /= row[i];
    for (std::size_t k = first[i]; k < i; ++k) {
      rhs[k] -= row[k] * rhs[i];
    }
  }
  return true;
}

bool choleskySolve(std::vector<double>& m, int n, std::vector<double>& rhs) { return choleskySolve(m.data(), n, rhs.data()); }

// The factor of a symmetric positive semi-definite matrix with its largest
// pivots first: P^T m P = l l^T, l having `rank` columns.
struct Factor {
  std::size_t order = 0;
  std::size_t rank = 0;
  // perm[i]: the row of m that came to place i.
  std::vector<std::size_t> perm;
  std::vector<double> l;
  bool complete = false;
};

Factor pivotedCholesky(std::vector<double> m, int n, Clock::time_point deadline) {
  Factor factor;
  const auto order = static_cast<std::size_t>(n);
  factor.order = order;
  factor.perm.resize(order);
  std::iota(factor.perm.begin(), factor.perm.end(), std::size_t{0});
  double* a = m.data();
  double largest = 0.0;
  for (std::size_t i = 0; i < order; ++i) {
    largest = std::max(largest, a[i * order + i]);
  }
  std::size_t k = 0;
  for (; k < order; ++k) {
    if ((k & 15U) == 0 && Clock::now() > deadline) {
      return factor;
    }
    std::size_t p = k;
    for (std::size_t i = k + 1; i < order; ++i) {
      if (a[i * order + i] > a[p * order + p]) {
        p = i;
      }
    }
    if (!(a[p * order + p] > rankTolerance * largest) || !(a[p * order + p] > 0.0)) {
      break;
    }
    if (p != k) {
      std::swap(factor.perm[k], factor.perm[p]);
      for (std::size_t j = 0; j < k; ++j) {
        std::swap(a[k * order + j], a[p * order + j]);
      }
      std::swap(a[k * order + k], a[p * order + p]);
      for (std::size_t i = k + 1; i < p; ++i) {
        std::swap(a[i * order + k], a[p * order + i]);
      }
      for (std::size_t i = p + 1; i < order; ++i) {
        std::swap(a[i * order + k], a[i * order + p]);
      }
    }
    const double pivot = std::sqrt(a[k * order + k]);
    a[k * order + k] = pivot;
    for (std::size_t i = k + 1; i < order; ++i) {
      a[i * order + k] /= pivot;
    }
    for (std::size_t i = k + 1; i < order; ++i) {
      const double lik = a[i * order + k];
      if (lik == 0.0) {
        continue;
      }
      double* row = a + i * order;
      for (std::size_t j = k + 1; j <= i; ++j) {
        row[j] -= lik * a[j * order + k];
      }
    }
  }
  factor.rank = k;
  factor.l = std::move(m);
  factor.complete = true;
  return factor;
}

// One line of the jacobian: an equation depends on five bodies at most.
struct Row {
  std::array<int, 5> body{-1, -1, -1, -1, -1};
  std::array<std::array<double, 6>, 5> block{};
  double value = 0.0;
  // A length divided by the scale of the problem, or else an angle in radians.
  bool length = false;
  std::size_t constraint = 0;
};

// An equation with its points and directions in the coordinates of its bodies.
struct Local {
  Equation equation;
  std::size_t constraint = 0;
};

class Random {
 public:
  // In (-1, 1), the same sequence at every run.
  double next() {
    state_ = state_ * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<double>(state_ >> 11U) / 4503599627370496.0 - 1.0;
  }

 private:
  std::uint64_t state_ = 0x2545F4914F6CDD1DULL;
};

// The rotation vector of a rotation.
Vec3 rotationVector(const Matrix3& r) {
  const double cosine = std::clamp((r[0][0] + r[1][1] + r[2][2] - 1.0) / 2.0, -1.0, 1.0);
  const double angle = std::acos(cosine);
  const Vec3 skew{r[2][1] - r[1][2], r[0][2] - r[2][0], r[1][0] - r[0][1]};
  if (angle < 1e-7) {
    return skew * 0.5;
  }
  if (angle > std::numbers::pi - 1e-5) {
    // The skew part vanishes at a half turn: the axis is read from the symmetric part.
    Vec3 axis{};
    std::size_t widest = 0;
    for (std::size_t k = 0; k < 3; ++k) {
      axis[k] = std::sqrt(std::max(0.0, (r[k][k] + 1.0) / 2.0));
      widest = axis[k] > axis[widest] ? k : widest;
    }
    for (std::size_t k = 0; k < 3; ++k) {
      if (k != widest) {
        axis[k] = (r[widest][k] + r[k][widest]) / (4.0 * axis[widest]);
      }
    }
    return unit(axis) * (dot(skew, axis) < 0.0 ? -angle : angle);
  }
  return skew * (angle / (2.0 * std::sin(angle)));
}

class System {
 public:
  System(const Problem& problem, Clock::time_point deadline) : scale_(problem.scale > 0.0 ? problem.scale : 1.0), deadline_(deadline) {
    const std::size_t bodies = problem.poses.size();
    std::vector<Vec3> sums(bodies);
    std::vector<int> counts(bodies, 0);
    for (const kernel::Placement& pose : problem.poses) {
      poses_.push_back(rigidOf(pose));
    }
    for (std::size_t body = 0; body < bodies; ++body) {
      weights_.push_back(body < problem.weights.size() && problem.weights[body] > 0.0 ? problem.weights[body] : 1.0);
    }
    const auto local = [&](int body, Vec3& point) {
      if (body >= 0) {
        const auto index = static_cast<std::size_t>(body);
        sums[index] = sums[index] + point;
        ++counts[index];
        point = unrotate(poses_[index].r, point - poses_[index].t);
      }
    };
    const auto localDirection = [&](int body, Vec3& direction) {
      direction = unit(direction);
      if (body >= 0) {
        direction = unrotate(poses_[static_cast<std::size_t>(body)].r, direction);
      }
    };
    for (std::size_t k = 0; k < problem.constraints.size(); ++k) {
      ids_.push_back(problem.constraints[k].id);
      for (Equation e : problem.constraints[k].equations) {
        const bool middle = e.kind == Equation::Kind::MidPlane;
        local(e.a, e.pointA);
        local(e.b, e.pointB);
        localDirection(e.a, e.directionA);
        localDirection(e.b, e.directionB);
        if (middle) {
          local(e.a2, e.pointA2);
          local(e.b2, e.pointB2);
        } else {
          e.a2 = e.b2 = Equation::ground;
        }
        if (e.kind == Equation::Kind::Turn) {
          localDirection(e.c, e.directionC);
        } else {
          e.c = Equation::ground;
        }
        equations_.push_back({e, k});
      }
    }
    // Each body turns about the middle of what constrains it: a turn about a
    // far origin would move its geometry by lengths out of scale with the rest.
    for (std::size_t body = 0; body < bodies; ++body) {
      const Vec3 centre = counts[body] > 0 ? sums[body] * (1.0 / counts[body]) : poses_[body].t;
      centres_.push_back(unrotate(poses_[body].r, centre - poses_[body].t));
    }
    start_ = poses_;
    // What a residual may be for its constraint to hold, and for a descent to
    // stop: a tenth of a micrometre thousandth and a nanoradian, whatever the
    // size of the assembly, short of what its coordinates can carry.
    holdsLength_ = std::max(1e-7, 1e-12 * scale_);
    convergedLength_ = std::max(1e-10, 1e-13 * scale_);
  }

  std::size_t constraints() const { return ids_.size(); }
  int unknowns() const { return static_cast<int>(poses_.size()) * 6; }
  bool expired() const { return Clock::now() > deadline_; }
  const std::vector<Rigid>& poses() const { return poses_; }
  void setPoses(std::vector<Rigid> poses) { poses_ = std::move(poses); }
  double scale() const { return scale_; }
  Vec3 centre(std::size_t body) const { return place(poses_[body], centres_[body]); }
  bool timedOut() const { return timedOut_; }
  void cutShort() { timedOut_ = true; }
  std::uint32_t idOf(std::size_t constraint) const { return ids_[constraint]; }

  // How many times over its tolerance a residual is.
  double excess(const Row& row, bool strict) const {
    const double tolerance = row.length ? (strict ? convergedLength_ : holdsLength_) / scale_ : (strict ? 1e-12 : 1e-9);
    return std::abs(row.value) / tolerance;
  }

  double worst(const std::vector<Row>& rows, bool strict) const {
    double most = 0.0;
    for (const Row& row : rows) {
      most = std::max(most, excess(row, strict));
    }
    return most;
  }

  // The constraints that do not hold where the bodies are, in the order they were made.
  std::vector<std::size_t> violated(const std::vector<char>& active) {
    evaluate(active, rows_, false);
    std::vector<double> most(ids_.size(), 0.0);
    double top = 0.0;
    for (const Row& row : rows_) {
      most[row.constraint] = std::max(most[row.constraint], excess(row, false));
      top = std::max(top, most[row.constraint]);
    }
    // A disagreement is shared by the constraints of its loop in comparable
    // parts; what a descent that stopped early left on the others is far below.
    std::vector<std::size_t> found;
    for (std::size_t k = 0; k < most.size(); ++k) {
      if (most[k] > std::max(1.0, 1e-4 * top)) {
        found.push_back(k);
      }
    }
    return found;
  }

  bool holds(std::size_t constraint) {
    std::vector<char> one(ids_.size(), 0);
    one[constraint] = 1;
    evaluate(one, rows_, false);
    return worst(rows_, false) <= 1.0;
  }

  // Gets the bodies out of two places a descent cannot leave: a direction
  // exactly opposite to what is asked, where turning either way is as good,
  // and two points on each other that must be apart. True if something moved.
  bool unstick(const std::vector<char>& active) {
    for (const Local& local : equations_) {
      if (active[local.constraint] == 0) {
        continue;
      }
      const Equation& e = local.equation;
      const int body = e.b >= 0 ? e.b : e.a;
      if (body < 0 || e.a == e.b) {
        continue;
      }
      const Geometry g = geometryOf(e);
      Rigid& moved = poses_[static_cast<std::size_t>(body)];
      if (e.kind == Equation::Kind::Parallel && dot(g.da, g.db) * e.sign < -0.9) {
        const Vec3 d = body == e.b ? g.db : g.da;
        Vec3 world{};
        world[leastAlong(d)] = 1.0;
        const Vec3 axis = unit(cross(d, world));
        moved = turnedAbout(moved, body == e.b ? g.pb : g.pa, rotationOf(axis * std::numbers::pi), {});
        return true;
      }
      const bool apart = e.kind == Equation::Kind::PointDistance || e.kind == Equation::Kind::LineDistance;
      if (apart && e.value > 0.0) {
        const Vec3 w = g.pb - g.pa;
        const Vec3 across = e.kind == Equation::Kind::PointDistance ? w : w - g.da * dot(w, g.da);
        if (norm(across) < 1e-9 * scale_) {
          const Vec3 d = g.da;
          Vec3 world{};
          world[leastAlong(d)] = 1.0;
          const Vec3 away = e.kind == Equation::Kind::PointDistance ? world : unit(cross(d, world));
          moved.t = moved.t + away * (body == e.b ? e.value : -e.value);
          return true;
        }
      }
    }
    return false;
  }

  // Brings the bodies, from where they are, to poses that satisfy the active
  // constraints. True when every one of them holds.
  bool minimise(const std::vector<char>& active) {
    unstick(active);
    for (int attempt = 0; attempt < 5; ++attempt) {
      if (descend(active)) {
        return true;
      }
      if (expired() || !unstick(active)) {
        break;
      }
    }
    return false;
  }

  // Levenberg-Marquardt from the poses the system has. Each step lies in the
  // directions the constraints act in. True when every active constraint holds.
  bool descend(const std::vector<char>& active) {
    const int n = unknowns();
    const auto size = static_cast<std::size_t>(n);
    evaluate(active, rows_, true);
    if (n == 0) {
      return worst(rows_, false) <= 1.0;
    }
    double damping = 1e-3;
    double cost = squared(rows_);
    int flat = 0;
    std::vector<double> normal(size * size);
    std::vector<double> matrix(size * size);
    std::vector<double> gradient(size);
    std::vector<double> delta(size);
    std::vector<Row> trial;
    for (int iteration = 0; iteration < maxIterations; ++iteration) {
      if (worst(rows_, true) <= 1.0) {
        return true;
      }
      if (expired()) {
        timedOut_ = true;
        break;
      }
      assemble(rows_, normal, gradient);
      double steepest = 0.0;
      double largest = 0.0;
      for (std::size_t p = 0; p < size; ++p) {
        steepest = std::max(steepest, std::abs(gradient[p]));
      }
      for (const Row& row : rows_) {
        largest = std::max(largest, std::abs(row.value));
      }
      // No direction lessens the residuals: a place the descent cannot leave.
      if (steepest <= 1e-10 * largest) {
        break;
      }
      bool improved = false;
      const double before = cost;
      // Once every constraint holds, what is left to gain is not worth many factorisations.
      const int allowed = worst(rows_, false) <= 1.0 ? 3 : 30;
      for (int trials = 0; trials < allowed && !improved; ++trials) {
        matrix = normal;
        for (std::size_t p = 0; p < size; ++p) {
          matrix[p * size + p] += damping;
          delta[p] = -gradient[p];
        }
        if (!choleskySolve(matrix.data(), n, delta.data())) {
          damping *= 10.0;
          continue;
        }
        std::vector<Rigid> kept = poses_;
        nudge(delta.data());
        evaluate(active, trial, false);
        const double next = squared(trial);
        if (next < cost) {
          cost = next;
          damping = std::max(damping * 0.1, 1e-9);
          improved = true;
        } else {
          poses_ = std::move(kept);
          damping *= 10.0;
        }
      }
      if (!improved) {
        break;
      }
      evaluate(active, rows_, true);
      // Residuals that settle on a value that is not zero: the least bad
      // compromise between constraints that do not agree, or a dead centre.
      flat = before - cost < 1e-9 * before ? flat + 1 : 0;
      if (flat >= 3 && worst(rows_, false) > 1.0) {
        break;
      }
    }
    evaluate(active, rows_, false);
    return worst(rows_, false) <= 1.0;
  }

  // The directions the active constraints leave free where the bodies are,
  // orthonormal, one after another, each of the size of the unknowns; and the
  // factor of the normal matrix they were read from.
  struct Loose {
    std::size_t count = 0;
    std::vector<double> basis;
    Factor factor;
    bool complete = false;
  };

  Loose loose(const std::vector<char>& active) {
    Loose result;
    const int n = unknowns();
    const auto size = static_cast<std::size_t>(n);
    evaluate(active, rows_, true);
    std::vector<double> normal(size * size);
    std::vector<double> gradient(size);
    assemble(rows_, normal, gradient);
    result.factor = pivotedCholesky(std::move(normal), n, deadline_);
    if (!result.factor.complete) {
      timedOut_ = true;
      return result;
    }
    const Factor& f = result.factor;
    const std::size_t rank = f.rank;
    result.count = size - rank;
    result.basis.assign(result.count * size, 0.0);
    std::vector<double> y(size);
    for (std::size_t free = rank; free < size; ++free) {
      std::fill(y.begin(), y.end(), 0.0);
      y[free] = 1.0;
      for (std::size_t i = rank; i-- > 0;) {
        double value = -f.l[free * size + i];
        for (std::size_t k = i + 1; k < rank; ++k) {
          value -= f.l[k * size + i] * y[k];
        }
        y[i] = value / f.l[i * size + i];
      }
      double* vector = &result.basis[(free - rank) * size];
      for (std::size_t i = 0; i < size; ++i) {
        vector[f.perm[i]] = y[i];
      }
      // Made square to those before it, twice: once leaves what rounding put back.
      for (int pass = 0; pass < 2; ++pass) {
        for (std::size_t other = 0; other < free - rank; ++other) {
          const double* known = &result.basis[other * size];
          const double along = std::inner_product(vector, vector + size, known, 0.0);
          for (std::size_t i = 0; i < size; ++i) {
            vector[i] -= along * known[i];
          }
        }
      }
      const double length = std::sqrt(std::inner_product(vector, vector + size, vector, 0.0));
      for (std::size_t i = 0; i < size; ++i) {
        vector[i] /= length;
      }
    }
    result.complete = true;
    return result;
  }

  // How much of what a constraint lacks no motion the others allow can give,
  // to first order: 1 when they leave it no way at all, 0 when they leave it every way.
  double locked(const Loose& freedom, std::size_t constraint) {
    std::vector<char> one(ids_.size(), 0);
    one[constraint] = 1;
    std::vector<Row> rows;
    evaluate(one, rows, true);
    const std::size_t count = rows.size();
    const auto size = static_cast<std::size_t>(unknowns());
    double lacking = 0.0;
    for (const Row& row : rows) {
      lacking += row.value * row.value;
    }
    if (!(lacking > 0.0)) {
      return 0.0;
    }
    if (freedom.count == 0) {
      return 1.0;
    }
    // a: the rows of the constraint along each free direction.
    std::vector<double> a(count * freedom.count, 0.0);
    for (std::size_t r = 0; r < count; ++r) {
      for (std::size_t k = 0; k < freedom.count; ++k) {
        a[r * freedom.count + k] = along(rows[r], &freedom.basis[k * size]);
      }
    }
    std::vector<double> gram(count * count, 0.0);
    for (std::size_t p = 0; p < count; ++p) {
      for (std::size_t q = 0; q < count; ++q) {
        for (std::size_t k = 0; k < freedom.count; ++k) {
          gram[p * count + q] += a[p * freedom.count + k] * a[q * freedom.count + k];
        }
      }
    }
    std::vector<double> values;
    std::vector<double> vectors;
    eigen(gram, static_cast<int>(count), values, vectors);
    const double top = *std::max_element(values.begin(), values.end());
    double reached = 0.0;
    for (std::size_t k = 0; k < count; ++k) {
      // A way a thousand times narrower than the widest is that of a dead centre nearly left, not a way.
      if (values[k] > 1e-6 * std::max(top, 1e-300) && values[k] > 1e-14) {
        double part = 0.0;
        for (std::size_t r = 0; r < count; ++r) {
          part += vectors[r * count + k] * rows[r].value;
        }
        reached += part * part;
      }
    }
    return std::sqrt(std::max(0.0, 1.0 - reached / lacking));
  }

  // Whether, without one of the active constraints, another that does not hold would be left a way, where the bodies are.
  bool opens(std::vector<char>& active, std::size_t without, std::size_t constraint) {
    active[without] = 0;
    const Loose freedom = loose(active);
    active[without] = 1;
    return freedom.complete && locked(freedom, constraint) < 1.0 - 1e-6;
  }

  enum class Verdict { Solved, Conflicting, Unsolved };

  // Tries to add a constraint to active ones that hold where the bodies are.
  // A mechanism on a dead centre, or two directions along each other that
  // must be at an angle, give a descent nothing to follow: the bodies are
  // shaken along what the others leave free, a few times, and it is tried
  // from there. The constraint is at odds with the others when every such
  // try ends where they leave it no way to improve.
  Verdict admit(std::vector<char>& active, std::size_t constraint) {
    const std::vector<Rigid> base = poses_;
    const Loose freedom = loose(active);
    if (!freedom.complete) {
      return Verdict::Unsolved;
    }
    Random random;
    const auto size = static_cast<std::size_t>(unknowns());
    int tries = 0;
    int against = 0;
    const std::array<double, 4> reach{0.0, 0.05, 0.4, 1.2};
    for (std::size_t round = 0; round < reach.size(); ++round) {
      if (expired()) {
        timedOut_ = true;
        poses_ = base;
        return Verdict::Unsolved;
      }
      poses_ = base;
      Loose here;
      const Loose* free = &freedom;
      if (round > 0) {
        if (freedom.count == 0) {
          break;
        }
        std::vector<double> kick(size, 0.0);
        for (std::size_t k = 0; k < freedom.count; ++k) {
          const double share = random.next();
          for (std::size_t i = 0; i < size; ++i) {
            kick[i] += share * freedom.basis[k * size + i];
          }
        }
        double widest = 0.0;
        for (const double value : kick) {
          widest = std::max(widest, std::abs(value));
        }
        if (!(widest > 0.0)) {
          continue;
        }
        for (double& value : kick) {
          value *= reach[round] / widest;
        }
        nudge(kick.data());
        if (!descend(active)) {
          continue;
        }
        here = loose(active);
        if (!here.complete) {
          continue;
        }
        free = &here;
      }
      ++tries;
      if (locked(*free, constraint) > 1.0 - 1e-6) {
        ++against;
        continue;
      }
      // A descent that stops short of both a solution and a lock is taken up again from where the others hold nearest to it.
      for (int further = 0; further < 4; ++further) {
        active[constraint] = 1;
        const bool held = minimise(active);
        active[constraint] = 0;
        if (held) {
          return Verdict::Solved;
        }
        if (expired() || !descend(active)) {
          break;
        }
        const Loose stopped = loose(active);
        if (!stopped.complete) {
          break;
        }
        if (locked(stopped, constraint) > 1.0 - 1e-4) {
          ++against;
          break;
        }
      }
    }
    poses_ = base;
    return tries > 0 && against == tries ? Verdict::Conflicting : Verdict::Unsolved;
  }

  // The descent ends on the constraints, not at their nearest point to where
  // the bodies started: each of its steps is the shortest, their sum is not.
  // What the bodies moved along the directions the constraints leave free is
  // taken back, and the descent, now from very near, settles the rest.
  void settle(const std::vector<char>& active) {
    const auto size = static_cast<std::size_t>(unknowns());
    if (size == 0) {
      return;
    }
    for (int round = 0; round < 8 && !expired(); ++round) {
      const std::vector<double> offset = offsetFromStart();
      const Loose freedom = loose(active);
      if (!freedom.complete || freedom.count == 0) {
        return;
      }
      std::vector<double> back(size, 0.0);
      for (std::size_t k = 0; k < freedom.count; ++k) {
        const double* vector = &freedom.basis[k * size];
        const double along = std::inner_product(offset.begin(), offset.end(), vector, 0.0);
        for (std::size_t i = 0; i < size; ++i) {
          back[i] -= along * vector[i];
        }
      }
      double widest = 0.0;
      for (const double value : back) {
        widest = std::max(widest, std::abs(value));
      }
      if (widest < 1e-12) {
        return;
      }
      const std::vector<Rigid> before = poses_;
      nudge(back.data());
      if (!descend(active) || squaredOf(offsetFromStart()) >= squaredOf(offset)) {
        poses_ = before;
        return;
      }
    }
  }

  // Whether a constraint could be removed without freeing anything: its rows
  // are combinations of the others exactly when the block they have in the
  // projector onto the columns of the jacobian has no eigenvalue 1.
  bool redundant(const Loose& freedom, const std::vector<Row>& rows, std::size_t constraint) const {
    const Factor& f = freedom.factor;
    const std::size_t size = f.order;
    const std::size_t rank = f.rank;
    std::vector<std::size_t> placeOf(size);
    for (std::size_t i = 0; i < size; ++i) {
      placeOf[f.perm[i]] = i;
    }
    // t: each row of the constraint through the inverse of the factor.
    std::vector<std::vector<double>> t;
    for (const Row& row : rows) {
      if (row.constraint != constraint) {
        continue;
      }
      std::vector<double> y(rank, 0.0);
      for (std::size_t slot = 0; slot < row.body.size(); ++slot) {
        if (row.body[slot] < 0) {
          continue;
        }
        for (std::size_t k = 0; k < 6; ++k) {
          const std::size_t place = placeOf[static_cast<std::size_t>(row.body[slot]) * 6 + k];
          if (place < rank) {
            y[place] = row.block[slot][k];
          }
        }
      }
      for (std::size_t i = 0; i < rank; ++i) {
        const double* line = &f.l[i * size];
        double value = y[i];
        for (std::size_t k = 0; k < i; ++k) {
          value -= line[k] * y[k];
        }
        y[i] = value / line[i];
      }
      t.push_back(std::move(y));
    }
    const std::size_t count = t.size();
    if (count == 0) {
      return false;
    }
    std::vector<double> block(count * count, 0.0);
    for (std::size_t p = 0; p < count; ++p) {
      for (std::size_t q = 0; q < count; ++q) {
        block[p * count + q] = std::inner_product(t[p].begin(), t[p].end(), t[q].begin(), 0.0);
      }
    }
    std::vector<double> values;
    std::vector<double> vectors;
    eigen(block, static_cast<int>(count), values, vectors);
    return *std::max_element(values.begin(), values.end()) < 1.0 - 1e-6;
  }

  std::vector<Row> jacobian(const std::vector<char>& active) {
    std::vector<Row> rows;
    evaluate(active, rows, true);
    return rows;
  }

 private:
  struct Geometry {
    Vec3 pa, da, pb, db, pa2, pb2, dc;
  };

  const Rigid* pose(int body) const { return body >= 0 ? &poses_[static_cast<std::size_t>(body)] : nullptr; }
  Vec3 pointAt(int body, const Vec3& point) const { return body >= 0 ? place(poses_[static_cast<std::size_t>(body)], point) : point; }
  Vec3 directionAt(int body, const Vec3& direction) const {
    return body >= 0 ? rotate(poses_[static_cast<std::size_t>(body)].r, direction) : direction;
  }

  Geometry geometryOf(const Equation& e) const {
    return {pointAt(e.a, e.pointA),   directionAt(e.a, e.directionA), pointAt(e.b, e.pointB),      directionAt(e.b, e.directionB),
            pointAt(e.a2, e.pointA2), pointAt(e.b2, e.pointB2),       directionAt(e.c, e.directionC)};
  }

  static double squared(const std::vector<Row>& rows) {
    double sum = 0.0;
    for (const Row& row : rows) {
      sum += row.value * row.value;
    }
    return sum;
  }

  static double squaredOf(const std::vector<double>& values) { return std::inner_product(values.begin(), values.end(), values.begin(), 0.0); }

  static double along(const Row& row, const double* vector) {
    double sum = 0.0;
    for (std::size_t slot = 0; slot < row.body.size(); ++slot) {
      if (row.body[slot] >= 0) {
        const double* part = vector + static_cast<std::size_t>(row.body[slot]) * 6;
        for (std::size_t k = 0; k < 6; ++k) {
          sum += row.block[slot][k] * part[k];
        }
      }
    }
    return sum;
  }

  // Moves every body by its six unknowns: a shift, in units of the scale, and a turn about its centre.
  void nudge(const double* u) {
    for (std::size_t body = 0; body < poses_.size(); ++body) {
      const double weight = weights_[body];
      const double* own = u + body * 6;
      const Vec3 turn{own[3] * weight, own[4] * weight, own[5] * weight};
      const Vec3 shift{own[0] * weight * scale_, own[1] * weight * scale_, own[2] * weight * scale_};
      poses_[body] = turnedAbout(poses_[body], centre(body), rotationOf(turn), shift);
    }
  }

  // The unknowns that would bring every body from where it started to where it is.
  std::vector<double> offsetFromStart() const {
    std::vector<double> offset(poses_.size() * 6);
    for (std::size_t body = 0; body < poses_.size(); ++body) {
      const double weight = weights_[body];
      Matrix3 back;
      for (std::size_t i = 0; i < 3; ++i) {
        for (std::size_t j = 0; j < 3; ++j) {
          back[i][j] = start_[body].r[j][i];
        }
      }
      const Vec3 turn = rotationVector(product(poses_[body].r, back));
      const Vec3 shift = centre(body) - place(start_[body], centres_[body]);
      for (std::size_t k = 0; k < 3; ++k) {
        offset[body * 6 + k] = shift[k] / (weight * scale_);
        offset[body * 6 + 3 + k] = turn[k] / weight;
      }
    }
    return offset;
  }

  // The lower triangle of J^T J and J^T r.
  void assemble(const std::vector<Row>& rows, std::vector<double>& normal, std::vector<double>& gradient) const {
    const auto size = static_cast<std::size_t>(unknowns());
    std::fill(normal.begin(), normal.end(), 0.0);
    std::fill(gradient.begin(), gradient.end(), 0.0);
    std::array<std::size_t, 30> index{};
    std::array<double, 30> value{};
    for (const Row& row : rows) {
      std::size_t count = 0;
      for (std::size_t slot = 0; slot < row.body.size(); ++slot) {
        if (row.body[slot] < 0) {
          continue;
        }
        for (std::size_t k = 0; k < 6; ++k) {
          if (row.block[slot][k] != 0.0) {
            index[count] = static_cast<std::size_t>(row.body[slot]) * 6 + k;
            value[count] = row.block[slot][k];
            ++count;
          }
        }
      }
      for (std::size_t p = 0; p < count; ++p) {
        gradient[index[p]] += value[p] * row.value;
        for (std::size_t q = 0; q < count; ++q) {
          if (index[q] <= index[p]) {
            normal[index[p] * size + index[q]] += value[p] * value[q];
          }
        }
      }
    }
  }

  static std::array<double, 6>& blockOf(Row& row, int body) {
    for (std::size_t slot = 0; slot < row.body.size(); ++slot) {
      if (row.body[slot] == body || row.body[slot] < 0) {
        row.body[slot] = body;
        return row.block[slot];
      }
    }
    return row.block.back();
  }

  // What a row gains from a point of a body the row varies with as `gradient`.
  void pointTerm(Row& row, int body, const Vec3& point, const Vec3& gradient) const {
    if (body < 0) {
      return;
    }
    const auto index = static_cast<std::size_t>(body);
    const double weight = weights_[index];
    const Vec3 arm = cross(point - centre(index), gradient);
    auto& block = blockOf(row, body);
    for (std::size_t k = 0; k < 3; ++k) {
      block[k] += weight * scale_ * gradient[k];
      block[3 + k] += weight * arm[k];
    }
  }

  void directionTerm(Row& row, int body, const Vec3& direction, const Vec3& gradient) const {
    if (body < 0) {
      return;
    }
    const Vec3 arm = cross(direction, gradient);
    auto& block = blockOf(row, body);
    for (std::size_t k = 0; k < 3; ++k) {
      block[3 + k] += weights_[static_cast<std::size_t>(body)] * arm[k];
    }
  }

  void evaluate(const std::vector<char>& active, std::vector<Row>& rows, bool gradients) const {
    rows.clear();
    for (const Local& local : equations_) {
      if (active[local.constraint] != 0) {
        emit(local, rows, gradients);
      }
    }
  }

  // The residuals of one equation and, when asked for, how each varies with the unknowns of its bodies.
  void emit(const Local& local, std::vector<Row>& rows, bool gradients) const {
    const Equation& e = local.equation;
    const Geometry g = geometryOf(e);
    const Vec3 w = g.pb - g.pa;
    const double s = 1.0 / scale_;
    const auto add = [&](double value, bool length) -> Row& {
      Row row;
      row.value = value;
      row.length = length;
      row.constraint = local.constraint;
      rows.push_back(row);
      return rows.back();
    };
    const auto axisOf = [](std::size_t k) {
      Vec3 axis{};
      axis[k] = 1.0;
      return axis;
    };
    // A point of the second body at a distance from the line of the first.
    const auto fromLine = [&](double wanted) {
      const double alongLine = dot(w, g.da);
      const Vec3 q = w - g.da * alongLine;
      const double length = norm(q);
      Row& row = add((length - wanted) * s, true);
      if (gradients && length > 1e-12 * scale_) {
        const Vec3 away = q * (s / length);
        pointTerm(row, e.b, g.pb, away);
        pointTerm(row, e.a, g.pa, away * -1.0);
        directionTerm(row, e.a, g.da, away * -alongLine);
      }
    };
    switch (e.kind) {
      case Equation::Kind::Parallel:
        for (std::size_t k = 0; k < 3; ++k) {
          Row& row = add(g.da[k] - g.db[k] * e.sign, false);
          if (gradients) {
            directionTerm(row, e.a, g.da, axisOf(k));
            directionTerm(row, e.b, g.db, axisOf(k) * -e.sign);
          }
        }
        return;
      case Equation::Kind::Perpendicular: {
        Row& row = add(dot(g.da, g.db), false);
        if (gradients) {
          directionTerm(row, e.a, g.da, g.db);
          directionTerm(row, e.b, g.db, g.da);
        }
        return;
      }
      case Equation::Kind::Angle: {
        // As an angle and not as its cosine, which is flat near 0 and 180 degrees.
        const Vec3 t = g.db * e.sign;
        const Vec3 n = cross(g.da, t);
        const double sine = norm(n);
        const double cosine = dot(g.da, t);
        Row& row = add(std::atan2(sine, cosine) - std::acos(std::clamp(e.value, -1.0, 1.0)), false);
        if (gradients && sine > 1e-12) {
          const Vec3 normal = n * (1.0 / sine);
          directionTerm(row, e.a, g.da, cross(t, normal) * cosine - t * sine);
          directionTerm(row, e.b, g.db, (cross(normal, g.da) * cosine - g.da * sine) * e.sign);
        }
        return;
      }
      case Equation::Kind::Coincident:
        for (std::size_t k = 0; k < 3; ++k) {
          Row& row = add(w[k] * s, true);
          if (gradients) {
            pointTerm(row, e.b, g.pb, axisOf(k) * s);
            pointTerm(row, e.a, g.pa, axisOf(k) * -s);
          }
        }
        return;
      case Equation::Kind::OnPlane: {
        Row& row = add((dot(w, g.da) - e.value) * s, true);
        if (gradients) {
          pointTerm(row, e.b, g.pb, g.da * s);
          pointTerm(row, e.a, g.pa, g.da * -s);
          directionTerm(row, e.a, g.da, w * s);
        }
        return;
      }
      case Equation::Kind::OnLine: {
        const double alongLine = dot(w, g.da);
        for (std::size_t k = 0; k < 3; ++k) {
          Row& row = add((w[k] - g.da[k] * alongLine) * s, true);
          if (gradients) {
            const Vec3 across = (axisOf(k) - g.da * g.da[k]) * s;
            pointTerm(row, e.b, g.pb, across);
            pointTerm(row, e.a, g.pa, across * -1.0);
            directionTerm(row, e.a, g.da, (axisOf(k) * alongLine + w * g.da[k]) * -s);
          }
        }
        return;
      }
      case Equation::Kind::PointDistance: {
        const double length = norm(w);
        Row& row = add((length - e.value) * s, true);
        if (gradients && length > 1e-12 * scale_) {
          pointTerm(row, e.b, g.pb, w * (s / length));
          pointTerm(row, e.a, g.pa, w * (-s / length));
        }
        return;
      }
      case Equation::Kind::LineDistance:
        fromLine(e.value);
        return;
      case Equation::Kind::SkewDistance: {
        const Vec3 n = cross(g.da, g.db);
        const double length = norm(n);
        if (length < 1e-6) {
          fromLine(e.value);
          return;
        }
        const Vec3 normal = n * (1.0 / length);
        const double gap = dot(w, normal);
        const double side = gap >= 0.0 ? 1.0 : -1.0;
        Row& row = add((std::abs(gap) - e.value) * s, true);
        if (gradients) {
          const Vec3 h = w - normal * gap;
          pointTerm(row, e.b, g.pb, normal * (side * s));
          pointTerm(row, e.a, g.pa, normal * (-side * s));
          directionTerm(row, e.a, g.da, cross(g.db, h) * (side * s / length));
          directionTerm(row, e.b, g.db, cross(h, g.da) * (side * s / length));
        }
        return;
      }
      case Equation::Kind::MidPlane: {
        const Vec3 m = (g.pa + g.pa2 - g.pb - g.pb2) * 0.5;
        Row& row = add(dot(m, g.db) * s, true);
        if (gradients) {
          pointTerm(row, e.a, g.pa, g.db * (0.5 * s));
          pointTerm(row, e.a2, g.pa2, g.db * (0.5 * s));
          pointTerm(row, e.b, g.pb, g.db * (-0.5 * s));
          pointTerm(row, e.b2, g.pb2, g.db * (-0.5 * s));
          directionTerm(row, e.b, g.db, m * s);
        }
        return;
      }
      case Equation::Kind::Turn: {
        const Vec3& n = g.dc;
        const double na = dot(n, g.da);
        const double nb = dot(n, g.db);
        const double y = dot(n, cross(g.da, g.db));
        const double x = dot(g.da, g.db) - na * nb;
        const double q = x * x + y * y;
        double value = q > 1e-24 ? std::atan2(y, x) - e.value : 0.0;
        value = std::remainder(value, 2.0 * std::numbers::pi);
        Row& row = add(value, false);
        if (gradients && q > 1e-24) {
          directionTerm(row, e.a, g.da, (cross(g.db, n) * x - (g.db - n * nb) * y) * (1.0 / q));
          directionTerm(row, e.b, g.db, (cross(n, g.da) * x - (g.da - n * na) * y) * (1.0 / q));
          directionTerm(row, e.c, n, (cross(g.da, g.db) * x + (g.da * nb + g.db * na) * y) * (1.0 / q));
        }
        return;
      }
    }
  }

  double scale_;
  Clock::time_point deadline_;
  double holdsLength_ = 1e-7;
  double convergedLength_ = 1e-10;
  std::vector<Rigid> poses_;
  std::vector<Rigid> start_;
  std::vector<Vec3> centres_;
  std::vector<double> weights_;
  std::vector<Local> equations_;
  std::vector<std::uint32_t> ids_;
  std::vector<Row> rows_;
  bool timedOut_ = false;
};

void positive(Vec3& v) {
  for (const double component : v) {
    if (std::abs(component) > 1e-9) {
      if (component < 0.0) {
        v = v * -1.0;
      }
      return;
    }
  }
}

// Directions that span the same space as those given, chosen along the axes of
// the world wherever the space allows it.
std::vector<Vec3> tidy(std::vector<Vec3> span) {
  if (span.size() >= 3) {
    return {Vec3{1.0, 0.0, 0.0}, Vec3{0.0, 1.0, 0.0}, Vec3{0.0, 0.0, 1.0}};
  }
  if (span.size() == 2) {
    const Vec3 n = unit(cross(span[0], span[1]));
    Vec3 world{};
    world[leastAlong(n)] = 1.0;
    span[0] = unit(world - n * dot(world, n));
    span[1] = unit(cross(n, span[0]));
  }
  for (Vec3& direction : span) {
    direction = unit(direction);
    for (double& component : direction) {
      component = std::abs(component) < 1e-12 ? 0.0 : component;
    }
    positive(direction);
  }
  return span;
}

// The ways one body can still move, read from the rows it has in the
// directions nothing holds: pure translations first, then turns, each about
// the axis its velocity field is null on.
Freedom freedomOf(const std::vector<double>& null, int n, int nullCount, std::size_t body, const Vec3& centre, double scale) {
  Freedom freedom;
  if (nullCount == 0) {
    return freedom;
  }
  const auto count = static_cast<std::size_t>(nullCount);
  // b: the six rows of the body, one column for each free direction.
  std::vector<double> b(6 * count);
  for (std::size_t k = 0; k < count; ++k) {
    for (std::size_t i = 0; i < 6; ++i) {
      b[i * count + k] = null[k * static_cast<std::size_t>(n) + body * 6 + i];
    }
  }
  std::vector<double> gram(36, 0.0);
  for (std::size_t i = 0; i < 6; ++i) {
    for (std::size_t j = 0; j < 6; ++j) {
      for (std::size_t k = 0; k < count; ++k) {
        gram[i * 6 + j] += b[i * count + k] * b[j * count + k];
      }
    }
  }
  std::vector<double> values;
  std::vector<double> vectors;
  eigen(gram, 6, values, vectors);
  // The twists the body can follow: translation, in units of the scale, then turn.
  std::vector<std::array<double, 6>> twists;
  for (std::size_t k = 0; k < 6; ++k) {
    if (values[k] > free) {
      std::array<double, 6> twist{};
      for (std::size_t i = 0; i < 6; ++i) {
        twist[i] = vectors[i * 6 + k];
      }
      twists.push_back(twist);
    }
  }
  const int q = static_cast<int>(twists.size());
  freedom.count = q;
  if (q == 0) {
    return freedom;
  }
  const auto size = static_cast<std::size_t>(q);
  std::vector<double> turns(size * size, 0.0);
  for (std::size_t i = 0; i < size; ++i) {
    for (std::size_t j = 0; j < size; ++j) {
      turns[i * size + j] = twists[i][3] * twists[j][3] + twists[i][4] * twists[j][4] + twists[i][5] * twists[j][5];
    }
  }
  eigen(turns, q, values, vectors);
  std::vector<Vec3> translations;
  std::vector<std::array<double, 6>> turning;
  for (std::size_t k = 0; k < size; ++k) {
    std::array<double, 6> combined{};
    for (std::size_t i = 0; i < size; ++i) {
      for (std::size_t c = 0; c < 6; ++c) {
        combined[c] += vectors[i * size + k] * twists[i][c];
      }
    }
    if (values[k] > free) {
      turning.push_back(combined);
    } else {
      translations.push_back({combined[0], combined[1], combined[2]});
    }
  }
  freedom.translations = tidy(std::move(translations));
  if (turning.empty()) {
    return freedom;
  }
  // Orthonormal axes of the turns, then the twist that turns about each tidy axis.
  std::vector<Vec3> axes;
  for (const auto& twist : turning) {
    Vec3 w{twist[3], twist[4], twist[5]};
    for (const Vec3& known : axes) {
      w = w - known * dot(w, known);
    }
    if (norm(w) > 1e-9) {
      axes.push_back(unit(w));
    }
  }
  const std::size_t r = turning.size();
  for (const Vec3& axis : tidy(axes)) {
    // Least squares for the combination of turning twists whose turn is this axis.
    std::vector<double> m(r * r, 0.0);
    std::vector<double> rhs(r, 0.0);
    for (std::size_t i = 0; i < r; ++i) {
      const Vec3 wi{turning[i][3], turning[i][4], turning[i][5]};
      rhs[i] = dot(wi, axis);
      for (std::size_t j = 0; j < r; ++j) {
        m[i * r + j] = dot(wi, {turning[j][3], turning[j][4], turning[j][5]});
      }
    }
    if (!choleskySolve(m, static_cast<int>(r), rhs)) {
      continue;
    }
    Vec3 velocity{};
    for (std::size_t i = 0; i < r; ++i) {
      velocity = velocity + Vec3{turning[i][0], turning[i][1], turning[i][2]} * (rhs[i] * scale);
    }
    freedom.rotations.push_back({axis, centre + cross(axis, velocity)});
  }
  return freedom;
}

Solution solveGroup(const Problem& problem, const Options& options, Clock::time_point deadline) {
  System system(problem, deadline);
  Solution solution;
  const std::size_t count = system.constraints();
  std::vector<char> active(count, 1);
  const std::vector<Rigid> start = system.poses();
  // The constraints taken out for the others to hold, each with those that shared its disagreement.
  std::vector<std::size_t> removed;
  std::vector<std::vector<std::size_t>> sharing(count);
  bool held = false;
  while (true) {
    system.setPoses(start);
    if (system.minimise(active)) {
      held = true;
      break;
    }
    if (system.expired() || !options.classify) {
      break;
    }
    // Where a descent stops short, what does not agree has spread over the
    // constraints of one loop: the last made of them gives way.
    const std::vector<std::size_t> violated = system.violated(active);
    if (violated.empty()) {
      break;
    }
    active[violated.back()] = 0;
    removed.push_back(violated.back());
    sharing[violated.back()] = violated;
  }
  std::vector<char> conflicting(count, 0);
  std::vector<char> unsolved(count, 0);
  if (held) {
    std::sort(removed.begin(), removed.end());
    for (const std::size_t constraint : removed) {
      if (system.holds(constraint)) {
        active[constraint] = 1;
        continue;
      }
      switch (system.admit(active, constraint)) {
        case System::Verdict::Solved:
          active[constraint] = 1;
          break;
        case System::Verdict::Conflicting:
          // Of those that shared the disagreement where the descent stopped, the ones whose removal would let this one in.
          for (const std::size_t other : sharing[constraint]) {
            if (other != constraint && active[other] != 0 && !system.expired() && system.opens(active, other, constraint)) {
              conflicting[other] = 1;
            }
          }
          conflicting[constraint] = 1;
          break;
        case System::Verdict::Unsolved:
          unsolved[constraint] = 1;
          break;
      }
    }
    system.settle(active);
  } else {
    // No position was found where even some of them hold: nothing moves.
    system.setPoses(start);
    std::fill(active.begin(), active.end(), 1);
    for (const std::size_t constraint : system.violated(active)) {
      unsolved[constraint] = 1;
    }
    for (const std::size_t constraint : removed) {
      unsolved[constraint] = 1;
    }
    for (std::size_t k = 0; k < count; ++k) {
      active[k] = unsolved[k] != 0 ? 0 : 1;
    }
    if (system.expired()) {
      system.cutShort();
    }
  }
  for (std::size_t k = 0; k < count; ++k) {
    if (unsolved[k] != 0) {
      solution.unsolved.push_back(system.idOf(k));
    } else if (conflicting[k] != 0) {
      solution.conflicting.push_back(system.idOf(k));
    }
  }
  solution.solved = solution.unsolved.empty() && solution.conflicting.empty();
  for (const Rigid& pose : system.poses()) {
    solution.poses.push_back(placementOf(pose));
  }
  const int n = system.unknowns();
  if (options.analyse && n > options.analysedUpTo) {
    solution.tooLarge = true;
  } else if (options.analyse && system.expired()) {
    system.cutShort();
  } else if (options.analyse) {
    const System::Loose freedom = system.loose(active);
    if (freedom.complete) {
      const std::vector<Row> rows = system.jacobian(active);
      bool finished = true;
      for (std::size_t k = 0; k < count && finished; ++k) {
        if (system.expired()) {
          system.cutShort();
          finished = false;
        } else if (active[k] != 0 && system.redundant(freedom, rows, k)) {
          solution.redundant.push_back(system.idOf(k));
        }
      }
      if (finished) {
        solution.dof = static_cast<int>(freedom.count);
        for (std::size_t body = 0; body < problem.poses.size(); ++body) {
          solution.freedoms.push_back(
              freedomOf(freedom.basis, n, static_cast<int>(freedom.count), body, system.centre(body), system.scale()));
        }
        solution.analysed = true;
      } else {
        solution.redundant.clear();
      }
    }
  }
  solution.timedOut = system.timedOut();
  return solution;
}

// The bodies of a group, each after one it is tied to: the normal matrix then
// has its entries near the diagonal, which is what its factorisation costs by.
std::vector<std::size_t> ordered(const std::vector<std::size_t>& members, const std::vector<std::vector<std::size_t>>& tied) {
  std::vector<std::size_t> order;
  std::vector<char> seen(tied.size(), 0);
  std::vector<std::size_t> pending = members;
  std::stable_sort(pending.begin(), pending.end(), [&](std::size_t one, std::size_t other) { return tied[one].size() < tied[other].size(); });
  for (const std::size_t first : pending) {
    if (seen[first] != 0) {
      continue;
    }
    seen[first] = 1;
    order.push_back(first);
    for (std::size_t next = order.size() - 1; next < order.size(); ++next) {
      std::vector<std::size_t> around = tied[order[next]];
      std::stable_sort(around.begin(), around.end(), [&](std::size_t one, std::size_t other) { return tied[one].size() < tied[other].size(); });
      for (const std::size_t body : around) {
        if (seen[body] == 0) {
          seen[body] = 1;
          order.push_back(body);
        }
      }
    }
  }
  return order;
}

std::array<int, 5> bodiesOf(const Equation& equation) {
  const bool middle = equation.kind == Equation::Kind::MidPlane;
  return {equation.a, equation.b, middle ? equation.a2 : Equation::ground, middle ? equation.b2 : Equation::ground,
          equation.kind == Equation::Kind::Turn ? equation.c : Equation::ground};
}

}  // namespace

Solution solve(const Problem& problem, const Options& options) {
  const auto deadline = Clock::now() + std::chrono::duration_cast<Clock::duration>(std::chrono::duration<double>(options.seconds));
  const std::size_t bodies = problem.poses.size();
  // Bodies that no chain of constraints ties together are solved apart.
  std::vector<std::size_t> group(bodies);
  std::iota(group.begin(), group.end(), std::size_t{0});
  const auto root = [&](std::size_t body) {
    while (group[body] != body) {
      body = group[body] = group[group[body]];
    }
    return body;
  };
  std::vector<std::vector<std::size_t>> tied(bodies);
  for (const Constraint& constraint : problem.constraints) {
    std::optional<std::size_t> first;
    for (const Equation& equation : constraint.equations) {
      for (const int body : bodiesOf(equation)) {
        if (body < 0) {
          continue;
        }
        const auto index = static_cast<std::size_t>(body);
        if (first && *first != index) {
          group[root(index)] = root(*first);
          if (std::find(tied[index].begin(), tied[index].end(), *first) == tied[index].end()) {
            tied[index].push_back(*first);
            tied[*first].push_back(index);
          }
        } else if (!first) {
          first = index;
        }
      }
    }
  }
  Solution solution;
  solution.poses = problem.poses;
  solution.solved = true;
  solution.analysed = options.analyse;
  solution.freedoms.resize(options.analyse ? bodies : 0);
  // The group of ground alone comes first, under the key `bodies`.
  std::vector<std::size_t> keys{bodies};
  for (std::size_t body = 0; body < bodies; ++body) {
    if (root(body) == body) {
      keys.push_back(body);
    }
  }
  for (const std::size_t key : keys) {
    Problem part;
    part.scale = problem.scale;
    std::vector<std::size_t> members;
    for (std::size_t body = 0; body < bodies && key != bodies; ++body) {
      if (root(body) == key) {
        members.push_back(body);
      }
    }
    members = ordered(members, tied);
    std::vector<int> index(bodies, Equation::ground);
    for (std::size_t k = 0; k < members.size(); ++k) {
      index[members[k]] = static_cast<int>(k);
      part.poses.push_back(problem.poses[members[k]]);
      part.weights.push_back(members[k] < problem.weights.size() ? problem.weights[members[k]] : 1.0);
    }
    for (const Constraint& constraint : problem.constraints) {
      std::size_t owner = bodies;
      for (const Equation& equation : constraint.equations) {
        for (const int body : bodiesOf(equation)) {
          owner = body >= 0 ? root(static_cast<std::size_t>(body)) : owner;
        }
      }
      if (owner != key) {
        continue;
      }
      Constraint moved{constraint.id, {}};
      for (Equation equation : constraint.equations) {
        for (int* body : {&equation.a, &equation.b, &equation.a2, &equation.b2, &equation.c}) {
          *body = *body >= 0 ? index[static_cast<std::size_t>(*body)] : Equation::ground;
        }
        moved.equations.push_back(equation);
      }
      part.constraints.push_back(std::move(moved));
    }
    if (part.constraints.empty()) {
      // Nothing holds these bodies: each moves every way.
      for (const std::size_t body : members) {
        if (options.analyse) {
          solution.freedoms[body] = {6, tidy({Vec3{1, 0, 0}, Vec3{0, 1, 0}, Vec3{0, 0, 1}}), {}};
          for (const Vec3& axis : solution.freedoms[body].translations) {
            solution.freedoms[body].rotations.push_back({axis, problem.poses[body].origin});
          }
          solution.dof += 6;
        }
      }
      continue;
    }
    const Solution solved = solveGroup(part, options, deadline);
    solution.solved = solution.solved && solved.solved;
    solution.timedOut = solution.timedOut || solved.timedOut;
    solution.tooLarge = solution.tooLarge || solved.tooLarge;
    solution.analysed = solution.analysed && solved.analysed;
    solution.dof += solved.dof;
    solution.conflicting.insert(solution.conflicting.end(), solved.conflicting.begin(), solved.conflicting.end());
    solution.unsolved.insert(solution.unsolved.end(), solved.unsolved.begin(), solved.unsolved.end());
    solution.redundant.insert(solution.redundant.end(), solved.redundant.begin(), solved.redundant.end());
    for (std::size_t k = 0; k < members.size(); ++k) {
      solution.poses[members[k]] = solved.poses[k];
      if (options.analyse && k < solved.freedoms.size()) {
        solution.freedoms[members[k]] = solved.freedoms[k];
      }
    }
  }
  if (!solution.analysed) {
    solution.freedoms.clear();
    solution.redundant.clear();
    solution.dof = 0;
  }
  std::sort(solution.conflicting.begin(), solution.conflicting.end());
  std::sort(solution.unsolved.begin(), solution.unsolved.end());
  std::sort(solution.redundant.begin(), solution.redundant.end());
  return solution;
}

}  // namespace model::assembly
