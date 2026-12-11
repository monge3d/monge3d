// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <exception>
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#else
#include <unistd.h>
#endif

#include "kernel/interruption.hpp"
#include "kernel/solid.hpp"
#include "protocol/session.hpp"

namespace {

// The same limit as `maxRequestBytes` of the HTTP bridge: a STEP file of tens of megabytes is one frame.
constexpr std::uint32_t maxFrameBytes = 256U * 1024U * 1024U;
// A request sent in pieces (`Opcode::Piece`): a guard against a stream that never ends its request, far above
// any saved file a page can hold as one string.
constexpr std::size_t maxRequestBytes = std::size_t{2} * 1024U * 1024U * 1024U;

bool readExact(std::FILE* in, void* data, std::size_t size) { return std::fread(data, 1, size, in) == size; }

// The requests read from standard input, waiting for the thread that answers them. Read as they come, so
// that a Cancel reaches the request being answered: see "Interrupting a request" in protocol/README.md.
class Inbox {
 public:
  struct Request {
    std::vector<std::byte> frame;
    // Unique in the process, unlike the wire id, which names the request to a Cancel.
    std::uint64_t token = 0;
    bool cancelled = false;
  };

  // Reads frames until the end of input; `status` is then 1 when the input was not a stream of frames.
  void read(std::FILE* in) {
    int status = 0;
    try {
      std::uint32_t size = 0;
      while (readExact(in, &size, sizeof size)) {
        if (size > maxFrameBytes) {
          std::cerr << "error: frame of " << size << " bytes exceeds the limit\n";
          status = 1;
          break;
        }
        std::vector<std::byte> frame(size);
        if (!readExact(in, frame.data(), frame.size())) {
          status = 1;
          break;
        }
        if (!add(std::move(frame))) {
          std::cerr << "error: a request sent in pieces exceeds the limit\n";
          status = 1;
          break;
        }
      }
    } catch (const std::exception& error) {
      std::cerr << "error: " << error.what() << '\n';
      status = 1;
    }
    const std::lock_guard lock(mutex_);
    closed_ = true;
    status_ = status;
    ready_.notify_all();
  }

  // The next request, marked as the one being answered; empty once input has ended and every request is answered.
  std::optional<Request> next() {
    std::unique_lock lock(mutex_);
    ready_.wait(lock, [this] { return !queue_.empty() || closed_; });
    if (queue_.empty()) {
      return std::nullopt;
    }
    Request request = std::move(queue_.front());
    queue_.pop_front();
    answering_.emplace(idOf(request.frame), request.token);
    return request;
  }

  void answered() {
    const std::lock_guard lock(mutex_);
    answering_.reset();
  }

  int status() {
    const std::lock_guard lock(mutex_);
    return status_;
  }

 private:
  static constexpr std::size_t headerBytes = 8;

  static std::uint32_t idOf(const std::vector<std::byte>& frame) {
    std::uint32_t id = 0;
    if (frame.size() >= sizeof id) {
      std::memcpy(&id, frame.data(), sizeof id);
    }
    return id;
  }

  static bool is(const std::vector<std::byte>& frame, protocol::Opcode operation) {
    std::uint16_t opcode = 0;
    if (frame.size() < headerBytes) {
      return false;
    }
    std::memcpy(&opcode, frame.data() + sizeof(std::uint32_t), sizeof opcode);
    return opcode == static_cast<std::uint16_t>(operation);
  }

  // False when the pieces of a request pass `maxRequestBytes`.
  bool add(std::vector<std::byte> frame) {
    const std::lock_guard lock(mutex_);
    if (is(frame, protocol::Opcode::Piece) && frame.size() >= headerBytes + sizeof(std::uint32_t)) {
      std::uint32_t whole = 0;
      std::memcpy(&whole, frame.data() + headerBytes, sizeof whole);
      std::vector<std::byte>& held = pieces_[whole];
      const auto bytes = std::span(frame).subspan(headerBytes + sizeof whole);
      if (held.size() + bytes.size() > maxRequestBytes) {
        return false;
      }
      held.insert(held.end(), bytes.begin(), bytes.end());
      // Answered empty, in its turn, so that every frame has its response.
      frame = std::vector<std::byte>(frame.begin(), frame.begin() + headerBytes);
    } else if (!is(frame, protocol::Opcode::Cancel)) {
      if (const auto held = pieces_.find(idOf(frame)); held != pieces_.end()) {
        if (held->second.size() + frame.size() > maxRequestBytes) {
          return false;
        }
        const auto split = frame.begin() + static_cast<std::ptrdiff_t>(std::min(frame.size(), headerBytes));
        std::vector<std::byte> joined;
        joined.reserve(held->second.size() + frame.size());
        joined.insert(joined.end(), frame.begin(), split);
        joined.insert(joined.end(), held->second.begin(), held->second.end());
        joined.insert(joined.end(), split, frame.end());
        pieces_.erase(held);
        frame = std::move(joined);
      }
    } else {
      cancel(idOf(frame));
      return true;
    }
    queue_.push_back({std::move(frame), ++tokens_, false});
    ready_.notify_all();
    return true;
  }

