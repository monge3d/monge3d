// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "assembly_support.hpp"
#include "stage_timing.hpp"
#include "synth_step.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <sstream>
#include <string>

#include <unistd.h>

#include <BRepCheck_Analyzer.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedMapOfShape.hxx>

using namespace assembled;

TEST_CASE("A synthetic STEP assembly opens with the counts it was generated with", "[import][assembly][synthetic]") {
  synth::Spec spec;
  spec.parts = 6;
  spec.occurrences = 2;
  spec.subassemblies = 3;
  spec.copies = 2;
  spec.detail = 3;
  const synth::Made made = synth::assembly(spec);
  CHECK(made.parts == 6);
  CHECK(made.assemblies == 4);
  CHECK(made.leafOccurrences == 24);
  CHECK(made.occurrences == 30);

  Session session("test");
  const auto into = newPart(session, "model1");
  const Json imported = call(session, "doc.importStep", {{"doc", into}, {"content", made.text}, {"name", "synthetic"}});
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["counts"] == Json{{"parts", 6}, {"assemblies", 4}, {"empty", 0}});
  CHECK(imported["problems"].empty());
  const Json state = call(session, "assembly.state", {{"doc", imported["doc"]}});
  CHECK(state["counts"]["occurrences"] == 30);
  // The list also holds the assemblies; the parts that carry bodies are the leaves.
  int leaves = 0;
  int solidParts = 0;
  for (const Json& part : state["parts"]) {
    if (part["bodies"].get<int>() > 0) {
      ++solidParts;
      leaves += part["occurrences"].get<int>();
    }
  }
  CHECK(solidParts == 6);
  CHECK(leaves == made.leafOccurrences);
}

TEST_CASE("The synthetic parts are valid solids drilled as many times as the detail asks", "[import][synthetic]") {
  const auto facesOf = [](const TopoDS_Shape& shape) {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(shape, TopAbs_FACE, faces);
    return faces.Extent();
  };
  // Each kind keeps the faces of its block (a box, a cylinder, a disc) plus one wall per hole.
  constexpr std::array<int, 3> plain = {6, 3, 3};
  for (int kind = 0; kind < 3; ++kind) {
    for (const int detail : {1, 4}) {
      const TopoDS_Shape part = synth::partShape(kind, detail);
      INFO("kind " << kind << " detail " << detail);
      CHECK(BRepCheck_Analyzer(part).IsValid());
      CHECK(facesOf(part) == plain[static_cast<std::size_t>(kind)] + detail);
    }
  }
}

TEST_CASE("A synthetic STEP assembly without subassemblies places the parts in the top", "[import][assembly][synthetic]") {
  synth::Spec spec;
  spec.parts = 4;
  spec.occurrences = 3;
  spec.subassemblies = 0;
  const synth::Made made = synth::assembly(spec);
  CHECK(made.assemblies == 1);
  CHECK(made.occurrences == 12);
  Session session("test");
  const auto into = newPart(session, "model1");
  const Json imported = call(session, "doc.importStep", {{"doc", into}, {"content", made.text}});
  REQUIRE(errorOf(imported).empty());
  CHECK(imported["counts"] == Json{{"parts", 4}, {"assemblies", 1}, {"empty", 0}});
  CHECK(call(session, "assembly.state", {{"doc", imported["doc"]}})["counts"]["occurrences"] == 12);
}

namespace {

double residentMegabytes() {
  std::ifstream status("/proc/self/status");
  std::string line;
  while (std::getline(status, line)) {
    if (line.starts_with("VmRSS:")) {
      return std::stod(line.substr(6)) / 1024.0;
    }
  }
  return 0.0;
}

}  // namespace

