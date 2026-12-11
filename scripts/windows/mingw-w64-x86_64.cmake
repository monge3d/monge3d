# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Cross-compiles for Windows x86_64 with mingw-w64 (posix threads), inside the
# build-windows container. Libraries and packages are searched only in the
# mingw sysroot and in the prefix where scripts/windows/build-engine installs
# the dependencies, never in the Linux system.
set(CMAKE_SYSTEM_NAME Windows)
set(CMAKE_SYSTEM_PROCESSOR x86_64)

set(CMAKE_C_COMPILER x86_64-w64-mingw32-gcc-posix)
set(CMAKE_CXX_COMPILER x86_64-w64-mingw32-g++-posix)
set(CMAKE_RC_COMPILER x86_64-w64-mingw32-windres)

set(MONGE3D_WIN_DEPS "/work/build/win/deps" CACHE PATH "Prefix of the Windows dependencies")
set(CMAKE_FIND_ROOT_PATH /usr/x86_64-w64-mingw32 "${MONGE3D_WIN_DEPS}")
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)

# Some Open CASCADE and engine translation units exceed the 2^15 sections of a
# plain COFF object.
set(CMAKE_C_FLAGS_INIT "-Wa,-mbig-obj")
set(CMAKE_CXX_FLAGS_INIT "-Wa,-mbig-obj")
