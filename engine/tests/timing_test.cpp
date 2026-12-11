// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>

#include <unistd.h>

#include <algorithm>
#include <array>
#include <cstddef>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <new>
#include <sstream>
#include <thread>

#include "stage_timing.hpp"

namespace {

void spend(int ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); }

struct Enabled {
  Enabled() { timing::setTarget("1"); }
  ~Enabled() { timing::setTarget(""); }
};

double own(const std::map<std::string, std::pair<double, int>>& stages, const std::string& name) { return stages.at(name).first; }

}  // namespace

TEST_CASE("Stages report their own time, without the stages inside them", "[timing]") {
  const Enabled on;
  const timing::Request request;
  {
    const timing::Stage outer("outer");
    spend(20);
    {
      const timing::Stage inner("inner");
      spend(40);
    }
    {
      const timing::Stage inner("inner");
      spend(40);
    }
  }
  const auto stages = timing::snapshot();
  CHECK(stages.at("outer").second == 1);
  CHECK(stages.at("inner").second == 2);
  CHECK(own(stages, "inner") >= 80.0);
  CHECK(own(stages, "outer") >= 20.0);
  CHECK(own(stages, "outer") < 60.0);
}

TEST_CASE("A quiet section counts nothing and is not added to its parent", "[timing]") {
  const Enabled on;
  const timing::Request request;
  {
    const timing::Stage outer("outer");
    spend(10);
    {
      const timing::Quiet quiet;
      const timing::Stage hidden("hidden");
      spend(40);
    }
  }
  const auto stages = timing::snapshot();
  CHECK(stages.count("hidden") == 0);
  CHECK(own(stages, "outer") >= 50.0);
}

TEST_CASE("Stages left open by a fault do not corrupt the enclosing ones", "[timing]") {
  const Enabled on;
  const timing::Request request;
  {
    const timing::Stage outer("outer");
    spend(20);
    {
      const timing::Stage sibling("sibling");
      spend(30);
    }
    // What a fault caught by `guarded` does: the destructors of these two never run.
    alignas(timing::Stage) std::array<std::byte, sizeof(timing::Stage)> lostOuter;
    alignas(timing::Stage) std::array<std::byte, sizeof(timing::Stage)> lostInner;
    new (lostOuter.data()) timing::Stage("lost.outer");
    new (lostInner.data()) timing::Stage("lost.inner");
    spend(10);
  }
  const auto stages = timing::snapshot();
  CHECK(stages.count("lost.outer") == 0);
  CHECK(own(stages, "sibling") >= 30.0);
  CHECK(own(stages, "outer") >= 30.0);
  CHECK(own(stages, "outer") < 70.0);
  CHECK(timing::openStages().empty());
}

TEST_CASE("A request starts from nothing and writes one line when stages ran", "[timing]") {
  const auto file = std::filesystem::temp_directory_path() / ("monge3d-timing-" + std::to_string(::getpid()) + ".log");
  std::filesystem::remove(file);
  timing::setTarget(file.string());
  {
    const timing::Request idle;
  }
  CHECK(!std::filesystem::exists(file));
  {
    timing::Request request;
    request.label("probe");
    const timing::Stage only("only");
    spend(5);
  }
  {
    const timing::Request next;
    CHECK(timing::snapshot().empty());
  }
  timing::setTarget("");
  std::ifstream in(file);
  std::stringstream text;
  text << in.rdbuf();
  std::filesystem::remove(file);
  const std::string line = text.str();
  CHECK(line.starts_with("[timing] probe total "));
  CHECK(line.find(" only ") != std::string::npos);
  CHECK(line.find("x1;") != std::string::npos);
  CHECK(line.find("unaccounted") != std::string::npos);
  CHECK(std::count(line.begin(), line.end(), '\n') == 1);
}

TEST_CASE("With timing off a stage records nothing", "[timing]") {
  timing::setTarget("");
  const timing::Request request;
  {
    const timing::Stage stage("off");
    spend(2);
  }
  CHECK(timing::snapshot().empty());
}