TEST_CASE("A synthetic assembly of 64 parts reopens lightweight without building any part", "[import][assembly][synthetic][load]") {
  synth::Spec spec;
  spec.parts = 64;
  spec.occurrences = 1;
  spec.subassemblies = 4;
  spec.copies = 1;
  spec.detail = 2;
  const synth::Made made = synth::assembly(spec);
  std::string saved;
  {
    Session session("test");
    const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", made.text}, {"name", "synthetic"}});
    REQUIRE(errorOf(imported).empty());
    saved = call(session, "doc.save", {{"doc", imported["doc"]}})["content"].get<std::string>();
  }
  const auto clock = [] { return std::chrono::steady_clock::now(); };
  std::map<std::string, double> took;
  std::map<std::string, Json> states;
  // Exact first: what it frees is then at hand for the lightweight opening, so that its memory is not flattered.
  // The gates keep `.logs` of the container; elsewhere the bench lines go to the output alone.
  const std::filesystem::path logs = std::filesystem::is_directory("/work/.logs") ? std::filesystem::path("/work/.logs/load-states-bench.log") : std::filesystem::path();
  const std::filesystem::path stages = std::filesystem::temp_directory_path() / ("monge3d-load-states-" + std::to_string(::getpid()) + ".log");
  for (const std::string load : {"exact", "automatic"}) {
    Session session("test");
    // The engine's own split of each request, beside the totals.
    std::filesystem::remove(stages);
    timing::setTarget(stages.string());
    const double before = residentMegabytes();
    const auto start = clock();
    const Json opened = call(session, "doc.load", {{"content", saved}, {"load", load}});
    REQUIRE(errorOf(opened).empty());
    const double loaded = std::chrono::duration<double, std::milli>(clock() - start).count();
    states[load] = call(session, "assembly.state", {{"doc", opened["doc"]}});
    for (const Json& part : states[load]["parts"]) {
      if (part["bodies"].get<int>() > 0) {
        REQUIRE(errorOf(call(session, "doc.names", {{"doc", part["doc"]}})).empty());
      }
    }
    took[load] = std::chrono::duration<double, std::milli>(clock() - start).count();
    timing::setTarget("");
    std::ostringstream ran;
    ran << std::ifstream(stages).rdbuf();
    std::filesystem::remove(stages);
    CHECK((ran.str().find(" feature.importedBody ") != std::string::npos) == (load == "exact"));
    if (load == "automatic") {
      CHECK(ran.str().find(" shapes.read ") == std::string::npos);
    }
    std::ostringstream line;
    line << "bench: 64 parts reopened " << load << ": open, state and names in " << took[load] << " ms (doc.load " << loaded << " ms), "
         << opened["lightweight"].size() << " parts lightweight, resident memory " << (residentMegabytes() - before) << " MB more\n";
    std::cout << line.str();
    // ctest shows the output of failed tests only: the bench numbers also go to the logs of the gates.
    if (!logs.empty()) {
      std::ofstream(logs, std::ios::app) << ran.str() << line.str();
    }
    CHECK(opened["lightweight"].size() == (load == "exact" ? 0U : 64U));
  }
  REQUIRE(states["exact"]["occurrences"].size() == states["automatic"]["occurrences"].size());
  CHECK(states["automatic"]["occurrences"].size() == static_cast<std::size_t>(made.occurrences + 1));
  for (std::size_t k = 0; k < states["exact"]["occurrences"].size(); ++k) {
    INFO(k);
    CHECK(states["exact"]["occurrences"][k]["faceBase"] == states["automatic"]["occurrences"][k]["faceBase"]);
  }
}

