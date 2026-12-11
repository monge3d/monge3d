// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// Sizes read from standards: ISO metric threads and the holes made for them.
// Private to the engine. Each column says which standard it is taken from; a
// null value means the standard has no such size.

#include <array>
#include <optional>
#include <string>
#include <vector>

namespace model::standards {

struct MetricSize {
  // "M6": ISO 261.
  std::string name;
  // Nominal (major) diameter.
  double diameter = 0.0;
  // Coarse pitch: ISO 261.
  double pitch = 0.0;
  // Fine pitches: ISO 262 selected sizes, as reproduced in
  // https://en.wikipedia.org/wiki/ISO_metric_screw_thread (read 2026-11-26).
  std::vector<double> finePitches;
  // Tap drill for the coarse pitch: ISO 2306. A fine pitch P takes diameter - P.
  double tapDrill = 0.0;
  // Clearance hole, fine, medium and coarse series (H12, H13, H14): ISO 273.
  std::array<double, 3> clearance{};
  // Counterbore for a hexagon socket head cap screw (ISO 4762) without washer: DIN 974-1, series 1.
  double counterbore = 0.0;
  // Countersink Dc min, 90 degrees, for ISO 7721 heads: ISO 15065:2005 table 1 (M1.6 to M10), M2 to M10 also engineersbible.com.
  double countersink = 0.0;
};

const std::vector<MetricSize>& metricSizes();

// The size a designation names: "M6", "M6x1", "M10 x 1.25". The pitch is the
// coarse one unless the designation gives a fine pitch of that size.
struct Designation {
  const MetricSize* size = nullptr;
  double pitch = 0.0;
  bool fine = false;
  std::string callout;
};
Designation metricThread(const std::string& designation);
// The same from a diameter and, if any, a pitch.
std::optional<Designation> metricThread(double majorDiameter, std::optional<double> pitch);

// ISO 2306.
double tapDrillOf(const Designation& thread);
// How many pitches the minor diameter is under the major one: 1.082532 for an
// internal thread (D1 of the basic profile, ISO 724), 1.226869 for the root of
// an external one (d3, with the root radius of ISO 965-1 and DIN 13).
double minorFactor(bool internal);
double minorDiameterOf(const Designation& thread, bool internal);
// How much deeper than the head of an ISO 4762 screw (as high as its diameter) a counterbore is: DIN 974-1.
double counterboreDepthOf(const MetricSize& size);

}  // namespace model::standards
