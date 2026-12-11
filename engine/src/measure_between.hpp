// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// `measure.between`, shared by the part and the assembly: how its parameters are read and its
// answer written.

#include <array>
#include <functional>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include "kernel/solid.hpp"
#include "model/document.hpp"

namespace model {

// `a` and `b` are each one reference or an array of them, a set measured as one.
inline Json measureBetween(const Json& params, const std::function<kernel::Pick(const Json&)>& pick) {
  const auto side = [&](const char* key) {
    const Json& given = params.at(key);
    std::vector<kernel::Pick> picks;
    if (given.is_array()) {
      if (given.empty()) {
        throw std::invalid_argument(std::string("`") + key + "` lists no object");
      }
      for (const Json& each : given) {
        picks.push_back(pick(each));
      }
    } else {
      picks.push_back(pick(given));
    }
    return picks;
  };
  const auto first = side("a");
  const auto second = side("b");
  kernel::BetweenOptions options;
  options.underlying = params.value("underlying", false);
  std::optional<kernel::Pick> alongPick;
  if (params.contains("along")) {
    const Json& along = params.at("along");
    if (along.is_array()) {
      options.along = along.get<std::array<double, 3>>();
    } else {
      alongPick = pick(along);
      options.alongPick = &*alongPick;
    }
  }
  const kernel::Between found = kernel::measureBetween(first, second, options);
  const auto distance = [](const kernel::Distance& d) { return Json{{"distance", d.value}, {"pointA", d.a}, {"pointB", d.b}}; };
  Json result = {{"minimum", distance(found.minimum)}};
  if (found.maximum) {
    result["maximum"] = distance(*found.maximum);
  }
  if (found.projected) {
    result["projected"] = distance(*found.projected);
    result["projected"]["direction"] = found.direction;
  }
  if (found.centre) {
    result["centre"] = distance(*found.centre);
  }
  if (found.angle) {
    result["angle"] = {{"inner", *found.angle}};
    // Parallel or opposite directions bound no wedge: 360 or 180 again would read as an angle between them.
    if (constexpr double flat = 1e-9; *found.angle > flat && *found.angle < 180.0 - flat) {
      result["angle"]["outer"] = 360.0 - *found.angle;
    }
  }
  if (!found.notes.empty()) {
    result["notes"] = found.notes;
  }
  return result;
}

}  // namespace model
