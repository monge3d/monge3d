// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <catch2/catch_test_macros.hpp>

#include <sys/types.h>
#include <unistd.h>

#include <algorithm>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <csignal>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <numbers>
#include <span>
#include <stdexcept>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "kernel/interruption.hpp"
#include "kernel/solid.hpp"
#include "protocol/session.hpp"
#include "protocol/wire.hpp"

using model::Json;
namespace interruption = kernel::interruption;

namespace {

// Tokens are never reused in a process: a stop asked for one must not reach a later test.
std::uint64_t freshToken() {
  static std::uint64_t next = 1U << 20U;
  return ++next;
}

struct Answer {
  std::uint16_t status = 0;
  std::uint16_t flags = 0;
  std::string text;
};

// `stop`: the request is asked to stop before it starts, `checks` checks passing first.
Answer ask(protocol::Session& session, const std::string& method, const Json& params, bool stop = false, std::uint32_t checks = 0) {
  protocol::Writer out;
  out.u32(1);
  out.u16(static_cast<std::uint16_t>(protocol::Opcode::Call));
  out.u16(0);
  out.string(Json{{"method", method}, {"params", params}}.dump());
  const std::uint64_t token = freshToken();
  std::vector<std::byte> bytes;
  {
    const interruption::Answering answering(token);
    if (stop) {
      interruption::delayFor(token, checks);
      interruption::request(token);
    }
    bytes = session.handle(out.take());
  }
  protocol::Reader in(bytes);
  in.u32();
  Answer answer;
  answer.status = in.u16();
  answer.flags = in.u16();
  answer.text = in.string();
  return answer;
}

Json call(protocol::Session& session, const std::string& method, const Json& params) {
  const Answer answer = ask(session, method, params);
  REQUIRE(answer.status == 0);
  return Json::parse(answer.text);
}

constexpr std::uint16_t interruptedFlag = static_cast<std::uint16_t>(protocol::ResponseFlag::Interrupted);

constexpr double boreVolume = std::numbers::pi * 2.0 * 2.0 * 30.0;

Json bore(double x, double y) { return {{"point", {x, y, 0.0}}, {"diameter", 4.0}, {"height", 30.0}, {"boolean", "subtract"}}; }

// A 10 x 20 x 30 block with three bores through it.
std::uint32_t boredBlock(protocol::Session& session) {
  const auto doc = call(session, "doc.create", Json::object())["doc"].get<std::uint32_t>();
  call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}}}});
  for (const auto& [x, y] : {std::pair{3.0, 4.0}, std::pair{3.0, 10.0}, std::pair{3.0, 16.0}}) {
    call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", bore(x, y)}});
  }
  return doc;
}

// What an interruption must leave as it was: the features with their parameters and errors, and the measures.
Json outline(protocol::Session& session, std::uint32_t doc) {
  const Json state = call(session, "doc.state", {{"doc", doc}});
  return {{"features", state.at("features")}, {"stats", state.at("stats")}};
}

}  // namespace

TEST_CASE("A Boolean operation stops when the request it serves is interrupted, and only then", "[interruption]") {
  const kernel::Solid block = kernel::Solid::box(10.0, 20.0, 30.0);
  const kernel::Solid tool = kernel::Solid::cylinder({5.0, 10.0, -1.0}, {0.0, 0.0, 1.0}, 2.0, 32.0, "bore");
  const std::uint64_t token = freshToken();
  {
    const interruption::Answering answering(token);
    interruption::request(token);
    {
      const interruption::Armed armed;
      CHECK(interruption::requested());
      CHECK_THROWS_AS(block.subtracted(tool), std::runtime_error);
      CHECK_THROWS_AS(interruption::check(), interruption::Interrupted);
      CHECK(interruption::tripped());
    }
    // Outside an armed scope the stop is not heard: work that cannot be taken back runs to its end.
    CHECK_FALSE(interruption::requested());
    CHECK_NOTHROW(interruption::check());
    CHECK(std::abs(block.subtracted(tool).volume() - (6000.0 - boreVolume)) < 1e-6);
  }
  CHECK_FALSE(interruption::tripped());
  const interruption::Armed armed;
  CHECK_FALSE(interruption::requested());
}

