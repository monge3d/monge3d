// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Usage: step-parts <out dir> [name ...]
// Builds the test parts (all, or those named), writes each as <name>.step and the measures expected
// of every one in manifest.json. A part the engine fails to build is listed there with its error.
#include <chrono>
#include <cstdio>
#include <exception>
#include <filesystem>
#include <fstream>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "step_parts.hpp"

namespace {

int run(int argc, char** argv) {
  if (argc < 2) {
    std::fputs("usage: step-parts <out dir> [name ...]\n", stderr);
    return 2;
  }
  const std::filesystem::path dir = argv[1];
  std::filesystem::create_directories(dir);
  const std::set<std::string> wanted(argv + 2, argv + argc);
  nlohmann::json parts = nlohmann::json::array();
  int failed = 0;
  for (const stepparts::Recipe& recipe : stepparts::recipes()) {
    if (!wanted.empty() && !wanted.contains(recipe.name)) {
      continue;
    }
    nlohmann::json entry{{"name", recipe.name}, {"family", recipe.family}, {"level", recipe.level}};
    const auto start = std::chrono::steady_clock::now();
    try {
      const std::vector<kernel::Solid> bodies = recipe.build();
      const stepparts::Measures measures = stepparts::measuresOf(bodies);
      std::vector<const kernel::Solid*> all;
      all.reserve(bodies.size());
      for (const kernel::Solid& body : bodies) {
        all.push_back(&body);
      }
      const std::string file = recipe.name + ".step";
      std::ofstream(dir / file, std::ios::binary) << kernel::exportStep(all);
      entry["file"] = file;
      entry["bodies"] = measures.bodies;
      entry["volume"] = measures.volume;
      entry["area"] = measures.area;
      entry["faces"] = measures.faces;
      entry["edges"] = measures.edges;
      entry["valid"] = measures.valid;
    } catch (const std::exception& error) {
      entry["error"] = error.what();
    } catch (...) {
      entry["error"] = "the geometry library refused the part";
    }
    const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    if (entry.contains("error")) {
      ++failed;
      std::fprintf(stderr, "step-parts: %s failed: %s\n", recipe.name.c_str(), entry["error"].get<std::string>().c_str());
    } else {
      std::fprintf(stderr, "step-parts: %s %.1f s, %d bodies, %d faces%s\n", recipe.name.c_str(), seconds, entry["bodies"].get<int>(),
                   entry["faces"].get<int>(), entry["valid"].get<bool>() ? "" : ", INVALID");
    }
    parts.push_back(std::move(entry));
  }
  const nlohmann::json manifest{{"generator", "step-parts"}, {"units", "mm"}, {"parts", parts}};
  std::ofstream(dir / "manifest.json") << manifest.dump(2) << '\n';
  std::fprintf(stderr, "step-parts: %zu parts, %d failed, in %s\n", parts.size(), failed, dir.string().c_str());
  return failed == 0 ? 0 : 1;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(argc, argv);
  } catch (const std::exception& error) {
    std::fprintf(stderr, "step-parts: %s\n", error.what());
  } catch (...) {
    std::fputs("step-parts: stopped\n", stderr);
  }
  return 1;
}
