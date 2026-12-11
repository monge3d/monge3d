// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// Per-stage wall-clock timings of one engine request, for measuring big imports. Off unless the
// environment variable MONGE3D_TIMINGS is set: "1" writes to stderr, anything else is a file the lines
// are appended to. A `Stage` adds its duration to the stage of that name (names are literals); the
// `Request` alive when the stages end prints one line, "[timing] <label> total <ms> | <stage> <ms> x<count>".
// Stages nest and report their own time only. Work spread over threads is timed by one stage around it
// on the waiting thread, with `Quiet` on each worker: summed thread times would exceed the wall clock.

#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <cstddef>
#include <map>
#include <mutex>
#include <string>
#include <vector>

namespace timing {

inline std::string& targetText() {
  static std::string value = [] {
    const char* set = std::getenv("MONGE3D_TIMINGS");
    return set != nullptr && std::string(set) != "0" ? std::string(set) : std::string();
  }();
  return value;
}

// Reserved for tests: replaces the target read from the environment ("" turns timing off).
inline void setTarget(std::string text) { targetText() = std::move(text); }

inline bool enabled() { return !targetText().empty(); }

struct Totals {
  std::mutex guard;
  std::map<std::string, std::pair<double, int>> stages;
};

inline Totals& totals() {
  static Totals instance;
  return instance;
}

// Reserved for tests: the accumulated stages of the request in progress, name to (own ms, count).
inline std::map<std::string, std::pair<double, int>> snapshot() {
  Totals& all = totals();
  const std::scoped_lock lock(all.guard);
  return all.stages;
}

inline double now() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(); }

inline long residentMegabytes() {
#if defined(__linux__)
  std::ifstream status("/proc/self/status");
  std::string line;
  while (std::getline(status, line)) {
    if (line.starts_with("VmRSS:")) {
      return std::stol(line.substr(6)) / 1024;
    }
  }
#endif
  return -1;
}

inline int& quietDepth() {
  thread_local int depth = 0;
  return depth;
}

inline bool counting() { return enabled() && quietDepth() == 0; }

class Quiet {
 public:
  Quiet() { ++quietDepth(); }
  Quiet(const Quiet&) = delete;
  Quiet& operator=(const Quiet&) = delete;
  ~Quiet() { --quietDepth(); }
};

inline std::vector<double>& openStages() {
  thread_local std::vector<double> inner;
  return inner;
}

// Each stage remembers its depth in `openStages` and cuts the stack back to it when it ends. A fault
// caught by `guarded` skips the destructors of the stages opened in the guarded block: the next stage
// that ends above them discards their entries, so the enclosing stages keep exact own times (the time
// of the abandoned stages is then counted in the stage that was open around them).
class Stage {
 public:
  explicit Stage(const char* name) : name_(name), active_(counting()), start_(active_ ? now() : 0.0) {
    if (active_) {
      auto& inner = openStages();
      depth_ = inner.size();
      inner.push_back(0.0);
    }
  }
  Stage(const Stage&) = delete;
  Stage& operator=(const Stage&) = delete;
  ~Stage() {
    if (!active_) {
      return;
    }
    const double whole = now() - start_;
    auto& inner = openStages();
    double children = 0.0;
    if (depth_ < inner.size()) {
      children = inner[depth_];
      inner.resize(depth_);
    }
    if (!inner.empty()) {
      inner.back() += whole;
    }
    Totals& all = totals();
    const std::scoped_lock lock(all.guard);
    auto& entry = all.stages[name_];
    entry.first += whole - children;
    entry.second += 1;
  }

 private:
  const char* name_;
  bool active_;
  double start_;
  std::size_t depth_ = 0;
};

class Request {
 public:
  Request() {
    if (enabled()) {
      // A fault caught by `guarded` jumps over destructors: what it left open must not outlive the request.
      openStages().clear();
      quietDepth() = 0;
      start_ = now();
      Totals& all = totals();
      const std::scoped_lock lock(all.guard);
      all.stages.clear();
    }
  }
  Request(const Request&) = delete;
  Request& operator=(const Request&) = delete;
  ~Request() noexcept {
    if (!enabled()) {
      return;
    }
    try {
      report();
    } catch (...) {  // NOLINT(bugprone-empty-catch): timing output must never end the engine
    }
  }
  void label(std::string text) { label_ = std::move(text); }

 private:
  void report() {
    Totals& all = totals();
    const std::scoped_lock lock(all.guard);
    if (all.stages.empty()) {
      return;
    }
    const auto whole = [](double ms) { return std::to_string(std::llround(ms)) + " ms"; };
    std::string line = "[timing] " + label_ + " total " + whole(now() - start_) + ", rss " + std::to_string(residentMegabytes()) + " MB |";
    double accounted = 0.0;
    for (const auto& [name, entry] : all.stages) {
      line += " " + name + " " + whole(entry.first) + " x" + std::to_string(entry.second) + ";";
      accounted += entry.first;
    }
    line += " unaccounted " + whole(now() - start_ - accounted) + ";\n";
    const std::string where = targetText();
    if (where == "1") {
      std::fputs(line.c_str(), stderr);
    } else {
      std::ofstream(where, std::ios::app) << line;
    }
    all.stages.clear();
  }

  double start_ = 0.0;
  std::string label_ = "request";
};

}  // namespace timing
