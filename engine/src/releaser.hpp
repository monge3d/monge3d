// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <condition_variable>
#include <deque>
#include <memory>
#include <mutex>
#include <thread>
#include <utility>

namespace protocol {

// Frees what a closed document held on a thread of its own: the shapes, meshes and results of a big
// part take seconds to free, and the request after the close does not wait for them. What is handed
// over must be owned by nothing else but shared pointers and the shapes' counted handles, which the
// geometry library counts atomically. The destructor frees what is left before it returns.
class Releaser {
 public:
  Releaser() : thread_([this] { run(); }) {}
  Releaser(const Releaser&) = delete;
  Releaser& operator=(const Releaser&) = delete;
  ~Releaser() {
    {
      const std::lock_guard lock(mutex_);
      stop_ = true;
    }
    wake_.notify_one();
    thread_.join();
  }

  template <typename T>
  void release(T&& held) {
    release(std::shared_ptr<void>(std::make_shared<std::decay_t<T>>(std::forward<T>(held))));
  }
  void release(std::shared_ptr<void> held) {
    {
      const std::lock_guard lock(mutex_);
      queue_.push_back(std::move(held));
    }
    wake_.notify_one();
  }

 private:
  void run() {
    std::unique_lock lock(mutex_);
    for (;;) {
      wake_.wait(lock, [this] { return stop_ || !queue_.empty(); });
      if (queue_.empty()) {
        return;
      }
      std::shared_ptr<void> held = std::move(queue_.front());
      queue_.pop_front();
      lock.unlock();
      held.reset();
      lock.lock();
    }
  }

  std::mutex mutex_;
  std::condition_variable wake_;
  std::deque<std::shared_ptr<void>> queue_;
  bool stop_ = false;
  std::thread thread_;
};

}  // namespace protocol
