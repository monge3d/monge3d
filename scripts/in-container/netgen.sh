#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Usage: netgen.sh <prefix>
# Builds nglib and ngcore, the `netgen` pin of scripts/windows/deps.lock, as shared libraries with
# their Open CASCADE interface against the Open CASCADE already in <prefix> (occt.sh), and installs
# them into the same lib/ so that $ORIGIN finds both. A mesher linked against another Open CASCADE
# than the engine's would load two versions into one process (decision 488).
set -euo pipefail
prefix="$1"
repo="$(cd "$(dirname "$0")/../.." && pwd)"
read -r version file sha url < <(awk '$1 == "netgen" { print $2, $3, $4, $5 }' "$repo/scripts/windows/deps.lock")
work="${NETGEN_WORK:-$(dirname "$prefix")/netgen-src-$version}"
stamp="$prefix/.netgen-$(echo "$sha $(ls "$prefix"/.built-* 2>/dev/null)" | sha1sum | cut -c1-12)"
[ -f "$stamp" ] && { echo "netgen: $version already in $prefix"; exit 0; }

mkdir -p "$work"
# The logs are the only trace of a failure inside an image build.
show_logs() { for l in "$work"/*.log; do echo "== $l"; tail -n 40 "$l"; done >&2; }
trap show_logs ERR
if ! { [ -f "$work/$file" ] && echo "$sha  $work/$file" | sha256sum -c --quiet - 2>/dev/null; }; then
  curl -fsSL --retry 3 "$url" -o "$work/$file"
  echo "$sha  $work/$file" | sha256sum -c --quiet - || { echo "netgen: checksum mismatch" >&2; exit 1; }
fi
rm -rf "$work/x" "$work/build" && mkdir -p "$work/x"
tar -xzf "$work/$file" -C "$work/x" --strip-components=1 --no-same-owner
# The version is read from a version control tool and a checkout the archive lacks.
sed -i 's/find_package(Git REQUIRED)/find_package(Git)/' "$work/x/cmake/generate_version_file.cmake"
echo "v$version-0-g0000000" >"$work/x/version.txt"

started=$(date +%s)
cmake -S "$work/x" -B "$work/build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$prefix" \
  -DCMAKE_PREFIX_PATH="$prefix" -DOpenCASCADE_DIR="$prefix/lib/cmake/opencascade" \
  -DCMAKE_INSTALL_RPATH='$ORIGIN' -DCMAKE_CXX_FLAGS='-w -fno-omit-frame-pointer' \
  -DUSE_SUPERBUILD=OFF -DUSE_GUI=OFF -DUSE_PYTHON=OFF -DUSE_MPI=OFF -DUSE_OCC=ON -DUSE_NATIVE_ARCH=OFF \
  -DUSE_JPEG=OFF -DUSE_MPEG=OFF -DUSE_CGNS=OFF -DENABLE_UNIT_TESTS=OFF -DBUILD_STUB_FILES=OFF \
  -DNG_INSTALL_DIR_INCLUDE=include/netgen -DNG_INSTALL_DIR_LIB=lib -DNG_INSTALL_DIR_BIN=bin \
  -DNG_INSTALL_DIR_CMAKE=lib/cmake/netgen -DNG_INSTALL_DIR_RES=share -DNG_INSTALL_DIR_PYTHON=lib/python >"$work/configure.log"
cmake --build "$work/build" -j "${NETGEN_JOBS:-4}" >"$work/build.log"
cmake --install "$work/build" >"$work/install.log"
install -D -m 0644 "$work/x/LICENSE" "$prefix/share/licenses/Netgen.LGPL-2.1.txt"
rm -rf "$work/build" "$work/x"
touch "$stamp"
echo "netgen: $version built in $(($(date +%s) - started)) s"
