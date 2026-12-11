// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <array>
#include <atomic>
#include <chrono>
#include <csignal>
#include <cstdint>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#ifndef _WIN32
#include <sys/resource.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_string.hpp>

#include <Standard_ConstructionError.hxx>

#include "kernel/solid.hpp"
#include "kernel_internal.hpp"
#include "protocol/session.hpp"
#include "protocol/wire.hpp"

namespace {

[[gnu::noinline]] int readAt(std::uintptr_t address) {
  const volatile int* where = reinterpret_cast<const volatile int*>(address);  // NOLINT(performance-no-int-to-ptr): the fault is the point
  return *where;
}

// A frame above the one that faults: the leak sanitizer, unwinding by frame
// pointers from the signal handler, does not see the faulting frame itself.
[[gnu::noinline]] int faultOnPurpose(std::uintptr_t address) {
  const int value = readAt(address);
  return value;
}

// Calls a method and returns its result, or {"error": message} if refused,
// with "tainted" when the response header carries that flag.
model::Json call(protocol::Session& session, const std::string& method, model::Json params) {
  protocol::Writer out;
  out.u32(1);
  out.u16(static_cast<std::uint16_t>(protocol::Opcode::Call));
  out.u16(0);
  out.string(model::Json{{"method", method}, {"params", std::move(params)}}.dump());
  const auto bytes = session.handle(out.take());
  protocol::Reader in(bytes);
  in.u32();
  const auto status = in.u16();
  const auto flags = in.u16();
  const auto text = in.string();
  model::Json result = status == 0 ? model::Json::parse(text) : model::Json{{"error", text}};
  if ((flags & static_cast<std::uint16_t>(protocol::ResponseFlag::Tainted)) != 0) {
    result["tainted"] = true;
  }
  return result;
}

struct Injected {
  explicit Injected(void (*hook)(const char*)) { kernel::detail::faultInjection = hook; }
  Injected(const Injected&) = delete;
  Injected& operator=(const Injected&) = delete;
  ~Injected() { kernel::detail::faultInjection = nullptr; }
};

std::thread::id mainThread;
std::atomic<bool> workerFaulted{false};
std::atomic<int> meshesStarted{0};
std::uint64_t faultsBefore = 0;

// Faults in the first mesh a worker thread makes; the main thread holds its
// first mesh until that fault is refused, so that it meshes one solid and
// stops: what remains of the window, the exception reaching the worker's
// catch, is far shorter than meshing a cylinder.
void faultOffMainThread(const char* what) {
  if (std::string_view(what) != "tessellate") {
    return;
  }
  ++meshesStarted;
  if (std::this_thread::get_id() != mainThread) {
    workerFaulted = true;
    (void)faultOnPurpose(8);
  }
  const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(10);
  while (kernel::geometryFaults() == faultsBefore && std::chrono::steady_clock::now() < until) {
    std::this_thread::yield();
  }
}

}  // namespace

TEST_CASE("a fault in a meshing thread refuses the request, stops the other threads, and the next request works", "[fault]") {
  kernel::catchGeometryFaults();
  std::vector<kernel::Solid> solids;
  solids.reserve(12);
  for (int k = 0; k < 12; ++k) {
    solids.push_back(kernel::Solid::cylinder({10.0 * k, 0.0, 0.0}, {0.0, 0.0, 1.0}, 3.0 + k, 5.0, "pin"));
  }
  std::vector<const kernel::Solid*> pointers;
  pointers.reserve(solids.size());
  for (const auto& solid : solids) {
    pointers.push_back(&solid);
  }
  mainThread = std::this_thread::get_id();
  faultsBefore = kernel::geometryFaults();
  std::string message;
  {
    const Injected injected(faultOffMainThread);
    try {
      (void)kernel::tessellateAll(pointers, {.linear = 0.1}, 2);
    } catch (const kernel::GeometryFault& error) {
      message = error.what();
    }
  }
  CHECK(workerFaulted);
  CHECK_THAT(message, Catch::Matchers::StartsWith("the geometry kernel failed on this operation (tessellate: "));
  // The worker's mesh and the main thread's first one; no group is started after the fault.
  CHECK(meshesStarted == 2);
  const auto meshes = kernel::tessellateAll(pointers, {.linear = 0.1}, 2);
  REQUIRE(meshes.size() == 12);
  CHECK(meshes[11].faceRanges.size() == 9);
  CHECK(!meshes[11].indices.empty());
}

