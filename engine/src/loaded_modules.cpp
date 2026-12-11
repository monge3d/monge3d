// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "loaded_modules.hpp"

#include <algorithm>
#include <cstddef>
#include <filesystem>
#include <system_error>

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <psapi.h>
#elif defined(__linux__)
#include <link.h>
#endif

namespace platform {

namespace {

[[maybe_unused]] void addOnce(std::vector<std::string>& names, const std::filesystem::path& file) {
  const std::u8string utf8 = file.filename().u8string();
  std::string name(utf8.begin(), utf8.end());
  if (!name.empty() && std::find(names.begin(), names.end(), name) == names.end()) names.push_back(std::move(name));
}

}  // namespace

std::vector<std::string> loadedModules() {
  std::vector<std::string> names;
#if defined(_WIN32)
  HANDLE process = GetCurrentProcess();
  std::vector<HMODULE> modules(256);
  DWORD needed = 0;
  // The list can grow between two calls, as another thread loads a library: it is asked again then.
  for (int attempt = 0; attempt < 4; ++attempt) {
    if (!EnumProcessModules(process, modules.data(), static_cast<DWORD>(modules.size() * sizeof(HMODULE)), &needed)) return names;
    if (needed <= modules.size() * sizeof(HMODULE)) break;
    modules.resize(needed / sizeof(HMODULE) + 16);
  }
  modules.resize(std::min<std::size_t>(modules.size(), needed / sizeof(HMODULE)));
  std::wstring buffer(32768, L'\0');
  for (HMODULE module : modules) {
    const DWORD length = GetModuleFileNameW(module, buffer.data(), static_cast<DWORD>(buffer.size()));
    if (length > 0) addOnce(names, std::filesystem::path(std::wstring(buffer.data(), length)));
  }
#elif defined(__linux__)
  // The loader lists the program itself under an empty name.
  std::error_code error;
  const auto program = std::filesystem::read_symlink("/proc/self/exe", error);
  if (!error) addOnce(names, program);
  dl_iterate_phdr(
      [](dl_phdr_info* info, std::size_t, void* data) {
        if (info->dlpi_name != nullptr && info->dlpi_name[0] != '\0') addOnce(*static_cast<std::vector<std::string>*>(data), info->dlpi_name);
        return 0;
      },
      &names);
#endif
  return names;
}

}  // namespace platform
