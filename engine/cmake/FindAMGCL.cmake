# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Locates the AMGCL headers as the target AMGCL::AMGCL, without Boost: the solver's parameters are set
# from code, never read from a property tree.

find_path(AMGCL_INCLUDE_DIR amgcl/amg.hpp)

include(FindPackageHandleStandardArgs)
find_package_handle_standard_args(AMGCL REQUIRED_VARS AMGCL_INCLUDE_DIR)

if(AMGCL_FOUND AND NOT TARGET AMGCL::AMGCL)
  add_library(AMGCL::AMGCL INTERFACE IMPORTED)
  target_include_directories(AMGCL::AMGCL SYSTEM INTERFACE "${AMGCL_INCLUDE_DIR}")
  target_compile_definitions(AMGCL::AMGCL INTERFACE AMGCL_NO_BOOST)
endif()