TEST_CASE("a fault inside a guarded call is refused and the next call works", "[fault]") {
  kernel::catchGeometryFaults();
  for (int attempt = 0; attempt < 2; ++attempt) {
    std::string message;
    try {
      (void)kernel::detail::guarded("faultOnPurpose", [] { return faultOnPurpose(8); });
    } catch (const kernel::GeometryFault& error) {
      message = error.what();
    }
    CHECK_THAT(message, Catch::Matchers::StartsWith("the geometry kernel failed on this operation (faultOnPurpose: "));
  }
  CHECK(kernel::detail::guarded("nested", [] {
    try {
      return kernel::detail::guarded("inner", [] { return faultOnPurpose(8); });
    } catch (const kernel::GeometryFault&) {
      return -1;
    }
  }) == -1);
  CHECK(kernel::Solid::box(1.0, 2.0, 3.0, 1).stats().faces == 6);
}

TEST_CASE("a fault refused on another thread is counted there, not on this one", "[fault]") {
  kernel::catchGeometryFaults();
  const std::uint64_t here = kernel::detail::threadFaults;
  const std::uint64_t all = kernel::geometryFaults();
  std::uint64_t there = 0;
  bool refused = false;
  std::thread other([&there, &refused] {
    try {
      (void)kernel::detail::guarded("faultOnPurpose", [] { return faultOnPurpose(8); });
    } catch (const kernel::GeometryFault&) {
      refused = true;
    }
    there = kernel::detail::threadFaults;
  });
  other.join();
  CHECK(refused);
  CHECK(there == 1);
  CHECK(kernel::detail::threadFaults == here);
  CHECK(kernel::geometryFaults() == all + 1);
}

TEST_CASE("a fault while a feature is added refuses it and leaves the document as it was", "[fault]") {
  protocol::Session session("test");
  const auto doc = call(session, "doc.create", model::Json::object())["doc"];
  call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}}}});
  const model::Json offset = {{"doc", doc}, {"type", "offsetFace"}, {"params", {{"faces", {"box:1:zmax"}}, {"distance", 5.0}}}};
  const model::Json before = call(session, "doc.state", {{"doc", doc}});
  CHECK_FALSE(before.contains("tainted"));
  {
    const Injected injected([](const char* what) {
      if (std::string_view(what) == "offsetFace") {
        faultOnPurpose(8);
      }
    });
    const model::Json refused = call(session, "feature.add", offset);
    REQUIRE(refused.contains("error"));
    CHECK(refused.contains("tainted"));
    CHECK(kernel::geometryFaults() > 0);
    CHECK_THAT(refused["error"].get<std::string>(), Catch::Matchers::ContainsSubstring("the geometry kernel failed on this operation (offsetFace: "));
  }
  model::Json after = call(session, "doc.state", {{"doc", doc}});
  CHECK(after["tainted"] == true);
  after.erase("tainted");
  CHECK(after == before);
  CHECK(call(session, "feature.add", offset)["id"] == 2);
  // A session made after the fault starts clean, as a restarted engine would.
  protocol::Session fresh("test");
  CHECK_FALSE(call(fresh, "doc.create", model::Json::object()).contains("tainted"));
  CHECK(call(session, "doc.state", {{"doc", doc}})["features"].size() == 2);
  call(session, "doc.undo", {{"doc", doc}});
  const model::Json undone = call(session, "doc.state", {{"doc", doc}});
  CHECK(undone["features"] == before["features"]);
  CHECK(undone["bodies"] == before["bodies"]);
  call(session, "doc.undo", {{"doc", doc}});
  CHECK(call(session, "doc.state", {{"doc", doc}})["features"].empty());
}

TEST_CASE("a fault caught while features are replayed taints the engine, a restored session included", "[fault]") {
  protocol::Session session("test");
  const auto doc = call(session, "doc.create", model::Json::object())["doc"];
  call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}}}});
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "offsetFace"}, {"params", {{"faces", {"box:1:zmax"}}, {"distance", 5.0}}}})["id"] == 2);
  const model::Json saved = call(session, "session.save", {{"history", true}});
  REQUIRE_FALSE(saved.contains("tainted"));
  const Injected injected([](const char* what) {
    if (std::string_view(what) == "offsetFace") {
      faultOnPurpose(8);
    }
  });
  CHECK(call(session, "feature.update", {{"doc", doc}, {"id", 1}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 40.0}}}}).contains("tainted"));
  protocol::Session restarted("test");
  CHECK(call(restarted, "session.restore", saved).contains("tainted"));
}

