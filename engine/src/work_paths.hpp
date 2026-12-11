// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

// Paths of the files of a work folder, relative and written with '/'. Lexical only: the engine never
// touches the file system, the page or the desktop shell reads and writes the files.
// Private to the engine.

#include <algorithm>
#include <cctype>
#include <filesystem>
#include <optional>
#include <string>
#include <vector>

namespace protocol::paths {

inline std::string normal(std::string path) {
  std::replace(path.begin(), path.end(), '\\', '/');
  const std::string made = std::filesystem::path(path).lexically_normal().generic_string();
  return made == "." ? std::string() : made;
}

// A path a file can have in a work folder: relative, not empty, not a folder.
inline bool valid(const std::string& path) {
  const std::string made = normal(path);
  const std::filesystem::path parsed(made);
  const bool drive = made.size() >= 2 && made[1] == ':' && std::isalpha(static_cast<unsigned char>(made[0])) != 0;
  return !made.empty() && !drive && !parsed.has_root_name() && !parsed.has_root_directory() && made.back() != '/' && parsed.filename() != "..";
}

inline std::string folderOf(const std::string& path) { return std::filesystem::path(normal(path)).parent_path().generic_string(); }

inline std::string joined(const std::string& folder, const std::string& file) {
  return normal(folder.empty() ? file : (std::filesystem::path(folder) / file).generic_string());
}

// `to` as seen from the folder `from`: "../bolts/m6.mprt". None when `from` climbs above the work folder
// and `to` is not beyond the same climb: the name of the work folder is not known.
inline std::optional<std::string> relative(const std::string& from, const std::string& to) {
  const auto split = [](const std::string& path) {
    std::vector<std::string> parts;
    for (const auto& part : std::filesystem::path(normal(path))) {
      if (!part.empty()) {
        parts.push_back(part.generic_string());
      }
    }
    return parts;
  };
  const std::vector<std::string> base = split(from);
  const std::vector<std::string> target = split(to);
  std::size_t common = 0;
  while (common < base.size() && common < target.size() && base[common] == target[common]) {
    ++common;
  }
  std::string made;
  for (std::size_t k = common; k < base.size(); ++k) {
    if (base[k] == "..") {
      return std::nullopt;
    }
    made += "../";
  }
  for (std::size_t k = common; k < target.size(); ++k) {
    made += (k > common ? "/" : "") + target[k];
  }
  return made;
}

}  // namespace protocol::paths
