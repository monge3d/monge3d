#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Runs inside the build-windows container; see scripts/windows/build-engine.
# Each dependency is rebuilt only when its stamp in the prefix is missing, so
# that the engine alone is recompiled on later runs.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
win=/work/build/win
deps="$win/deps"
out="$win/out"
jobs="${CMAKE_BUILD_PARALLEL_LEVEL:-3}"
mingw_toolchain="$here/mingw-w64-x86_64.cmake"

"$here/fetch-deps.sh"

version_of() { awk -v n="$1" '$1 == n { print $2 }' "$here/deps.lock"; }

# Extracts a verified archive into a fresh directory of its own.
extract() {
  local name="$1" dir="$win/x/$1"
  rm -rf "$dir"
  mkdir -p "$dir"
  tar -xf "$win/src/$name"/*.tar.* -C "$dir" --strip-components=1 --no-same-owner
}

stamp() { echo "$deps/.stamp-$1-$(version_of "$1")"; }

mkdir -p "$deps"

# Exactly the toolkits engine/cmake/FindOCCT.cmake names; OCCT adds what they
# depend on. The stamp carries their list, so a toolkit added to the engine
# rebuilds OCCT instead of failing to find it.
toolkits="$(sed -n '/set(_occt_toolkits/,/)/p' /work/engine/cmake/FindOCCT.cmake | tr -d '()' | sed 's/set_occt_toolkits//' | xargs)"
# The patches of every build (decision 488), applied in name order.
occt_patches=(/work/scripts/occt-patches/"$(version_of occt)"/*.patch)
[ -f "${occt_patches[0]}" ] || occt_patches=()
occt_stamp="$(stamp occt)-$( { echo "$toolkits"; [ ${#occt_patches[@]} -eq 0 ] || cat "${occt_patches[@]}"; } | sha1sum | cut -c1-12)"

if [ ! -f "$occt_stamp" ]; then
  extract occt
  for p in "${occt_patches[@]}"; do
    (cd "$win/x/occt" && GIT_CEILING_DIRECTORIES="$win/x" git apply -p1 "$p")
  done
  rm -rf "$win/occt-build"
  started=$(date +%s)
  # Exceptions stay enabled in Release, as in the Ubuntu packages, because the
  # engine relies on Standard_Failure being thrown.
  cmake -S "$win/x/occt" -B "$win/occt-build" -G Ninja \
    -DCMAKE_TOOLCHAIN_FILE="$mingw_toolchain" -DCMAKE_BUILD_TYPE=Release \
    -DBUILD_LIBRARY_TYPE=Static -DINSTALL_DIR="$deps" -DINSTALL_DIR_LAYOUT=Unix \
    -DBUILD_MODULE_FoundationClasses=OFF -DBUILD_MODULE_ModelingData=OFF \
    -DBUILD_MODULE_ModelingAlgorithms=OFF -DBUILD_MODULE_Visualization=OFF \
    -DBUILD_MODULE_ApplicationFramework=OFF -DBUILD_MODULE_DataExchange=OFF \
    -DBUILD_MODULE_Draw=OFF -DBUILD_ADDITIONAL_TOOLKITS="$toolkits" \
    -DUSE_FREETYPE=OFF -DUSE_FREEIMAGE=OFF -DUSE_OPENVR=OFF -DUSE_FFMPEG=OFF \
    -DUSE_TBB=OFF -DUSE_VTK=OFF -DUSE_RAPIDJSON=OFF -DUSE_DRACO=OFF \
    -DUSE_OPENGL=OFF -DUSE_GLES2=OFF -DUSE_D3D=OFF \
    -DBUILD_DOC_Overview=OFF -DBUILD_SAMPLES_QT=OFF -DBUILD_Inspector=OFF \
    -DBUILD_RELEASE_DISABLE_EXCEPTIONS=OFF -DBUILD_USE_PCH=OFF \
    > "$win/occt-configure.log"
  cmake --build "$win/occt-build" -j "$jobs" > "$win/occt-build.log"
  cmake --install "$win/occt-build" > "$win/occt-install.log"
  echo "occt: built in $(( $(date +%s) - started )) s"
  touch "$occt_stamp"
fi

if [ ! -f "$(stamp solvespace)" ]; then
  extract solvespace
  extract eigen
  extract mimalloc
  cmake -S "$here/slvs" -B "$win/slvs-build" -G Ninja \
    -DCMAKE_TOOLCHAIN_FILE="$mingw_toolchain" -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_INSTALL_PREFIX="$deps" -DSOLVESPACE_DIR="$win/x/solvespace" \
    -DEIGEN_DIR="$win/x/eigen" -DMIMALLOC_DIR="$win/x/mimalloc" > "$win/slvs.log"
  cmake --build "$win/slvs-build" -j "$jobs" >> "$win/slvs.log"
  cmake --install "$win/slvs-build" >> "$win/slvs.log"
  echo "libslvs: built"
  touch "$(stamp solvespace)"
fi

if [ ! -f "$(stamp json)" ]; then
  extract json
  cmake -S "$win/x/json" -B "$win/json-build" -G Ninja \
    -DCMAKE_TOOLCHAIN_FILE="$mingw_toolchain" -DCMAKE_INSTALL_PREFIX="$deps" \
    -DJSON_BuildTests=OFF -DJSON_Install=ON > "$win/json.log"
  cmake --install "$win/json-build" >> "$win/json.log"
  echo "nlohmann_json: installed"
  touch "$(stamp json)"
fi

# The simulation's libraries. A failed one leaves its log in .logs/windows/, which the bench brings
# back, and the others are still built so that one run shows every failure.
logs=/work/.logs/windows
mkdir -p "$logs"
failed=""
fail_dep() {
  echo "$1: FAILED, log in .logs/windows/$1.log"
  grep -E "error|Error|undefined reference|No such file" "$win/$1.log" | sort -u | head -40 || true
  cp "$win/$1.log" "$logs/$1.log"
  failed="$failed $1"
}
big_obj="-Wa,-mbig-obj"

if [ ! -f "$(stamp zlib)" ]; then
  extract zlib
  # The static library alone: no zlib1.dll is shipped.
  { cmake -S "$win/x/zlib" -B "$win/zlib-build" -G Ninja \
      -DCMAKE_TOOLCHAIN_FILE="$mingw_toolchain" -DCMAKE_BUILD_TYPE=Release -DZLIB_BUILD_EXAMPLES=OFF &&
    cmake --build "$win/zlib-build" --target zlibstatic -j "$jobs" &&
    mkdir -p "$deps/lib" "$deps/include" &&
    cp "$win/zlib-build/libzlibstatic.a" "$deps/lib/" &&
    cp "$win/x/zlib/zlib.h" "$win/zlib-build/zconf.h" "$deps/include/"; } > "$win/zlib.log" 2>&1 &&
    { echo "zlib: built"; touch "$(stamp zlib)"; } || fail_dep zlib
fi

# Header-only libraries, copied where the engine's find modules look.
if [ ! -f "$(stamp eigen)" ]; then
  extract eigen
  mkdir -p "$deps/include/eigen3"
  cp -r "$win/x/eigen/Eigen" "$win/x/eigen/unsupported" "$win/x/eigen/signature_of_eigen3_matrix_library" "$deps/include/eigen3/"
  touch "$(stamp eigen)"
fi
if [ ! -f "$(stamp amgcl)" ]; then
  extract amgcl
  cp -r "$win/x/amgcl/amgcl" "$deps/include/"
  touch "$(stamp amgcl)"
fi

# Kernels for each processor family from Nehalem on, chosen when the program starts, as the
# distributions build it; LAPACK from its C translation, the image having no Fortran compiler.
# Cross-compiling, OpenBLAS writes each core's configuration from a table instead of probing; the
# table names the Prescott core PRESCOTT where its kernels test PENTIUM4, as the probe defines it.
if [ ! -f "$(stamp openblas)" ]; then
  extract openblas
  prebuild="$win/x/openblas/cmake/prebuild.cmake"
  perl -pi -e 'if ($p) { s/^(\s*file\(APPEND \$\{TARGET_CONF_TEMP\})$/$1\n      "#define PENTIUM4\\n"/; $p = 0 } $p = 1 if /"\$\{TCORE\}" STREQUAL "PRESCOTT"\)/' "$prebuild"
  started=$(date +%s)
  grep -qF '"#define PENTIUM4\n"' "$prebuild" &&
  { cmake -S "$win/x/openblas" -B "$win/openblas-build" -G Ninja \
      -DCMAKE_TOOLCHAIN_FILE="$mingw_toolchain" -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$deps" \
      -DBUILD_SHARED_LIBS=OFF -DBUILD_STATIC_LIBS=ON -DBUILD_TESTING=OFF -DNOFORTRAN=1 -DC_LAPACK=ON \
      -DTARGET=PRESCOTT -DDYNAMIC_ARCH=ON -DDYNAMIC_LIST="NEHALEM;SANDYBRIDGE;HASWELL;ZEN;SKYLAKEX" \
      -DUSE_THREAD=ON -DUSE_OPENMP=OFF -DNUM_THREADS=64 &&
    cmake --build "$win/openblas-build" -j "$jobs" &&
    cmake --install "$win/openblas-build"; } > "$win/openblas.log" 2>&1 &&
    { echo "openblas: built in $(( $(date +%s) - started )) s"; touch "$(stamp openblas)"; } || fail_dep openblas
fi
blas="$(ls "$deps"/lib/libopenblas*.a 2>/dev/null | head -n 1 || true)"

# CHOLMOD with its GPL modules (Supernodal among them) and its bundled METIS, as Debian builds it.
# METIS includes <sys/resource.h>, which mingw-w64 lacks and which the parts CHOLMOD compiles do
# not use: the shim directory holds an empty one.
if [ ! -f "$(stamp suitesparse)" ] && [ -n "$blas" ]; then
  extract suitesparse
  started=$(date +%s)
  { cmake -S "$win/x/suitesparse" -B "$win/suitesparse-build" -G Ninja \
      -DCMAKE_TOOLCHAIN_FILE="$mingw_toolchain" -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$deps" \
      -DCMAKE_C_FLAGS="$big_obj -I$here/shim" \
      -DSUITESPARSE_ENABLE_PROJECTS="suitesparse_config;amd;camd;colamd;ccolamd;cholmod" \
      -DBUILD_SHARED_LIBS=OFF -DBUILD_STATIC_LIBS=ON -DBUILD_TESTING=OFF -DSUITESPARSE_DEMOS=OFF \
      -DSUITESPARSE_USE_CUDA=OFF -DSUITESPARSE_USE_OPENMP=OFF -DSUITESPARSE_USE_FORTRAN=OFF \
      -DSUITESPARSE_USE_64BIT_BLAS=OFF -DBLAS_LIBRARIES="$blas" -DLAPACK_LIBRARIES="$blas" \
      -DSUITESPARSE_C_TO_FORTRAN="(name,NAME) name##_" &&
    cmake --build "$win/suitesparse-build" -j "$jobs" &&
    cmake --install "$win/suitesparse-build"; } > "$win/suitesparse.log" 2>&1 &&
    { echo "suitesparse: built in $(( $(date +%s) - started )) s"; touch "$(stamp suitesparse)"; } || fail_dep suitesparse
fi

# nglib and ngcore, static, against the Open CASCADE above. Two changes to the archive, each
# checked: ngcore's Windows options are those of MSVC; the version is read from a version control
# tool the image lacks. 6.2.2608 guards its backtrace by glibc and builds its file format registry
# on first use, which two more changes did for 6.2.2401 (decision 307).
# Every library being static, the export macros are set to export, never to import.
netgen_stamp="$(stamp netgen)-$(basename "$occt_stamp")"
if [ ! -f "$netgen_stamp" ] && [ -f "$(stamp zlib)" ]; then
  extract netgen
  n="$win/x/netgen"
  perl -0pi -e 's/if\(WIN32\)(\s*target_compile_options\(ngcore PUBLIC \/bigobj)/if(MSVC)$1/' "$n/libsrc/core/CMakeLists.txt"
  perl -pi -e 's/find_package\(Git REQUIRED\)/find_package(Git)/' "$n/cmake/generate_version_file.cmake"
  echo "v$(version_of netgen)-0-g0000000" > "$n/version.txt"
  if grep -q '^if(MSVC)' "$n/libsrc/core/CMakeLists.txt" &&
    ! grep -q 'Git REQUIRED' "$n/cmake/generate_version_file.cmake"; then
    rm -rf "$win/netgen-build"
    started=$(date +%s)
    # -fpermissive: GetProcAddress hands back a FARPROC that Netgen 6.2.2608 stores in a void*,
    # an error for mingw's g++ 13 where MSVC accepts it.
    { cmake -S "$n" -B "$win/netgen-build" -G Ninja \
        -DCMAKE_TOOLCHAIN_FILE="$mingw_toolchain" -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$deps" \
        -DCMAKE_CXX_FLAGS="$big_obj -w -fpermissive -DOCCT_STATIC_BUILD -D_USE_MATH_DEFINES -DNOMINMAX -DNGCORE_EXPORTS -Dnglib_EXPORTS" \
        -DUSE_SUPERBUILD=OFF -DUSE_GUI=OFF -DUSE_PYTHON=OFF -DUSE_MPI=OFF -DUSE_OCC=ON -DUSE_NATIVE_ARCH=OFF \
        -DUSE_JPEG=OFF -DUSE_MPEG=OFF -DUSE_CGNS=OFF -DENABLE_UNIT_TESTS=OFF -DBUILD_STUB_FILES=OFF \
        -DNGLIB_LIBRARY_TYPE=STATIC -DNGCORE_LIBRARY_TYPE=STATIC \
        -DNG_INSTALL_DIR_INCLUDE=include/netgen -DNG_INSTALL_DIR_LIB=lib/netgen \
        -DOpenCASCADE_DIR="$deps/lib/cmake/opencascade" \
        -DZLIB_LIBRARY="$deps/lib/libzlibstatic.a" -DZLIB_INCLUDE_DIR="$deps/include" &&
      # Netgen's rules generator, which it builds for the target, is called from the PATH.
      PATH="$here/host:$PATH" cmake --build "$win/netgen-build" -j "$jobs" -- -k 0 &&
      cmake --install "$win/netgen-build"; } > "$win/netgen.log" 2>&1 &&
      { echo "netgen: built in $(( $(date +%s) - started )) s"; touch "$netgen_stamp"; } || fail_dep netgen
  else
    echo "netgen: the changes to its archive no longer apply" > "$win/netgen.log"
    fail_dep netgen
  fi
fi
[ -z "$failed" ] || { echo "not built:$failed"; exit 1; }

cd /work
# The link probes of Netgen are cached: a dependency rebuilt must be probed again.
cmake --preset windows-release -U "Netgen_LINKS_OCC*" > "$win/engine-configure.log"
# An engine without its solver or its mesher would refuse every study: that is a failed build here.
# The configure log keeps why a probe of the libraries failed.
if grep -E "simulation: no (solver|mesher)" "$win/engine-configure.log"; then
  cp "$win/engine-configure.log" "$logs/engine-configure.log"
  cp "$win/engine/CMakeFiles/CMakeConfigureLog.yaml" "$logs/" 2>/dev/null || true
  exit 1
fi
cmake --build --preset windows-release -j "$jobs" -- -k 0 > "$win/engine-build.log" || {
  grep -E "error|undefined reference" "$win/engine-build.log" | sort -u | head -40 || true
  cp "$win/engine-build.log" "$logs/engine-build.log"
  exit 1
}

rm -rf "$out"
mkdir -p "$out"
cp "$win/engine/engine/monge3d-engine.exe" "$win/engine/engine/monge3d-mesher.exe" "$out/"
x86_64-w64-mingw32-strip "$out/monge3d-engine.exe" "$out/monge3d-mesher.exe"
# Licence texts lie flat beside the executable, each name holding "LICENSE",
# which is what the packaging of the test archive collects. The upstream files
# are used where they exist, since they carry the copyright notices.
x="$win/x"
cp /work/LICENSES/AGPL-3.0-or-later.txt "$out/LICENSE.Monge3D.AGPL-3.0-or-later.txt"
cp "$here/THIRD-PARTY.txt" "$out/LICENSE-THIRD-PARTY.txt"
cp "$x/occt/LICENSE_LGPL_21.txt" "$out/LICENSE.OpenCASCADE.LGPL-2.1.txt"
cp "$x/occt/OCCT_LGPL_EXCEPTION.txt" "$out/LICENSE.OpenCASCADE.exception.txt"
cp "$x/solvespace/COPYING.txt" "$out/LICENSE.libslvs.GPL-3.0-or-later.txt"
cp "$x/eigen/COPYING.MPL2" "$out/LICENSE.Eigen.MPL-2.0.txt"
cp "$x/eigen/COPYING.README" "$out/LICENSE.Eigen.README.txt"
cp "$x/mimalloc/LICENSE" "$out/LICENSE.mimalloc.MIT.txt"
cp "$x/json/LICENSE.MIT" "$out/LICENSE.nlohmann_json.MIT.txt"
cp "$x/zlib/LICENSE" "$out/LICENSE.zlib.Zlib.txt"
cp "$x/netgen/LICENSE" "$out/LICENSE.Netgen.LGPL-2.1.txt"
cp "$x/amgcl/LICENSE.md" "$out/LICENSE.AMGCL.MIT.txt"
cp "$x/openblas/LICENSE" "$out/LICENSE.OpenBLAS.BSD-3-Clause.txt"
cp "$x/openblas/lapack-netlib/LICENSE" "$out/LICENSE.OpenBLAS.LAPACK.BSD-3-Clause.txt"
ss="$x/suitesparse"
cp "$ss/SuiteSparse_config/README.txt" "$out/LICENSE.SuiteSparse_config.BSD-3-Clause.txt"
for part in AMD CAMD COLAMD CCOLAMD; do cp "$ss/$part/Doc/License.txt" "$out/LICENSE.SuiteSparse_$part.BSD-3-Clause.txt"; done
cp "$ss/CHOLMOD/Doc/License.txt" "$out/LICENSE.CHOLMOD.LGPL-2.1-or-later.GPL-2.0-or-later.txt"
cp "$ss/CHOLMOD/SuiteSparse_metis/LICENSE.txt" "$out/LICENSE.CHOLMOD.METIS.Apache-2.0.txt"
cp /usr/share/doc/mingw-w64-x86-64-dev/copyright "$out/LICENSE.mingw-w64-runtime.txt"
cp /usr/share/doc/gcc-mingw-w64-base/copyright "$out/LICENSE.gcc-runtime.txt"
cp /work/LICENSES/GPL-3.0-or-later.txt "$out/LICENSE.gcc-runtime.GPL-3.0-or-later.txt"
cp /work/LICENSES/GCC-exception-3.1.txt "$out/LICENSE.gcc-runtime.GCC-exception-3.1.txt"

# The thumbnail handler of the file explorer, which only the installer registers. It lies apart
# from $out, whose DLLs the packaging puts beside the engine. Static runtimes, as the engine's:
# a DLL loaded by the explorer must import nothing that is not Windows.
thumbs=/work/packaging/windows/thumbnails
shell_out="$win/shell"
rm -rf "$shell_out"
mkdir -p "$shell_out"
x86_64-w64-mingw32-g++-posix -std=c++20 -O2 -Wall -Wextra -shared -static -static-libgcc -static-libstdc++ \
  -DUNICODE -D_UNICODE -o "$shell_out/monge3d-thumbnails.dll" \
  "$thumbs/provider.cpp" "$thumbs/thumbnail_head.cpp" "$thumbs/monge3d-thumbnails.def" -lole32 -lgdi32 \
  > "$win/thumbnails-build.log" 2>&1 || { cat "$win/thumbnails-build.log"; exit 1; }
x86_64-w64-mingw32-strip "$shell_out/monge3d-thumbnails.dll"
for symbol in DllGetClassObject DllCanUnloadNow; do
  x86_64-w64-mingw32-objdump -p "$shell_out/monge3d-thumbnails.dll" | grep -w "$symbol" >/dev/null ||
    { echo "monge3d-thumbnails.dll does not export $symbol"; exit 1; }
done

# Every imported DLL must be shipped next to the executable or be part of
# Windows itself.
system_dlls=' kernel32.dll msvcrt.dll advapi32.dll user32.dll gdi32.dll ws2_32.dll psapi.dll bcrypt.dll shell32.dll ole32.dll oleaut32.dll windowscodecs.dll winmm.dll '
status=0
for exe in "$out"/*.exe "$out"/*.dll "$shell_out"/*.dll; do
  [ -f "$exe" ] || continue
  for dll in $(x86_64-w64-mingw32-objdump -p "$exe" | awk '/DLL Name:/ { print $3 }'); do
    lower="$(echo "$dll" | tr 'A-Z' 'a-z')"
    if [ -f "$out/$dll" ]; then
      echo "import $(basename "$exe") -> $dll: shipped"
    elif [[ "$system_dlls" == *" $lower "* || "$lower" == api-ms-win-* ]]; then
      echo "import $(basename "$exe") -> $dll: Windows"
    else
      echo "import $(basename "$exe") -> $dll: MISSING"
      status=1
    fi
  done
done
ls -l "$out" "$shell_out" | awk 'NF > 5 { print $5, $NF }'
exit "$status"
