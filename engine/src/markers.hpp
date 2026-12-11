// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <array>
#include <optional>
#include <string_view>

// The markers that open a saved file and the texts it keeps. They are written with `monge3d-` and read
// with `forge3d-` as well, the working name: the browser autosave holds the open part as written before.
namespace markers {

inline constexpr std::array<std::string_view, 2> prefixes = {"monge3d-", "forge3d-"};

// What follows `name` in `text` when `text` starts with a prefix and then `name`.
inline std::optional<std::string_view> after(std::string_view text, std::string_view name) {
  for (const std::string_view prefix : prefixes) {
    if (text.starts_with(prefix) && text.substr(prefix.size()).starts_with(name)) {
      return text.substr(prefix.size() + name.size());
    }
  }
  return std::nullopt;
}

// Whether `text` is exactly a prefix and then `name`.
inline bool is(std::string_view text, std::string_view name) {
  const std::optional<std::string_view> rest = after(text, name);
  return rest.has_value() && rest->empty();
}

}  // namespace markers
