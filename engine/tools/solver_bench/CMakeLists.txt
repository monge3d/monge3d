# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Times the phases of a linear static solve on threads: a measuring tool, never shipped and built
# only when asked (`scripts/bench mesh-spike --solver`). OpenMP is the tool's own, for AMGCL's
# builtin backend; the engine's simulation library is not built with it.
find_package(OpenMP COMPONENTS CXX)
if(NOT (OpenMP_CXX_FOUND AND AMGCL_FOUND AND CHOLMOD_FOUND AND CHOLMOD_OPENBLAS_LIBRARY))
  message(STATUS "solver-bench skipped: OpenMP ${OpenMP_CXX_FOUND}, AMGCL ${AMGCL_FOUND}, CHOLMOD ${CHOLMOD_FOUND}, OpenBLAS ${CHOLMOD_OPENBLAS_LIBRARY}")
  return()
endif()
add_executable(solver_bench EXCLUDE_FROM_ALL main.cpp)
set_target_properties(solver_bench PROPERTIES OUTPUT_NAME "solver-bench")
target_include_directories(solver_bench PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../../src")
target_compile_definitions(solver_bench PRIVATE MONGE3D_OPENBLAS)
target_link_libraries(solver_bench PRIVATE AMGCL::AMGCL CHOLMOD::CHOLMOD OpenMP::OpenMP_CXX Threads::Threads ${CMAKE_DL_LIBS})
target_compile_options(solver_bench PRIVATE -Wall -Wextra -Wpedantic)
