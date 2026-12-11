// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "standards.hpp"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <map>
#include <mutex>
#include <stdexcept>
#include <utility>

namespace model::standards {

const std::vector<MetricSize>& metricSizes() {
  static const std::vector<MetricSize> sizes = {
      {"M1.6", 1.6, 0.35, {0.2}, 1.25, {1.7, 1.8, 2.0}, 3.5, 3.6},
      {"M2", 2.0, 0.4, {0.25}, 1.6, {2.2, 2.4, 2.6}, 4.4, 4.4},
      {"M2.5", 2.5, 0.45, {0.35}, 2.05, {2.7, 2.9, 3.1}, 5.5, 5.5},
      {"M3", 3.0, 0.5, {0.35}, 2.5, {3.2, 3.4, 3.6}, 6.5, 6.3},
      {"M4", 4.0, 0.7, {0.5}, 3.3, {4.3, 4.5, 4.8}, 8.0, 9.4},
      {"M5", 5.0, 0.8, {0.5}, 4.2, {5.3, 5.5, 5.8}, 10.0, 10.4},
      {"M6", 6.0, 1.0, {0.75}, 5.0, {6.4, 6.6, 7.0}, 11.0, 12.6},
      {"M8", 8.0, 1.25, {1.0, 0.75}, 6.8, {8.4, 9.0, 10.0}, 15.0, 17.3},
      {"M10", 10.0, 1.5, {1.25, 1.0}, 8.5, {10.5, 11.0, 12.0}, 18.0, 20.0},
      {"M12", 12.0, 1.75, {1.5, 1.25}, 10.2, {13.0, 13.5, 14.5}, 20.0, 0.0},
      {"M14", 14.0, 2.0, {1.5}, 12.0, {15.0, 15.5, 16.5}, 24.0, 0.0},
      {"M16", 16.0, 2.0, {1.5}, 14.0, {17.0, 17.5, 18.5}, 26.0, 0.0},
      {"M20", 20.0, 2.5, {2.0, 1.5}, 17.5, {21.0, 22.0, 24.0}, 33.0, 0.0},
      {"M24", 24.0, 3.0, {2.0, 1.5}, 21.0, {25.0, 26.0, 28.0}, 40.0, 0.0},
      {"M30", 30.0, 3.5, {2.0, 1.5}, 26.5, {31.0, 33.0, 35.0}, 50.0, 0.0},
      {"M36", 36.0, 4.0, {3.0, 2.0}, 32.0, {37.0, 39.0, 42.0}, 58.0, 0.0},
  };
  return sizes;
}

namespace {

std::string trimmedNumber(double value) {
  std::string text = std::to_string(value);
  text.erase(text.find_last_not_of('0') + 1);
  if (!text.empty() && text.back() == '.') {
    text.pop_back();
  }
  return text;
}

std::string known() {
  std::string list;
  for (const MetricSize& size : metricSizes()) {
    list += (list.empty() ? "" : ", ") + size.name;
  }
  return list;
}

Designation withPitch(const MetricSize& size, std::optional<double> pitch) {
  Designation result{&size, size.pitch, false, size.name};
  if (pitch && std::abs(*pitch - size.pitch) > 1e-9) {
    const auto found = std::find_if(size.finePitches.begin(), size.finePitches.end(),
                                    [&](double fine) { return std::abs(fine - *pitch) < 1e-9; });
    if (found == size.finePitches.end()) {
      std::string pitches = trimmedNumber(size.pitch);
      for (const double fine : size.finePitches) {
        pitches += ", " + trimmedNumber(fine);
      }
      throw std::invalid_argument(size.name + " has no pitch of " + trimmedNumber(*pitch) + ": its pitches are " + pitches);
    }
    result.pitch = *found;
    result.fine = true;
    result.callout = size.name + "x" + trimmedNumber(*found);
  }
  return result;
}

// A size read from its designation alone: its tap drill is the diameter less the pitch, and it has no clearance hole.
Designation named(double diameter, double pitch) {
  static std::mutex lock;
  static std::map<std::pair<double, double>, MetricSize> sizes;
  const std::lock_guard<std::mutex> guard(lock);
  auto found = sizes.find({diameter, pitch});
  if (found == sizes.end()) {
    MetricSize size;
    size.name = "M" + trimmedNumber(diameter);
    size.diameter = diameter;
    size.pitch = pitch;
    size.tapDrill = diameter - pitch;
    found = sizes.emplace(std::make_pair(diameter, pitch), size).first;
  }
  const MetricSize& size = found->second;
  return Designation{&size, pitch, true, size.name + "x" + trimmedNumber(pitch)};
}

}  // namespace

Designation metricThread(const std::string& designation) {
  std::string compact;
  for (const char c : designation) {
    if (c != ' ') {
      compact += static_cast<char>(c == 'X' ? 'x' : c == 'm' ? 'M' : c);
    }
  }
  const auto cross = compact.find('x');
  const std::string name = compact.substr(0, cross);
  std::optional<double> pitch;
  if (cross != std::string::npos) {
    try {
      std::size_t read = 0;
      pitch = std::stod(compact.substr(cross + 1), &read);
      if (read != compact.size() - cross - 1) {
        pitch.reset();
      }
    } catch (const std::exception&) {
      pitch.reset();
    }
    if (!pitch) {
      throw std::invalid_argument("\"" + designation + "\" is not a thread size: a size is written M6 or M6x1");
    }
  }
  for (const MetricSize& size : metricSizes()) {
    if (size.name == name) {
      return withPitch(size, pitch);
    }
  }
  // A designation that gives its own pitch says everything a thread needs: major diameter and pitch.
  if (pitch && name.size() > 1 && name[0] == 'M') {
    const char* begin = name.c_str() + 1;
    char* end = nullptr;
    const double diameter = std::strtod(begin, &end);
    const double ownPitch = pitch.value_or(0.0);
    if (end == name.c_str() + name.size() && diameter > 0.0 && ownPitch > 0.0 && ownPitch < diameter) {
      return named(diameter, ownPitch);
    }
  }
  throw std::invalid_argument("\"" + designation + "\" is not a metric size of the table: " + known());
}

std::optional<Designation> metricThread(double majorDiameter, std::optional<double> pitch) {
  for (const MetricSize& size : metricSizes()) {
    if (std::abs(size.diameter - majorDiameter) < 1e-6) {
      return withPitch(size, pitch);
    }
  }
  return std::nullopt;
}

double tapDrillOf(const Designation& thread) { return thread.fine ? thread.size->diameter - thread.pitch : thread.size->tapDrill; }

double minorFactor(bool internal) { return internal ? 1.082532 : 1.226869; }

double minorDiameterOf(const Designation& thread, bool internal) { return thread.size->diameter - minorFactor(internal) * thread.pitch; }

double counterboreDepthOf(const MetricSize& size) {
  const double allowance = size.diameter <= 6.0 ? 0.4 : size.diameter <= 20.0 ? 0.6 : size.diameter <= 27.0 ? 0.8 : 1.0;
  return size.diameter + allowance;
}

}  // namespace model::standards
