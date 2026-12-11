// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <cstddef>
#include <stdexcept>
#include <string>

namespace simulation {

// Told the residual over the load at each iteration, throws std::runtime_error as soon as it rises
// above 1 after `rising` iterations (an operator the method does not accept, not a slow one), or has
// not halved in `patience` iterations. A patience of 0 watches nothing.
struct ResidualWatch {
  static constexpr std::size_t rising = 20;
  std::size_t patience = 0;
  std::size_t count = 0;
  double checkpoint = 1.0;

  void operator()(double relative) {
    ++count;
    if (patience == 0) {
      return;
    }
    if (count >= rising && !(relative <= 1.0)) {
      throw std::runtime_error("diverging, at a residual of " + std::to_string(relative) + " after " + std::to_string(count) + " iterations");
    }
    if (count % patience == 0) {
      if (!(relative <= 0.5 * checkpoint)) {
        throw std::runtime_error("stalled at a residual of " + std::to_string(relative) + " after " + std::to_string(count) + " iterations");
      }
      checkpoint = relative;
    }
  }
};

}  // namespace simulation
