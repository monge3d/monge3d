// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <cstdint>
#include <exception>

// The user stopping the request being answered: see "Interrupting a request" in protocol/README.md.
// A request is named by a token unique in the process, never by its wire id, which another client may reuse.
// Interruption only happens inside an `Armed` scope, and an armed scope is only opened where what was
// done so far is thrown away whole when `Interrupted` leaves it.
namespace kernel::interruption {

struct Interrupted : std::exception {
  [[nodiscard]] const char* what() const noexcept override { return "interrupted"; }
};

// Asks the request `token` to stop, from any thread. A token that is not being answered, or no longer, is ignored.
void request(std::uint64_t token);

// While it lives, the thread that answers requests answers `token`. Not nested.
class Answering {
 public:
  explicit Answering(std::uint64_t token);
  ~Answering();
  Answering(const Answering&) = delete;
  Answering& operator=(const Answering&) = delete;
  Answering(Answering&&) = delete;
  Answering& operator=(Answering&&) = delete;
};

// Opened by the answering thread around work whose partial result is discarded when `Interrupted` leaves it.
class Armed {
 public:
  Armed();
  ~Armed();
  Armed(const Armed&) = delete;
  Armed& operator=(const Armed&) = delete;
  Armed(Armed&&) = delete;
  Armed& operator=(Armed&&) = delete;
};

// Within an armed scope, work that must run to its end: putting back the state from before.
class Suspended {
 public:
  Suspended();
  ~Suspended();
  Suspended(const Suspended&) = delete;
  Suspended& operator=(const Suspended&) = delete;
  Suspended(Suspended&&) = delete;
  Suspended& operator=(Suspended&&) = delete;

 private:
  int armed_ = 0;
};

// Whether the work under way is to stop: armed, and its request asked to stop. Any thread, for the
// progress indicators the geometry library polls from its own.
[[nodiscard]] bool requested();

// Throws `Interrupted` when `requested`. Answering thread only.
void check();

// Whether `check` threw since the current `Answering` began: a request that caught it on the way still left
// its work undone and is answered as interrupted.
[[nodiscard]] bool tripped();

// For tests: once `token` is asked to stop, `check` lets this many calls pass first, to stop a replay part way.
// `requested` does not wait: a geometry algorithm under way stops at once.
void delayFor(std::uint64_t token, std::uint32_t checks);

}  // namespace kernel::interruption
