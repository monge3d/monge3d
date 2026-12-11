// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <bit>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <vector>

// Binary encoding shared with the interface; the format is specified in
// protocol/README.md and the two implementations must change together.
namespace protocol {

static_assert(std::endian::native == std::endian::little, "the wire format is little-endian");

struct ProtocolError : std::runtime_error {
  using std::runtime_error::runtime_error;
};

class Writer {
 public:
  void u16(std::uint16_t value) { raw(&value, sizeof value); }
  void u32(std::uint32_t value) { raw(&value, sizeof value); }
  void f64(double value) { raw(&value, sizeof value); }

  void string(std::string_view value) {
    u32(static_cast<std::uint32_t>(value.size()));
    raw(value.data(), value.size());
    pad();
  }

  template <typename T>
  void array(std::span<const T> values) {
    static_assert(std::is_trivially_copyable_v<T>);
    u32(static_cast<std::uint32_t>(values.size()));
    raw(values.data(), values.size_bytes());
    pad();
  }

  std::vector<std::byte> take() { return std::move(bytes_); }

 private:
  void raw(const void* data, std::size_t size) {
    const auto* first = static_cast<const std::byte*>(data);
    bytes_.insert(bytes_.end(), first, first + size);
  }
  void pad() { bytes_.resize((bytes_.size() + 3) & ~std::size_t{3}); }

  std::vector<std::byte> bytes_;
};

class Reader {
 public:
  explicit Reader(std::span<const std::byte> bytes) : bytes_(bytes) {}

  std::uint16_t u16() { return scalar<std::uint16_t>(); }
  std::uint32_t u32() { return scalar<std::uint32_t>(); }
  // Whether every byte has been read: a request may end before the fields added to it later.
  bool atEnd() const { return offset_ >= bytes_.size(); }
  double f64() { return scalar<double>(); }

  std::string string() {
    const auto size = u32();
    const auto data = take(size);
    align();
    return {reinterpret_cast<const char*>(data.data()), data.size()};
  }

  template <typename T>
  std::vector<T> array() {
    static_assert(std::is_trivially_copyable_v<T>);
    const auto count = u32();
    if (count > bytes_.size() / sizeof(T)) {
      throw ProtocolError("truncated message");
    }
    const auto data = take(std::size_t{count} * sizeof(T));
    std::vector<T> values(count);
    if (count > 0) {
      std::memcpy(values.data(), data.data(), data.size());
    }
    align();
    return values;
  }

 private:
  template <typename T>
  T scalar() {
    T value;
    std::memcpy(&value, take(sizeof(T)).data(), sizeof(T));
    return value;
  }

  std::span<const std::byte> take(std::size_t size) {
    if (size > bytes_.size() - offset_) {
      throw ProtocolError("truncated message");
    }
    const auto data = bytes_.subspan(offset_, size);
    offset_ += size;
    return data;
  }

  void align() {
    offset_ = (offset_ + 3) & ~std::size_t{3};
    if (offset_ > bytes_.size()) {
      throw ProtocolError("truncated message");
    }
  }

  std::span<const std::byte> bytes_;
  std::size_t offset_ = 0;
};

}  // namespace protocol