TEST_CASE("An update interrupted part way through its replay leaves the part as it was", "[interruption]") {
  protocol::Session session("test");
  const auto doc = boredBlock(session);
  const Json before = outline(session, doc);
  REQUIRE(before["features"].size() == 4);
  CHECK(std::abs(before["stats"]["volume"].get<double>() - (6000.0 - 3.0 * boreVolume)) < 1e-6);
  CHECK(before["stats"]["faces"] == 9);

  // Two checks pass: the block is rebuilt, then the first bore stops in its Boolean operation.
  const Answer stopped = ask(session, "feature.update", {{"doc", doc}, {"id", 1}, {"params", {{"dx", 12.0}, {"dy", 20.0}, {"dz", 30.0}}}}, true, 2);
  CHECK(stopped.status == 1);
  CHECK((stopped.flags & interruptedFlag) != 0);
  CHECK(stopped.text == "Interrupted: nothing was changed");
  CHECK(outline(session, doc) == before);

  // The undo history is the one from before: one undo takes the last bore away.
  call(session, "doc.undo", {{"doc", doc}});
  const Json undone = call(session, "doc.state", {{"doc", doc}});
  CHECK(undone["features"].size() == 3);
  CHECK(std::abs(undone["stats"]["volume"].get<double>() - (6000.0 - 2.0 * boreVolume)) < 1e-6);
  CHECK(undone["stats"]["faces"] == 8);
  CHECK(undone["stats"]["edges"] == 18);
}

