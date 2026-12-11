# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Locates nglib, Netgen's C interface, built with its Open CASCADE interface, as the target
# Netgen::nglib. Netgen_HAS_OCC_SECOND_ORDER says whether Ng_OCC_Generate_SecondOrder, which puts the
# mid-nodes on the geometry, links. The functions are probed by linking, not by reading the header: a
# nglib built without OCC still ships a header that declares them under OCCGEOMETRY.

find_path(Netgen_INCLUDE_DIR nglib.h PATH_SUFFIXES netgen nglib include/netgen
          HINTS /usr/include/netgen /usr/local/include/netgen /usr/share/netgen/include)
find_library(Netgen_NGLIB_LIBRARY NAMES nglib PATH_SUFFIXES netgen
             HINTS /usr/lib/x86_64-linux-gnu/netgen /usr/lib/netgen /usr/local/lib/netgen)
find_library(Netgen_NGCORE_LIBRARY NAMES ngcore PATH_SUFFIXES netgen
             HINTS /usr/lib/x86_64-linux-gnu/netgen /usr/lib/netgen /usr/local/lib/netgen)

set(_netgen_libraries "${Netgen_NGLIB_LIBRARY}")
if(Netgen_NGCORE_LIBRARY)
  list(APPEND _netgen_libraries "${Netgen_NGCORE_LIBRARY}")
endif()

# A static nglib (the Windows build) carries none of what it calls: Open CASCADE, found before as
# OCCT::OCCT with every toolkit of its prefix, zlib and threads, and the Windows libraries Open
# CASCADE's visualization calls. Its header declares the functions imported from a DLL unless it is
# told they are built here.
set(_netgen_definitions OCCGEOMETRY)
if(WIN32 AND Netgen_NGLIB_LIBRARY MATCHES "\\.a$" AND TARGET OCCT::OCCT)
  find_library(Netgen_ZLIB_LIBRARY NAMES zlibstatic z)
  find_package(Threads REQUIRED)
  list(APPEND _netgen_libraries OCCT::OCCT "${Netgen_ZLIB_LIBRARY}" Threads::Threads ole32 oleaut32 windowscodecs winmm)
  list(APPEND _netgen_definitions nglib_EXPORTS)
endif()

set(Netgen_HAS_OCC FALSE)
set(Netgen_HAS_OCC_SECOND_ORDER FALSE)
if(Netgen_INCLUDE_DIR AND Netgen_NGLIB_LIBRARY)
  include(CheckCXXSourceCompiles)
  include(CMakePushCheckState)
  cmake_push_check_state(RESET)
  set(CMAKE_REQUIRED_INCLUDES "${Netgen_INCLUDE_DIR}")
  list(TRANSFORM _netgen_definitions PREPEND "-D" OUTPUT_VARIABLE CMAKE_REQUIRED_DEFINITIONS)
  set(CMAKE_REQUIRED_LIBRARIES ${_netgen_libraries})
  set(CMAKE_REQUIRED_QUIET ON)
  # Netgen 6.2.1905's nglib.h uses NULL without including what defines it.
  set(_probe_head "#include <cstddef>\nnamespace nglib {\n#include <nglib.h>\n}\nusing namespace nglib;\n")
  check_cxx_source_compiles("${_probe_head}int main() { Ng_OCC_Geometry* g = Ng_OCC_Load_BREP(\"x\"); return g == nullptr ? 0 : 1; }"
                            Netgen_LINKS_OCC)
  check_cxx_source_compiles("${_probe_head}int main() { Ng_OCC_Generate_SecondOrder(nullptr, nullptr); return 0; }"
                            Netgen_LINKS_OCC_SECOND_ORDER)
  cmake_pop_check_state()
  set(Netgen_HAS_OCC ${Netgen_LINKS_OCC})
  set(Netgen_HAS_OCC_SECOND_ORDER ${Netgen_LINKS_OCC_SECOND_ORDER})
endif()

include(FindPackageHandleStandardArgs)
find_package_handle_standard_args(Netgen REQUIRED_VARS Netgen_INCLUDE_DIR Netgen_NGLIB_LIBRARY Netgen_HAS_OCC)

if(Netgen_FOUND AND NOT TARGET Netgen::nglib)
  add_library(Netgen::nglib INTERFACE IMPORTED)
  target_include_directories(Netgen::nglib SYSTEM INTERFACE "${Netgen_INCLUDE_DIR}")
  target_compile_definitions(Netgen::nglib INTERFACE ${_netgen_definitions})
  target_link_libraries(Netgen::nglib INTERFACE ${_netgen_libraries})
endif()
