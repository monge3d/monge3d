// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <nlohmann/json.hpp>
#include <array>
#include <cstddef>
#include <optional>
#include <string>
#include <vector>

// A simulation study as the part file keeps it: see "Simulation" in the protocol.
namespace model::simulation {

// The study checked, with its defaults filled in; throws std::invalid_argument in words.
nlohmann::json checkedStudy(const nlohmann::json& study);

// Ansys Mechanical's sizing defaults (Meshing User's Guide): Element Size 0.05 x the diagonal of one
// box round every body (msh_dynamic_defaults.html, Initial Size Seed Assembly ds_initsizeseed.html),
// Min Size Factor 0.01 (msh_optlist.html), Growth Rate 1.85 for solids (msh_phy_pref.html).
inline constexpr double boundingBoxFactor = 0.05;
inline constexpr double minSizeFactor = 0.01;
inline constexpr double defaultGrowthRate = 1.85;

// The automatic size of one body: the study's, down to the body's volume over its area (half the
// thickness of a plate, two quadratic elements through it), never under a tenth of the study's nor
// `thinDiagonalFactor` x the body's own diagonal. Measured (decisions 405 and 423), not an Ansys default.
inline constexpr double thinDiagonalFactor = 0.02;
double bodySize(double studySize, double volume, double area, double diagonal);

// Hertz's half-width of the patch of two elastic bodies pressed by `force` N, moduli in MPa, mm: at a
// point for relative principal curvatures k1 >= k2 > `lineRatio` k1 (1/mm), along a line of `length`
// mm when k2 is under it; none when the faces conform (k1 not positive). An elliptical patch is taken
// as the circle of radius (R' R'')^(1/2), exact for a sphere.
inline constexpr double lineRatio = 0.05;
double reducedModulus(double e1, double nu1, double e2, double nu2);
std::optional<double> hertzHalfWidth(double force, double reducedModulus, double k1, double k2, double length);

// The automatic contact zone (decision 449): elements of `contactSizeFactor` x the half-width within
// `contactZoneFactor` x it of the touch, coarsened so that the zone holds at most `zoneElements`
// regular tetrahedra. Measured on the Hertz case of the campaign, not an Ansys default.
inline constexpr double contactSizeFactor = 1.0 / 3.0;
inline constexpr double contactZoneFactor = 3.0;
inline constexpr double zoneElements = 50000;
struct ContactZone {
  std::array<double, 3> from{};
  std::array<double, 3> to{};
  double radius = 0;
  double size = 0;
};
std::optional<ContactZone> contactZone(const std::array<double, 3>& from, const std::array<double, 3>& to, double halfWidth);
// Points at most `size` apart filling the zone, each with its size; the spacing widens to keep under `cap`.
std::vector<std::array<double, 4>> zonePoints(const ContactZone& zone, std::size_t cap);

// Degrees, the middle of the Span Angle Center range of "coarse", "medium" or "fine" (Coarse 91 to
// 60, Medium 75 to 24, Fine 36 to 12, msh_Span_Ang_Cent.html); none for another name.
std::optional<double> spanAngleOf(const std::string& name);

// What the mesher is asked for one element size, from a checked study mesh.
struct MeshSizing {
  double curvature = 0;
  double elementsPerEdge = 0;
  double grading = 0;
  double minSize = 0;
};
MeshSizing sizingOf(const nlohmann::json& mesh, double size);

}  // namespace model::simulation
