# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Locates the Open CASCADE toolkits the engine links against and exposes them as
# the single target OCCT::OCCT. The upstream CMake package is not used: its
# toolkit names change between releases (TKSTEP became TKDESTEP in 7.8), which
# this file is the place to absorb. Every build links 8.0 (decision 488): an
# older one is refused here rather than failing on a missing toolkit.

find_path(OCCT_INCLUDE_DIR Standard_Version.hxx PATH_SUFFIXES opencascade occt)

# The Windows build and scripts/in-container/occt.sh read this list by name.
set(_occt_toolkits
    TKernel TKMath TKG2d TKG3d TKGeomBase TKBRep TKGeomAlgo TKTopAlgo TKPrim
    TKShHealing TKMesh TKHLR TKBO TKBool TKFillet TKOffset TKXSBase TKDE TKDESTL TKDEIGES TKDESTEP
    TKCDF TKLCAF TKCAF TKXCAF)

if(OCCT_INCLUDE_DIR)
  file(STRINGS "${OCCT_INCLUDE_DIR}/Standard_Version.hxx" _occt_version_lines REGEX "^#define OCC_VERSION_(MAJOR|MINOR|MAINTENANCE) ")
  string(REGEX REPLACE ".*MAJOR +([0-9]+).*MINOR +([0-9]+).*MAINTENANCE +([0-9]+).*" "\\1.\\2.\\3" OCCT_VERSION "${_occt_version_lines}")
endif()

set(_occt_libraries)
foreach(_tk IN LISTS _occt_toolkits)
  find_library(OCCT_${_tk}_LIBRARY NAMES ${_tk})
  list(APPEND _occt_libraries OCCT_${_tk}_LIBRARY)
endforeach()

include(FindPackageHandleStandardArgs)
if(NOT OCCT_FIND_VERSION)
  set(OCCT_FIND_VERSION 8.0)
endif()
find_package_handle_standard_args(OCCT REQUIRED_VARS OCCT_INCLUDE_DIR ${_occt_libraries} VERSION_VAR OCCT_VERSION)

if(OCCT_FOUND AND NOT TARGET OCCT::OCCT)
  add_library(OCCT::OCCT INTERFACE IMPORTED)
  target_include_directories(OCCT::OCCT SYSTEM INTERFACE "${OCCT_INCLUDE_DIR}")
  if(WIN32)
    # The headers use M_PI, which the Windows C runtime declares only on request.
    target_compile_definitions(OCCT::OCCT INTERFACE _USE_MATH_DEFINES)
  endif()
  if(WIN32 AND OCCT_TKernel_LIBRARY MATCHES "\\.a$")
    # The Windows test build links the toolkits statically: without
    # OCCT_STATIC_BUILD the headers declare every symbol dllimport. A static
    # archive is not searched again for symbols a later one needs, and the
    # toolkits depend on each other in both directions, hence the group. The
    # system libraries are those named by the CSF_ variables of these toolkits.
    # The group takes every toolkit of the prefix, not only those named above:
    # TKXCAF needs the visualization toolkits OCCT built as its dependencies.
    target_compile_definitions(OCCT::OCCT INTERFACE OCCT_STATIC_BUILD)
    get_filename_component(_occt_libdir "${OCCT_TKernel_LIBRARY}" DIRECTORY)
    file(GLOB _occt_paths "${_occt_libdir}/libTK*.a")
    target_link_libraries(OCCT::OCCT INTERFACE "$<LINK_GROUP:RESCAN,${_occt_paths}>" ws2_32 advapi32 user32 gdi32 psapi)
  else()
    foreach(_var IN LISTS _occt_libraries)
      target_link_libraries(OCCT::OCCT INTERFACE "${${_var}}")
    endforeach()
  endif()
endif()