#ifndef _WIN32
namespace {

struct Handling {
  std::uintptr_t handler = 0;
  bool withInfo = false;
  bool operator==(const Handling&) const = default;
};

Handling handlingOf(int signal) {
  struct sigaction now {};
  ::sigaction(signal, nullptr, &now);
  const bool withInfo = (now.sa_flags & SA_SIGINFO) != 0;
  return {withInfo ? reinterpret_cast<std::uintptr_t>(now.sa_sigaction) : reinterpret_cast<std::uintptr_t>(now.sa_handler), withInfo};
}

// Forks, prepares the child, installs the fault handlers there and faults
// outside every guard; returns how the child ended.
int faultUnguardedInChild(void (*prepare)()) {
  const pid_t child = ::fork();
  REQUIRE(child >= 0);
  if (child == 0) {
    const struct rlimit noCore {};
    ::setrlimit(RLIMIT_CORE, &noCore);
    ::alarm(30);
    prepare();
    kernel::catchGeometryFaults();
    faultOnPurpose(8);
    ::_exit(0);
  }
  int status = 0;
  REQUIRE(::waitpid(child, &status, 0) == child);
  return status;
}

}  // namespace

TEST_CASE("only the fault signals change hands, and again to the same handler", "[fault]") {
  constexpr std::array untouched = {SIGPIPE, SIGCHLD, SIGINT, SIGHUP, SIGQUIT, SIGSYS, SIGTERM, SIGABRT, SIGALRM, SIGUSR1};
  constexpr std::array taken = {SIGSEGV, SIGBUS, SIGILL, SIGFPE};
  std::array<Handling, untouched.size()> before{};
  for (std::size_t k = 0; k < untouched.size(); ++k) {
    before[k] = handlingOf(untouched[k]);
  }
  kernel::catchGeometryFaults();
  for (std::size_t k = 0; k < untouched.size(); ++k) {
    CAPTURE(untouched[k]);
    CHECK(handlingOf(untouched[k]) == before[k]);
  }
  const Handling wrapper = handlingOf(SIGSEGV);
  CHECK(wrapper.withInfo);
  for (const int signal : taken) {
    CAPTURE(signal);
    CHECK(handlingOf(signal) == wrapper);
  }
  kernel::catchGeometryFaults();
  for (const int signal : taken) {
    CAPTURE(signal);
    CHECK(handlingOf(signal) == wrapper);
  }
  CHECK_THROWS_AS(kernel::detail::guarded("faultOnPurpose", [] { return faultOnPurpose(8); }), kernel::GeometryFault);
}

TEST_CASE("a fault outside every guard ends the process by the handler that was there before", "[fault]") {
  SECTION("the default action: killed by the signal") {
    const int status = faultUnguardedInChild([] {
      struct sigaction fallback {};
      fallback.sa_handler = SIG_DFL;
      ::sigaction(SIGSEGV, &fallback, nullptr);
    });
    REQUIRE(WIFSIGNALED(status));
    CHECK(WTERMSIG(status) == SIGSEGV);
  }
  SECTION("a handler of its own: it runs") {
    const int status = faultUnguardedInChild([] {
      struct sigaction own {};
      own.sa_flags = SA_SIGINFO;
      own.sa_sigaction = [](int, siginfo_t*, void*) { ::_exit(42); };
      ::sigaction(SIGSEGV, &own, nullptr);
    });
    REQUIRE(WIFEXITED(status));
    CHECK(WEXITSTATUS(status) == 42);
  }
}
#endif

TEST_CASE("a failure of the library that says nothing is refused with its kind") {
  CHECK(kernel::detail::failureText(Standard_ConstructionError("cannot build")) == "cannot build");
  CHECK(kernel::detail::failureText(Standard_ConstructionError()) == "the geometry library failed (Standard_ConstructionError)");
  CHECK(kernel::detail::failureText(Standard_ConstructionError("  ")) == "the geometry library failed (Standard_ConstructionError)");
  std::string refused;
  try {
    kernel::detail::guarded("moveFace", []() -> int { throw Standard_ConstructionError(); });
  } catch (const std::runtime_error& error) {
    refused = error.what();
  }
  CHECK(refused == "moveFace: the geometry library failed (Standard_ConstructionError)");
}