TEST_CASE("A feature whose Boolean operation is interrupted is not added", "[interruption]") {
  protocol::Session session("test");
  const auto doc = boredBlock(session);
  const Json before = outline(session, doc);
  // One check passes, before the new bore, which then stops in its Boolean operation: those before it are not replayed.
  const Answer stopped = ask(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", bore(7.5, 10.0)}}, true, 1);
  CHECK((stopped.flags & interruptedFlag) != 0);
  CHECK(outline(session, doc) == before);
  // Asked again without a stop, the same feature is added.
  call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", bore(7.5, 10.0)}});
  const Json after = call(session, "doc.state", {{"doc", doc}});
  CHECK(after["features"].size() == 5);
  CHECK(std::abs(after["stats"]["volume"].get<double>() - (6000.0 - 4.0 * boreVolume)) < 1e-6);
  CHECK(after["stats"]["faces"] == 10);
}

TEST_CASE("A stop asked once the request is answered changes nothing", "[interruption]") {
  protocol::Session session("test");
  const auto doc = boredBlock(session);
  const std::uint64_t token = freshToken();
  {
    const interruption::Answering answering(token);
    protocol::Writer out;
    out.u32(1);
    out.u16(static_cast<std::uint16_t>(protocol::Opcode::Call));
    out.u16(0);
    out.string(Json{{"method", "feature.update"}, {"params", {{"doc", doc}, {"id", 1}, {"params", {{"dx", 12.0}, {"dy", 20.0}, {"dz", 30.0}}}}}}.dump());
    const auto bytes = session.handle(out.take());
    protocol::Reader in(bytes);
    in.u32();
    CHECK(in.u16() == 0);
    CHECK(in.u16() == 0);
  }
  interruption::request(token);
  const Json state = call(session, "doc.state", {{"doc", doc}});
  CHECK(std::abs(state["stats"]["volume"].get<double>() - (7200.0 - 3.0 * boreVolume)) < 1e-6);
  CHECK(state["stats"]["faces"] == 9);
  call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", bore(7.5, 10.0)}});
  CHECK(call(session, "doc.state", {{"doc", doc}})["features"].size() == 5);
}

TEST_CASE("An opening interrupted while it builds its part takes nothing into the session", "[interruption]") {
  protocol::Session session("test");
  const auto doc = boredBlock(session);
  const auto content = call(session, "doc.save", {{"doc", doc}})["content"];
  const Answer stopped = ask(session, "doc.load", {{"content", content}}, true, 1);
  CHECK((stopped.flags & interruptedFlag) != 0);
  CHECK(stopped.text == "Interrupted: nothing was changed");
  const auto opened = call(session, "doc.load", {{"content", content}})["doc"].get<std::uint32_t>();
  const Json state = call(session, "doc.state", {{"doc", opened}});
  CHECK(std::abs(state["stats"]["volume"].get<double>() - (6000.0 - 3.0 * boreVolume)) < 1e-6);
  CHECK(state["stats"]["faces"] == 9);
}

TEST_CASE("Meshing stopped while several meshers run kills and reaps every one and leaves no file", "[interruption]") {
  protocol::Session session("test");
  const auto doc = call(session, "doc.create", Json::object())["doc"].get<std::uint32_t>();
  for (const double x : {0.0, 20.0, 40.0}) {
    call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"origin", {x, 0.0, 0.0}}, {"dx", 10.0}, {"dy", 10.0}, {"dz", 10.0}}}});
  }
  const Json study = {{"name", "Three"}, {"mesh", {{"size", 5.0}, {"curvature", 50.0}, {"controls", Json::array()}}}};
  call(session, "study.save", {{"doc", doc}, {"study", study}});
  const auto temp = std::filesystem::temp_directory_path();
  const auto pids = temp / ("monge3d-mesher-pids-" + std::to_string(::getpid()));
  const auto mesher = temp / ("monge3d-slow-mesher-" + std::to_string(::getpid()));
  std::filesystem::remove(pids);
  std::ofstream(mesher) << "#!/bin/sh\necho $$ >> " << pids.string() << "\nexec sleep 30\n";
  std::filesystem::permissions(mesher, std::filesystem::perms::owner_all);
  const char* const given = std::getenv("MONGE3D_MESHER");
  const std::string former = given != nullptr ? given : "";
  ::setenv("MONGE3D_MESHER", mesher.c_str(), 1);
  const auto started = [&] {
    std::vector<pid_t> out;
    std::ifstream in(pids);
    for (pid_t pid = 0; in >> pid;) {
      out.push_back(pid);
    }
    return out;
  };
  const auto threads = call(session, "mesh.state", {{"doc", doc}, {"study", "Three"}})["threads"].get<std::size_t>();
  const std::size_t running = std::min<std::size_t>(3, std::max<std::size_t>(1, threads));

  const std::uint64_t token = freshToken();
  protocol::Writer out;
  out.u32(1);
  out.u16(static_cast<std::uint16_t>(protocol::Opcode::Call));
  out.u16(0);
  out.string(Json{{"method", "mesh.generate"}, {"params", {{"doc", doc}, {"study", "Three"}}}}.dump());
  std::thread stopper([&] {
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(20);
    while (started().size() < running && std::chrono::steady_clock::now() < deadline) {
      std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
    interruption::request(token);
  });
  const auto before = std::chrono::steady_clock::now();
  std::vector<std::byte> bytes;
  {
    const interruption::Answering answering(token);
    bytes = session.handle(out.take());
  }
  stopper.join();
  if (former.empty()) {
    ::unsetenv("MONGE3D_MESHER");
  } else {
    ::setenv("MONGE3D_MESHER", former.c_str(), 1);
  }
  protocol::Reader in(bytes);
  in.u32();
  in.u16();
  CHECK((in.u16() & interruptedFlag) != 0);
  CHECK(std::chrono::steady_clock::now() - before < std::chrono::seconds(25));
  const std::vector<pid_t> meshers = started();
  CHECK(meshers.size() == running);
  for (const pid_t pid : meshers) {
    // Reaped: not even a zombie answers.
    CHECK(::kill(pid, 0) == -1);
    CHECK(errno == ESRCH);
  }
  const std::string ours = "monge3d-mesh-" + std::to_string(::getpid()) + "-";
  for (const auto& entry : std::filesystem::directory_iterator(temp)) {
    CHECK_FALSE(entry.path().filename().string().starts_with(ours));
  }
  std::filesystem::remove(pids);
  std::filesystem::remove(mesher);

  const Json state = call(session, "mesh.state", {{"doc", doc}, {"study", "Three"}});
  CHECK(state["meshed"] == false);
  CHECK(state["current"] == false);
}
