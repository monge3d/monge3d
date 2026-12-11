// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <functional>
#include <string>
#include <vector>

#include "kernel/solid.hpp"

namespace stepparts {

// A test part of the STEP campaign: its bodies are built by the engine's own operations, at a level
// of difficulty from 1 (easy) to 3 (hard) within its family.
struct Recipe {
  std::string name;
  std::string family;
  int level = 1;
  std::function<std::vector<kernel::Solid>()> build;
};

struct Measures {
  int bodies = 0;
  double volume = 0.0;
  double area = 0.0;
  int faces = 0;
  int edges = 0;
  bool valid = false;
};

// Always the same parts, in the same order, with the same sizes.
std::vector<Recipe> recipes();

Measures measuresOf(const std::vector<kernel::Solid>& bodies);

}  // namespace stepparts
