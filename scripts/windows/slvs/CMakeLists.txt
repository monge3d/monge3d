# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Builds SolveSpace's libslvs as a static library for the Windows test build.
# SolveSpace's own CMake project is not used: with the GUI off it still requires
# zlib, libpng, freetype, cairo and pixman, none of which libslvs links. The
# source list and definitions are those of the `slvs` target and the WIN32 block
# of SolveSpace 3.1's CMakeLists. mimalloc, which `platform.cpp` uses for its
# temporary arena, is compiled into the same archive through its `static.c`.
cmake_minimum_required(VERSION 3.28)
project(slvs VERSION 3.1 LANGUAGES C CXX)

set(SOLVESPACE_DIR "" CACHE PATH "Extracted SolveSpace 3.1 sources")
set(EIGEN_DIR "" CACHE PATH "Extracted Eigen 3.4 sources")
set(MIMALLOC_DIR "" CACHE PATH "Extracted mimalloc sources")

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_EXTENSIONS ON)

set(PROJECT_VERSION 3.1)
set(solvespace_GIT_HASH release)
set(OPENGL 2)
configure_file("${SOLVESPACE_DIR}/src/config.h.in" "${CMAKE_CURRENT_BINARY_DIR}/config.h")

set(src "${SOLVESPACE_DIR}/src")
add_library(slvs STATIC
  ${src}/util.cpp ${src}/entity.cpp ${src}/expr.cpp ${src}/constraint.cpp
  ${src}/constrainteq.cpp ${src}/system.cpp ${src}/platform/platform.cpp ${src}/lib.cpp
  ${MIMALLOC_DIR}/src/static.c)
target_include_directories(slvs PRIVATE
  "${CMAKE_CURRENT_BINARY_DIR}" "${src}" "${SOLVESPACE_DIR}/include"
  "${EIGEN_DIR}" "${MIMALLOC_DIR}/include")
target_compile_definitions(slvs PRIVATE
  LIBRARY EXPORT_DLL WIN32 _CRT_SECURE_NO_DEPRECATE _CRT_SECURE_NO_WARNINGS
  WINVER=0x0601 _WIN32_WINNT=0x0601 _WIN32_IE=0x0601 WIN32_LEAN_AND_MEAN
  UNICODE _UNICODE NOMINMAX _USE_MATH_DEFINES)

install(TARGETS slvs ARCHIVE DESTINATION lib)
# The installed slvs.h declares the functions dllimport whenever WIN32 is
# defined, which <windows.h> does: calls would then look for `__imp_Slvs_Solve`,
# which a static library does not provide. The installed copy drops that branch.
file(READ "${SOLVESPACE_DIR}/include/slvs.h" slvs_header)
string(REPLACE "#ifdef WIN32\n#   ifdef EXPORT_DLL" "#if 0 /* static libslvs */\n#   ifdef EXPORT_DLL" slvs_header "${slvs_header}")
if(NOT slvs_header MATCHES "static libslvs")
  message(FATAL_ERROR "slvs.h: the dllimport branch was not found")
endif()
file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/include/slvs.h" "${slvs_header}")
install(FILES "${CMAKE_CURRENT_BINARY_DIR}/include/slvs.h" DESTINATION include)
