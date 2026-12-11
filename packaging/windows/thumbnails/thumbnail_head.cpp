// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "thumbnail_head.hpp"

#include <algorithm>
#include <array>
#include <initializer_list>

namespace monge3d::thumbnail {
namespace {

bool isSpace(char c) { return c == ' ' || c == '\t' || c == '\n' || c == '\r'; }

void skipSpaces(std::string_view text, std::size_t& at) {
  while (at < text.size() && isSpace(text[at])) ++at;
}

enum class Scan { found, more, none };

// `more` when the text ends inside the word, so that a head read in pieces is judged only once it can be.
Scan take(std::string_view text, std::size_t& at, std::string_view word) {
  const std::string_view rest = text.substr(std::min(at, text.size()));
  if (rest.size() < word.size()) return word.substr(0, rest.size()) == rest ? Scan::more : Scan::none;
  if (rest.substr(0, word.size()) != word) return Scan::none;
  at += word.size();
  return Scan::found;
}

int valueOf(char c) {
  if (c >= 'A' && c <= 'Z') return c - 'A';
  if (c >= 'a' && c <= 'z') return c - 'a' + 26;
  if (c >= '0' && c <= '9') return c - '0' + 52;
  if (c == '+') return 62;
  if (c == '/') return 63;
  return -1;
}

Scan scan(std::string_view head, std::string_view* base64) {
  std::size_t at = 0;
  for (const std::string_view word : {std::string_view("{"), std::string_view("\"thumbnail\""), std::string_view(":"), std::string_view("\"")}) {
    if (word != "{") skipSpaces(head, at);
    if (const Scan step = take(head, at, word); step != Scan::found) return step;
  }
  const std::size_t begin = at;
  while (at < head.size() && (valueOf(head[at]) >= 0 || head[at] == '=')) ++at;
  if (at >= head.size()) return Scan::more;
  if (head[at] != '"') return Scan::none;
  *base64 = head.substr(begin, at - begin);
  return Scan::found;
}

}  // namespace

std::optional<std::string_view> findBase64(std::string_view head) {
  std::string_view base64;
  if (scan(head, &base64) != Scan::found) return std::nullopt;
  return base64;
}

bool mayHold(std::string_view head) {
  std::string_view base64;
  return scan(head, &base64) == Scan::more;
}

std::optional<std::vector<std::uint8_t>> decodeBase64(std::string_view text) {
  if (text.size() % 4 != 0) return std::nullopt;
  std::vector<std::uint8_t> out;
  out.reserve(text.size() / 4 * 3);
  for (std::size_t i = 0; i < text.size(); i += 4) {
    const bool last = i + 4 == text.size();
    std::array<int, 4> v{};
    int padding = 0;
    for (std::size_t k = 0; k < 4; ++k) {
      const char c = text[i + k];
      if (c == '=') {
        // Padding only ends the last quantum, and takes at most its two last characters.
        if (!last || k < 2) return std::nullopt;
        ++padding;
        v[k] = 0;
      } else {
        if (padding > 0) return std::nullopt;
        v[k] = valueOf(c);
        if (v[k] < 0) return std::nullopt;
      }
    }
    const std::uint32_t bits = (std::uint32_t(v[0]) << 18) | (std::uint32_t(v[1]) << 12) | (std::uint32_t(v[2]) << 6) | std::uint32_t(v[3]);
    out.push_back(std::uint8_t(bits >> 16));
    if (padding < 2) out.push_back(std::uint8_t(bits >> 8));
    if (padding < 1) out.push_back(std::uint8_t(bits));
  }
  return out;
}

std::optional<std::vector<std::uint8_t>> pngOfHead(std::string_view head) {
  const auto text = findBase64(head);
  if (!text || text->empty()) return std::nullopt;
  auto bytes = decodeBase64(*text);
  static constexpr std::array<std::uint8_t, 8> kSignature{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a};
  if (!bytes || bytes->size() < kSignature.size()) return std::nullopt;
  for (std::size_t i = 0; i < kSignature.size(); ++i)
    if ((*bytes)[i] != kSignature[i]) return std::nullopt;
  return bytes;
}

}  // namespace monge3d::thumbnail