  void cancel(std::uint32_t id) {
    // A request already answered, or never sent, is not found: the Cancel is dropped.
    if (answering_ && answering_->first == id) {
      kernel::interruption::request(answering_->second);
    }
    for (Request& waiting : queue_) {
      waiting.cancelled = waiting.cancelled || idOf(waiting.frame) == id;
    }
  }

  std::mutex mutex_;
  std::condition_variable ready_;
  std::deque<Request> queue_;
  // The bytes sent in pieces, by the id of the request they begin.
  std::map<std::uint32_t, std::vector<std::byte>> pieces_;
  // The wire id and the token of the request being answered.
  std::optional<std::pair<std::uint32_t, std::uint64_t>> answering_;
  std::uint64_t tokens_ = 0;
  bool closed_ = false;
  int status_ = 0;
};

// Frames are a little-endian u32 byte count followed by that many bytes, in both
// directions, one response per request and in the same order; progress frames of a
// request come before its response.
int serve() {
  // The geometry library prints diagnostics on standard output, which would
  // corrupt the frame stream: the protocol keeps a private copy of the original
  // descriptor and descriptor 1 is pointed at standard error.
#ifdef _WIN32
  // The C runtime of Windows opens the standard streams in text mode, which
  // turns every 0x0A byte of a frame into 0x0D 0x0A and stops reading at 0x1A.
  if (::_setmode(::_fileno(stdin), _O_BINARY) < 0) {
    return 1;
  }
  const int frames = ::_dup(::_fileno(stdout));
  std::FILE* out = frames < 0 ? nullptr : ::_fdopen(frames, "wb");
  if (out == nullptr || ::_setmode(frames, _O_BINARY) < 0 || ::_dup2(::_fileno(stderr), ::_fileno(stdout)) < 0) {
    return 1;
  }
#else
  std::FILE* out = ::fdopen(::dup(STDOUT_FILENO), "wb");
  if (out == nullptr || ::dup2(STDERR_FILENO, STDOUT_FILENO) < 0) {
    return 1;
  }
#endif

  protocol::Session session(ENGINE_VERSION);
  const auto send = [out](const std::vector<std::byte>& frame) {
    const auto frameSize = static_cast<std::uint32_t>(frame.size());
    std::fwrite(&frameSize, 1, sizeof frameSize, out);
    std::fwrite(frame.data(), 1, frame.size(), out);
    std::fflush(out);
  };
  session.onProgress(send);
  // Shared with the reader, which a failure below leaves running while the process ends.
  const auto inbox = std::make_shared<Inbox>();
  std::thread reader([inbox] { inbox->read(stdin); });
  // Requests read before a malformed frame are still answered, in order, as they were before input was read ahead.
  try {
    while (std::optional<Inbox::Request> request = inbox->next()) {
      {
        const kernel::interruption::Answering answering(request->token);
        if (request->cancelled) {
          kernel::interruption::request(request->token);
        }
        send(session.handle(request->frame));
      }
      inbox->answered();
    }
  } catch (...) {
    // The reader may be blocked on input for ever: the process ends without waiting for it.
    reader.detach();
    throw;
  }
  reader.join();
  return inbox->status();
}

// Steps of edits given up past their clock may still run and read statics of the library, which an
// ordinary exit destroys under them.
int ended(int status) {
  if (kernel::stepsStillRunning() > 0) {
    std::cout.flush();
    std::cerr.flush();
    std::fflush(nullptr);
    std::_Exit(status);
  }
  return status;
}

}  // namespace

int main(int argc, char** argv) {
  const std::string_view command = argc > 1 ? argv[1] : "";
  try {
    if (command == "--version") {
      std::cout << ENGINE_VERSION << " (" << kernel::geometryLibraryVersion() << ")\n";
      return 0;
    }
    if (command == "--serve") {
      return ended(serve());
    }
  } catch (const std::exception& error) {
    std::cerr << "error: " << error.what() << '\n';
    return ended(1);
  }
  std::cerr << "usage: " << argv[0] << " --version | --serve\n";
  return 2;
}
