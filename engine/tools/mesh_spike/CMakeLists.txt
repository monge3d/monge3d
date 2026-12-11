# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Meshing spike: a standalone tool, never linked into the engine. Netgen is optional here:
# when it is missing, or was built without its Open CASCADE interface, the target is
# skipped with a message and the rest of the build goes on.

find_path(NETGEN_INCLUDE_DIR nglib.h
          PATH_SUFFIXES netgen nglib include/netgen
          HINTS /usr/include/netgen /usr/local/include/netgen /usr/share/netgen/include)
find_library(NETGEN_NGLIB_LIBRARY NAMES nglib
             PATH_SUFFIXES netgen
             HINTS /usr/lib/x86_64-linux-gnu/netgen /usr/lib/netgen /usr/local/lib/netgen)
find_library(NETGEN_NGCORE_LIBRARY NAMES ngcore
             PATH_SUFFIXES netgen
             HINTS /usr/lib/x86_64-linux-gnu/netgen /usr/lib/netgen /usr/local/lib/netgen)

if(NOT NETGEN_INCLUDE_DIR OR NOT NETGEN_NGLIB_LIBRARY)
  message(STATUS "mesh-spike skipped: Netgen not found (nglib.h: ${NETGEN_INCLUDE_DIR}, libnglib: ${NETGEN_NGLIB_LIBRARY})")
  return()
endif()

set(_netgen_libraries "${NETGEN_NGLIB_LIBRARY}")
if(NETGEN_NGCORE_LIBRARY)
  list(APPEND _netgen_libraries "${NETGEN_NGCORE_LIBRARY}")
endif()

# The functions are probed by linking, not by reading the header: a nglib built without
# OCC still ships a header that declares them under OCCGEOMETRY.
include(CheckCXXSourceCompiles)
include(CMakePushCheckState)
cmake_push_check_state(RESET)
set(CMAKE_REQUIRED_INCLUDES "${NETGEN_INCLUDE_DIR}")
set(CMAKE_REQUIRED_DEFINITIONS -DOCCGEOMETRY)
set(CMAKE_REQUIRED_LIBRARIES ${_netgen_libraries})
set(_probe_head "namespace nglib {\n#include <nglib.h>\n}\nusing namespace nglib;\n")
check_cxx_source_compiles("${_probe_head}int main() { Ng_OCC_Geometry* g = Ng_OCC_Load_BREP(\"x\"); return g == nullptr ? 0 : 1; }"
                          MESH_SPIKE_HAS_OCC)
check_cxx_source_compiles("${_probe_head}int main() { Ng_OCC_Generate_SecondOrder(nullptr, nullptr); return 0; }"
                          MESH_SPIKE_HAS_OCC_SECOND_ORDER)
cmake_pop_check_state()

if(NOT MESH_SPIKE_HAS_OCC)
  message(STATUS "mesh-spike skipped: ${NETGEN_NGLIB_LIBRARY} does not link Ng_OCC_Load_BREP (Netgen built without OCC?)")
  return()
endif()

add_executable(mesh_spike main.cpp corpus.cpp)
set_target_properties(mesh_spike PROPERTIES OUTPUT_NAME "mesh-spike")
target_include_directories(mesh_spike SYSTEM PRIVATE "${NETGEN_INCLUDE_DIR}")
target_compile_definitions(mesh_spike PRIVATE OCCGEOMETRY)
if(MESH_SPIKE_HAS_OCC_SECOND_ORDER)
  target_compile_definitions(mesh_spike PRIVATE MESH_SPIKE_HAS_OCC_SECOND_ORDER)
endif()
target_link_libraries(mesh_spike PRIVATE OCCT::OCCT nlohmann_json::nlohmann_json ${_netgen_libraries})
target_compile_options(mesh_spike PRIVATE -Wall -Wextra -Wpedantic)
message(STATUS "mesh-spike: Netgen ${NETGEN_NGLIB_LIBRARY}, curved second order: ${MESH_SPIKE_HAS_OCC_SECOND_ORDER}")
