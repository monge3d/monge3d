// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Closing a big part with its study meshed and solved: the close answers at once, what the part held is
// freed beside the requests that follow. Each run writes its times to .logs/close-timing/.
#include <catch2/catch_test_macros.hpp>

#include <chrono>
#include <filesystem>
#include <fstream>
#include <memory>
#include <sstream>
#include <string>
#include <utility>

#include "assembly_support.hpp"
#include "synth_step.hpp"

using namespace assembled;

namespace {

constexpr int bodies = 12;

double since(std::chrono::steady_clock::time_point start) { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count(); }

template <typename F>
double timed(F&& f) {
  const auto start = std::chrono::steady_clock::now();
  f();
  return since(start);
}

// Twelve 20 x 20 x 40 blocks side by side, each held at its foot and pushed at its top, meshed and solved.
std::uint32_t solvedBlocks(Session& session) {
  const auto doc = newPart(session, "Blocks");
  Json constraints = Json::array();
  Json loads = Json::array();
  for (int k = 1; k <= bodies; ++k) {
    REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {40.0 * (k - 1), 0.0, 0.0}}, {"dx", 20.0}, {"dy", 20.0}, {"dz", 40.0}}}})["id"] == k);
    const std::string box = "box:" + std::to_string(k);
    constraints.push_back({{"name", "Foot " + std::to_string(k)}, {"type", "fixed"}, {"faces", Json::array({box + ":zmin"})}});
    loads.push_back({{"name", "Push " + std::to_string(k)}, {"type", "force"}, {"faces", Json::array({box + ":zmax"})}, {"mode", "components"}, {"components", {100.0, 0.0, -50.0}}});
  }
  Json names = Json::array();
  const Json state = call(session, "doc.state", {{"doc", doc}});
  for (const Json& body : state["bodies"]) {
    names.push_back(body["name"]);
  }
  REQUIRE(names.size() == bodies);
  const Json steel = {{"name", "Bench steel"}, {"category", "Steel"}, {"density", 7850.0}, {"youngsModulus", 210.0e9}, {"poissonRatio", 0.3}, {"thermalExpansion", 12e-6}, {"color", {0.5, 0.5, 0.5}}};
  REQUIRE(errorOf(call(session, "material.save", {{"doc", doc}, {"material", steel}})).empty());
  REQUIRE(errorOf(call(session, "material.assign", {{"doc", doc}, {"bodies", names}, {"material", "Bench steel"}})).empty());
  const Json study = {{"name", "Static"}, {"mesh", {{"size", 4.0}}}, {"constraints", constraints}, {"loads", loads}};
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", study}})).empty());
  const Json result = call(session, "solve.run", {{"doc", doc}, {"study", "Static"}, {"threads", 2}});
  INFO(result.dump().substr(0, 1000));
  REQUIRE(errorOf(result).empty());
  return doc;
}

// A part of twelve drilled bodies read from a STEP file, its study meshed.
std::uint32_t meshedImport(Session& session) {
  const auto doc = newPart(session, "Imported");
  REQUIRE(errorOf(call(session, "doc.importStep", {{"doc", doc}, {"content", synth::colouredPart(bodies, 4, 0)}})).empty());
  REQUIRE(call(session, "doc.state", {{"doc", doc}})["bodies"].size() == bodies);
  REQUIRE(errorOf(call(session, "study.save", {{"doc", doc}, {"study", {{"name", "Mesh"}, {"mesh", {{"size", 4.0}}}}}})).empty());
  const Json meshed = call(session, "mesh.generate", {{"doc", doc}, {"study", "Mesh"}});
  INFO(meshed.dump().substr(0, 1000));
  REQUIRE(errorOf(meshed).empty());
  REQUIRE(meshed["failed"].empty());
  return doc;
}

}  // namespace

TEST_CASE("a part of twelve bodies with its study solved closes at once, freed beside the next requests", "[simulation][close]") {
  std::ostringstream report;
  for (const auto& [label, make] : {std::pair{"solved blocks", &solvedBlocks}, std::pair{"meshed import", &meshedImport}}) {
    double alone = 0.0;
    {
      auto held = std::make_unique<Session>("test");
      make(*held);
      // The session freed whole on this thread: what a close cost when it freed the part before answering.
      alone = timed([&held] { held.reset(); });
    }
    Session session("test");
    const auto doc = make(session);
    const double state = timed([&] { REQUIRE(errorOf(call(session, "doc.state", {{"doc", doc}})).empty()); });
    const double pooled = timed([&] { REQUIRE(errorOf(call(session, "doc.save", {{"doc", doc}, {"pooled", true}})).empty()); });
    const double kept = timed([&] { REQUIRE(errorOf(call(session, "session.save", {{"history", true}, {"kept", true}})).empty()); });
    const double close = timed([&] { REQUIRE(call(session, "doc.close", {{"doc", doc}})["closed"] == true); });
    const double next = timed([&] { blockPart(session, "Next", 10.0, 10.0, 10.0); });
    report << label << ": freed alone " << alone << " ms, doc.state " << state << " ms, doc.save pooled " << pooled << " ms, session.save " << kept << " ms, doc.close "
           << close << " ms, next part " << next << " ms\n";
    INFO(report.str());
    CHECK(close < 100.0);
    CHECK(close < alone / 4.0 + 20.0);
  }
  const auto dir = std::filesystem::path(__FILE__).parent_path().parent_path().parent_path() / ".logs" / "close-timing";
  std::filesystem::create_directories(dir);
  std::ofstream(dir / "close.txt") << report.str();
}
