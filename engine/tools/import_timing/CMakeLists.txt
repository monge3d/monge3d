# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Times the import of STEP files stage by stage, and the meshes of their parts: a measuring tool,
# never shipped. `scripts/bench mesh-spike --import <files>` builds and runs it in Release.
add_executable(import_timing main.cpp step_transfer.cpp)
# The sampling of `--step-transfer` names the functions of the tool and of a static kernel by `dladdr`.
set_target_properties(import_timing PROPERTIES ENABLE_EXPORTS ON)
set_target_properties(import_timing PROPERTIES OUTPUT_NAME "import-timing")
target_include_directories(import_timing PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../../src")
target_link_libraries(import_timing PRIVATE kernel OCCT::OCCT)
target_compile_options(import_timing PRIVATE -Wall -Wextra -Wpedantic)
