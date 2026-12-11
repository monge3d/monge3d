// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#pragma once

#include <string>
#include <vector>

namespace platform {

/** The file names, without folder, of the program and of the shared libraries loaded in this process, in load order, each once; empty where the system cannot say. */
std::vector<std::string> loadedModules();

}  // namespace platform
