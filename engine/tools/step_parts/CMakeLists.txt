# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Test parts of the STEP campaign, built and exported by the engine: a generating tool, never
# shipped. `scripts/bench mesh-spike --parts [dir]` builds and runs it in Release.
add_library(step_parts_lib STATIC step_parts.cpp)
target_include_directories(step_parts_lib PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")
target_link_libraries(step_parts_lib PUBLIC kernel)
target_compile_options(step_parts_lib PRIVATE -Wall -Wextra -Wpedantic)

add_executable(step_parts main.cpp)
set_target_properties(step_parts PROPERTIES OUTPUT_NAME "step-parts")
target_link_libraries(step_parts PRIVATE step_parts_lib nlohmann_json::nlohmann_json)
target_compile_options(step_parts PRIVATE -Wall -Wextra -Wpedantic)
