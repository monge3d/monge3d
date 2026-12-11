// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The picture a part file carries as its first member (decision 231), read from the head of the
// file. Portable C++, without Windows: the thumbnail handler calls it and a Linux test runs it.
#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string_view>
#include <vector>

namespace monge3d::thumbnail {

/** The bytes a handler reads at most: the member is first, the rest of the file may be hundreds of megabytes. */
inline constexpr std::size_t kHeadBytes = 4u << 20;

/** The base64 text of `^{\s*"thumbnail"\s*:\s*"([A-Za-z0-9+/=]*)"`, or nothing when the head does not match or ends before the closing quote. */
std::optional<std::string_view> findBase64(std::string_view head);

/** Whether more of the file could still complete the member: false once the head holds it whole or rules it out. */
bool mayHold(std::string_view head);

/** Standard base64 with padding, nothing else accepted; nothing when it is malformed. */
std::optional<std::vector<std::uint8_t>> decodeBase64(std::string_view text);

/** The PNG of the head: found, decoded and starting with the PNG signature. */
std::optional<std::vector<std::uint8_t>> pngOfHead(std::string_view head);

}  // namespace monge3d::thumbnail
