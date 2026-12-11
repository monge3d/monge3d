# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Locates SuiteSparse's CHOLMOD and the OpenBLAS it factors with, as the target CHOLMOD::CHOLMOD.
# OpenBLAS is named explicitly so that the threaded BLAS is the one loaded, whatever the system's
# default BLAS is.

find_path(CHOLMOD_INCLUDE_DIR cholmod.h PATH_SUFFIXES suitesparse)
find_library(CHOLMOD_LIBRARY NAMES cholmod)
find_library(CHOLMOD_CONFIG_LIBRARY NAMES suitesparseconfig)
find_library(CHOLMOD_OPENBLAS_LIBRARY NAMES openblas)

# A static CHOLMOD (the Windows build) carries none of the libraries it calls: its orderings come
# after it, then the configuration and the BLAS, in the order the linker reads them.
set(_cholmod_parts)
set(_cholmod_required CHOLMOD_INCLUDE_DIR CHOLMOD_LIBRARY)
if(CHOLMOD_LIBRARY MATCHES "\\.a$")
  foreach(_part IN ITEMS ccolamd camd colamd amd)
    find_library(CHOLMOD_${_part}_LIBRARY NAMES ${_part})
    list(APPEND _cholmod_parts CHOLMOD_${_part}_LIBRARY)
  endforeach()
  list(APPEND _cholmod_required ${_cholmod_parts} CHOLMOD_CONFIG_LIBRARY CHOLMOD_OPENBLAS_LIBRARY)
endif()

include(FindPackageHandleStandardArgs)
find_package_handle_standard_args(CHOLMOD REQUIRED_VARS ${_cholmod_required})

if(CHOLMOD_FOUND AND NOT TARGET CHOLMOD::CHOLMOD)
  add_library(CHOLMOD::CHOLMOD INTERFACE IMPORTED)
  target_include_directories(CHOLMOD::CHOLMOD SYSTEM INTERFACE "${CHOLMOD_INCLUDE_DIR}")
  target_link_libraries(CHOLMOD::CHOLMOD INTERFACE "${CHOLMOD_LIBRARY}")
  foreach(_extra IN ITEMS ${_cholmod_parts} CHOLMOD_CONFIG_LIBRARY CHOLMOD_OPENBLAS_LIBRARY)
    if(${_extra})
      target_link_libraries(CHOLMOD::CHOLMOD INTERFACE "${${_extra}}")
    endif()
  endforeach()
endif()
