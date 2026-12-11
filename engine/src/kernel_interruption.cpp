// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel/interruption.hpp"

#include <atomic>

namespace kernel::interruption {

namespace {

// 0: no token. Tokens are never reused, so a request for a token answered already never matches again.
std::atomic<std::uint64_t> answering{0};
std::atomic<std::uint64_t> stopping{0};
std::atomic<int> armed{0};
// Written and read by the answering thread only; atomic so that a test thread reading it is no race either.
std::atomic<bool> threw{false};
std::atomic<std::uint64_t> delayedToken{0};
std::atomic<std::uint32_t> delayedChecks{0};

}  // namespace

void request(std::uint64_t token) {
  if (token != 0) {
    stopping.store(token);
  }
}

Answering::Answering(std::uint64_t token) {
  threw.store(false);
  answering.store(token);
}

Answering::~Answering() {
  answering.store(0);
  threw.store(false);
}

Armed::Armed() { armed.fetch_add(1); }

Armed::~Armed() { armed.fetch_sub(1); }

Suspended::Suspended() : armed_(armed.exchange(0)) {}

Suspended::~Suspended() { armed.store(armed_); }

bool requested() {
  const std::uint64_t now = answering.load();
  return now != 0 && armed.load() > 0 && stopping.load() == now;
}

void check() {
  const std::uint64_t now = answering.load();
  if (now == 0 || armed.load() == 0 || stopping.load() != now) {
    return;
  }
  if (delayedToken.load() == now) {
    if (const std::uint32_t left = delayedChecks.load(); left > 0) {
      delayedChecks.store(left - 1);
      return;
    }
  }
  threw.store(true);
  throw Interrupted{};
}

bool tripped() { return threw.load(); }

void delayFor(std::uint64_t token, std::uint32_t checks) {
  delayedChecks.store(checks);
  delayedToken.store(token);
}

}  // namespace kernel::interruption
