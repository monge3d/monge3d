// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <cmath>
#include <functional>
#include <numbers>

#include "simulation/simulation.hpp"

namespace simulation {

double vonMises(const std::array<double, 6>& s) {
  const double a = s[0] - s[1];
  const double b = s[1] - s[2];
  const double c = s[2] - s[0];
  return std::sqrt(0.5 * (a * a + b * b + c * c) + 3 * (s[3] * s[3] + s[4] * s[4] + s[5] * s[5]));
}

Vec3 principal(const std::array<double, 6>& s) {
  const double off = s[3] * s[3] + s[4] * s[4] + s[5] * s[5];
  if (off == 0) {
    Vec3 diagonal = {s[0], s[1], s[2]};
    std::ranges::sort(diagonal, std::greater<>());
    return diagonal;
  }
  const double q = (s[0] + s[1] + s[2]) / 3;
  const double p = std::sqrt(((s[0] - q) * (s[0] - q) + (s[1] - q) * (s[1] - q) + (s[2] - q) * (s[2] - q) + 2 * off) / 6);
  if (p == 0) {
    return {q, q, q};
  }
  const double xx = (s[0] - q) / p;
  const double yy = (s[1] - q) / p;
  const double zz = (s[2] - q) / p;
  const double xy = s[3] / p;
  const double yz = s[4] / p;
  const double zx = s[5] / p;
  const double det = xx * (yy * zz - yz * yz) - xy * (xy * zz - yz * zx) + zx * (xy * yz - yy * zx);
  const double phi = std::acos(std::clamp(det / 2, -1.0, 1.0)) / 3;
  const double first = q + 2 * p * std::cos(phi);
  const double third = q + 2 * p * std::cos(phi + 2 * std::numbers::pi / 3);
  return {first, 3 * q - first - third, third};
}

std::vector<std::string> freeMotions(const std::vector<std::pair<Vec3, Vec3>>& held, const Vec3& centre, double size) {
  using Matrix = std::array<std::array<double, 6>, 6>;
  Matrix m{};
  const double scale = size > 0 ? size : 1.0;
  for (const auto& [point, d] : held) {
    const Vec3 r = {(point[0] - centre[0]) / scale, (point[1] - centre[1]) / scale, (point[2] - centre[2]) / scale};
    // The component along d of the rigid motion (t, w): d.t + (r x d).w.
    const std::array<double, 6> row = {d[0], d[1], d[2], r[1] * d[2] - r[2] * d[1], r[2] * d[0] - r[0] * d[2], r[0] * d[1] - r[1] * d[0]};
    for (std::size_t i = 0; i < 6; ++i) {
      for (std::size_t j = 0; j < 6; ++j) {
        m[i][j] += row[i] * row[j];
      }
    }
  }
  // Cyclic Jacobi rotations: `v` gathers the eigenvectors as columns.
  Matrix v{};
  for (std::size_t i = 0; i < 6; ++i) {
    v[i][i] = 1;
  }
  for (int sweep = 0; sweep < 60; ++sweep) {
    double offDiagonal = 0;
    for (std::size_t i = 0; i < 6; ++i) {
      for (std::size_t j = i + 1; j < 6; ++j) {
        offDiagonal += m[i][j] * m[i][j];
      }
    }
    if (offDiagonal < 1e-30) {
      break;
    }
    for (std::size_t p = 0; p < 6; ++p) {
      for (std::size_t q = p + 1; q < 6; ++q) {
        if (std::abs(m[p][q]) < 1e-300) {
          continue;
        }
        const double theta = (m[q][q] - m[p][p]) / (2 * m[p][q]);
        const double t = (theta >= 0 ? 1.0 : -1.0) / (std::abs(theta) + std::sqrt(theta * theta + 1));
        const double c = 1 / std::sqrt(t * t + 1);
        const double s = t * c;
        for (std::size_t k = 0; k < 6; ++k) {
          const double kp = m[k][p];
          const double kq = m[k][q];
          m[k][p] = c * kp - s * kq;
          m[k][q] = s * kp + c * kq;
        }
        for (std::size_t k = 0; k < 6; ++k) {
          const double pk = m[p][k];
          const double qk = m[q][k];
          m[p][k] = c * pk - s * qk;
          m[q][k] = s * pk + c * qk;
        }
        for (std::size_t k = 0; k < 6; ++k) {
          const double kp = v[k][p];
          const double kq = v[k][q];
          v[k][p] = c * kp - s * kq;
          v[k][q] = s * kp + c * kq;
        }
      }
    }
  }
  double largest = 0;
  for (std::size_t i = 0; i < 6; ++i) {
    largest = std::max(largest, m[i][i]);
  }
  static const std::array<const char*, 3> axes = {"X", "Y", "Z"};
  std::vector<std::string> free;
  for (std::size_t i = 0; i < 6; ++i) {
    if (largest > 0 && m[i][i] > 1e-9 * largest) {
      continue;
    }
    double translation = 0;
    double rotation = 0;
    std::size_t tAxis = 0;
    std::size_t rAxis = 0;
    for (std::size_t k = 0; k < 3; ++k) {
      if (std::abs(v[k][i]) > std::abs(v[tAxis][i])) {
        tAxis = k;
      }
      if (std::abs(v[3 + k][i]) > std::abs(v[3 + rAxis][i])) {
        rAxis = k;
      }
      translation += v[k][i] * v[k][i];
      rotation += v[3 + k][i] * v[3 + k][i];
    }
    std::string name = translation >= rotation ? std::string("translation along ") + axes[tAxis] : std::string("rotation about ") + axes[rAxis];
    if (std::ranges::find(free, name) == free.end()) {
      free.push_back(std::move(name));
    }
  }
  // Six free motions need not be named one by one.
  if (largest == 0 || held.empty()) {
    return {"translation along X", "translation along Y", "translation along Z", "rotation about X", "rotation about Y", "rotation about Z"};
  }
  return free;
}

std::string freeText(const std::vector<Body>& bodies, const std::vector<FreePiece>& free) {
  if (free.empty()) {
    return {};
  }
  const FreePiece& first = free.front();
  std::string names;
  for (const std::uint32_t b : first.bodies) {
    names += (names.empty() ? "" : " and ") + bodies[b].name;
  }
  if (first.piece > 0) {
    names += ", piece " + std::to_string(first.piece) + " of " + std::to_string(first.pieces) + ",";
  }
  std::string motions;
  for (const std::string& motion : first.motions) {
    motions += (motions.empty() ? "" : ", ") + motion;
  }
  std::string text = names + (first.bodies.size() > 1 ? " are" : " is") + " free to move (" + motions + "): add constraints that hold " + (first.bodies.size() > 1 ? "them" : "it");
  if (free.size() > 1) {
    text += ", and " + std::to_string(free.size() - 1) + (free.size() == 2 ? " more piece is free" : " more pieces are free");
  }
  return text;
}

}  // namespace simulation