TEST_CASE("1500 instances of 50 parts reach their first state lightweight and measure as exact when built", "[import][assembly][synthetic][load]") {
  synth::Spec spec;
  spec.parts = 50;
  spec.subassemblies = 5;
  spec.occurrences = 10;
  spec.copies = 3;
  spec.detail = 1;
  const synth::Made made = synth::assembly(spec);
  REQUIRE(made.leafOccurrences == 1500);
  std::string saved;
  {
    Session session("test");
    const Json imported = call(session, "doc.importStep", {{"doc", newPart(session, "model1")}, {"content", made.text}, {"name", "synthetic"}});
    REQUIRE(errorOf(imported).empty());
    saved = call(session, "doc.save", {{"doc", imported["doc"]}})["content"].get<std::string>();
  }
  const auto clock = [] { return std::chrono::steady_clock::now(); };
  const auto since = [&](auto start) { return std::chrono::duration<double, std::milli>(clock() - start).count(); };
  const std::filesystem::path logs = std::filesystem::is_directory("/work/.logs") ? std::filesystem::path("/work/.logs/load-states-bench.log") : std::filesystem::path();
  const std::filesystem::path stages = std::filesystem::temp_directory_path() / ("monge3d-load-1500-" + std::to_string(::getpid()) + ".log");
  std::map<std::string, Json> exactStats;
  std::size_t occurrences = 0;
  for (const std::string mode : {"exact", "lightweight", "structure"}) {
    Session session("test");
    std::filesystem::remove(stages);
    timing::setTarget(stages.string());
    Json params = {{"content", saved}, {"load", mode == "structure" ? "automatic" : mode}};
    if (mode == "structure") {
      params["scope"] = "structure";
    }
    const auto start = clock();
    const Json opened = call(session, "doc.load", params);
    REQUIRE(errorOf(opened).empty());
    const double loaded = since(start);
    const auto stateStart = clock();
    const Json state = call(session, "assembly.state", {{"doc", opened["doc"]}});
    REQUIRE(errorOf(state).empty());
    const double described = since(stateStart);
    timing::setTarget("");
    std::ostringstream ran;
    ran << std::ifstream(stages).rdbuf();
    std::filesystem::remove(stages);
    std::ostringstream line;
    line << "bench: 1500 instances of 50 parts opened " << mode << ": first state in " << (loaded + described) << " ms (doc.load " << loaded
         << " ms, assembly.state " << described << " ms), " << opened["lightweight"].size() << " parts lightweight\n";
    std::cout << line.str();
    if (!logs.empty()) {
      std::ofstream(logs, std::ios::app) << ran.str() << line.str();
    }
    if (mode == "structure") {
      CHECK(state["counts"]["unloaded"].get<int>() > 0);
      CHECK(ran.str().find(" feature.importedBody ") == std::string::npos);
      continue;
    }
    if (occurrences == 0) {
      occurrences = state["occurrences"].size();
    }
    CHECK(state["occurrences"].size() == occurrences);
    std::size_t lightweight = 0;
    for (const Json& part : state["parts"]) {
      if (part["bodies"].get<int>() == 0) {
        continue;
      }
      lightweight += part["loadState"] == "lightweight" ? 1 : 0;
      if (mode == "exact") {
        exactStats[part["part"].get<std::string>()] = call(session, "doc.state", {{"doc", part["doc"]}})["stats"];
      }
    }
    CHECK(lightweight == (mode == "exact" ? 0U : 50U));
    CHECK((ran.str().find(" feature.importedBody ") != std::string::npos) == (mode == "exact"));
    if (mode == "lightweight") {
      // Built on demand, a part measures as the exact opening did, and only it leaves the lightweight state.
      const auto part = std::ranges::find_if(state["parts"], [](const Json& each) { return each["bodies"].get<int>() > 0; });
      REQUIRE(part != state["parts"].end());
      const Json stats = call(session, "doc.state", {{"doc", (*part)["doc"]}})["stats"];
      const Json& exact = exactStats.at((*part)["part"].get<std::string>());
      CHECK(stats["volume"].get<double>() > 0.0);
      CHECK_THAT(stats["volume"].get<double>(), Catch::Matchers::WithinRel(exact["volume"].get<double>(), 1e-9));
      CHECK_THAT(stats["area"].get<double>(), Catch::Matchers::WithinRel(exact["area"].get<double>(), 1e-9));
      CHECK(stats["faces"] == exact["faces"]);
      CHECK(stats["edges"] == exact["edges"]);
      CHECK(call(session, "doc.loadState", {{"docs", Json::array()}, {"state", "exact"}})["lightweight"].size() == 49U);
    }
  }
}
