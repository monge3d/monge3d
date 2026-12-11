// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "mass.hpp"

#include <algorithm>
#include <cmath>
#include <stdexcept>

#include "assembly_solver.hpp"

namespace model::mass {

namespace {

double dot(const Vec3& a, const Vec3& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

// By the theorem of parallel axes: what a mass `m` at `d` from the centre adds.
double shifted(const Vec3& d, double m, std::size_t i, std::size_t j) { return m * ((i == j ? dot(d, d) : 0.0) - d[i] * d[j]); }

}  // namespace

Piece pieceOf(const kernel::MassProperties& properties, double density, const Matrix& rotation, const Vec3& origin) {
  Piece piece;
  piece.mass = properties.volume * density;
  piece.volume = properties.volume;
  piece.area = properties.area;
  for (std::size_t i = 0; i < 3; ++i) {
    piece.centre[i] = origin[i] + rotation[i][0] * properties.centroid[0] + rotation[i][1] * properties.centroid[1] + rotation[i][2] * properties.centroid[2];
  }
  // R I R^T: the inertia turned with the body.
  for (std::size_t i = 0; i < 3; ++i) {
    for (std::size_t j = 0; j < 3; ++j) {
      double sum = 0.0;
      for (std::size_t k = 0; k < 3; ++k) {
        for (std::size_t l = 0; l < 3; ++l) {
          sum += rotation[i][k] * properties.inertia[k][l] * rotation[j][l];
        }
      }
      piece.inertia[i][j] = sum * density;
    }
  }
  return piece;
}

Vec3 centreOf(const std::vector<Piece>& pieces) {
  if (pieces.empty()) {
    throw std::invalid_argument("there is no body to measure");
  }
  double mass = 0.0;
  Vec3 moment{};
  for (const Piece& piece : pieces) {
    mass += piece.mass;
    for (std::size_t i = 0; i < 3; ++i) {
      moment[i] += piece.centre[i] * piece.mass;
    }
  }
  if (!(mass > 0.0)) {
    throw std::invalid_argument("the bodies have no mass: sheets have none, and a density must be positive");
  }
  return {moment[0] / mass, moment[1] / mass, moment[2] / mass};
}

Json combined(const std::vector<Piece>& pieces) {
  const Vec3 centre = centreOf(pieces);
  double mass = 0.0;
  double volume = 0.0;
  double area = 0.0;
  Matrix inertia{};
  for (const Piece& piece : pieces) {
    mass += piece.mass;
    volume += piece.volume;
    area += piece.area;
    const Vec3 d{piece.centre[0] - centre[0], piece.centre[1] - centre[1], piece.centre[2] - centre[2]};
    for (std::size_t i = 0; i < 3; ++i) {
      for (std::size_t j = 0; j < 3; ++j) {
        inertia[i][j] += piece.inertia[i][j] + shifted(d, piece.mass, i, j);
      }
    }
  }
  Matrix atOrigin = inertia;
  for (std::size_t i = 0; i < 3; ++i) {
    for (std::size_t j = 0; j < 3; ++j) {
      atOrigin[i][j] += shifted(centre, mass, i, j);
    }
  }
  std::vector<double> matrix;
  for (const Vec3& row : inertia) {
    matrix.insert(matrix.end(), row.begin(), row.end());
  }
  std::vector<double> values;
  std::vector<double> vectors;
  assembly::symmetricEigen(matrix, 3, values, vectors);
  std::array<std::size_t, 3> order{0, 1, 2};
  std::sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return values[a] < values[b]; });
  Json moments = Json::array();
  Json axes = Json::array();
  Json gyration = Json::array();
  for (const std::size_t k : order) {
    moments.push_back(values[k]);
    axes.push_back({vectors[k], vectors[3 + k], vectors[6 + k]});
    gyration.push_back(std::sqrt(std::max(values[k], 0.0) / mass));
  }
  return {{"bodies", pieces.size()},
          {"volume", volume},
          {"area", area},
          {"centroid", centre},
          {"centerOfMass", centre},
          {"density", volume > 0.0 ? mass / volume : 0.0},
          {"mass", mass},
          {"principalMoments", std::move(moments)},
          {"principalAxes", std::move(axes)},
          {"radiiOfGyration", std::move(gyration)},
          {"inertia", inertia},
          {"inertiaAtOrigin", atOrigin}};
}

}  // namespace model::mass
