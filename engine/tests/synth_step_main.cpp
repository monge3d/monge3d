// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Usage: synth-step <out.step> [--parts N] [--occurrences M] [--subassemblies S] [--copies C] [--detail D] [--bodies B]
// Writes a synthetic STEP assembly and prints what it holds as JSON on stdout.
#include <cstdio>
#include <cstdlib>
#include <exception>
#include <fstream>
#include <string>

#include "synth_step.hpp"

int main(int argc, char** argv) {
  if (argc < 2) {
    std::fputs("usage: synth-step <out.step> [--parts N] [--occurrences M] [--subassemblies S] [--copies C] [--detail D] [--bodies B]\n", stderr);
    return 2;
  }
  synth::Spec spec;
  for (int k = 2; k + 1 < argc; k += 2) {
    const std::string flag = argv[k];
    const int value = std::atoi(argv[k + 1]);
    if (flag == "--parts") {
      spec.parts = value;
    } else if (flag == "--occurrences") {
      spec.occurrences = value;
    } else if (flag == "--subassemblies") {
      spec.subassemblies = value;
    } else if (flag == "--copies") {
      spec.copies = value;
    } else if (flag == "--detail") {
      spec.detail = value;
    } else if (flag == "--bodies") {
      spec.bodies = value;
    } else {
      std::fprintf(stderr, "unknown option %s\n", flag.c_str());
      return 2;
    }
  }
  synth::Made made;
  try {
    made = synth::assembly(spec);
  } catch (const std::exception& error) {
    std::fprintf(stderr, "synth-step: %s\n", error.what());
    return 1;
  } catch (...) {
    std::fputs("synth-step: the geometry library refused the assembly\n", stderr);
    return 1;
  }
  std::ofstream(argv[1], std::ios::binary) << made.text;
  std::printf("{\"parts\":%d,\"assemblies\":%d,\"leafOccurrences\":%d,\"occurrences\":%d,\"bytes\":%zu}\n", made.parts, made.assemblies,
              made.leafOccurrences, made.occurrences, made.text.size());
  return 0;
}
