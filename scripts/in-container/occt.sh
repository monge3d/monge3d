#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Usage: occt.sh <version> [prefix]
# Builds Open CASCADE <version> into <prefix> (default /work/build/occt-<version>): shared libraries
# that find each other through $ORIGIN, Release with its exceptions, only the toolkits
# engine/cmake/FindOCCT.cmake names and what they depend on, with scripts/occt-patches/<version>/*.patch
# applied in name order. The version is the `occt` line of scripts/windows/deps.lock, the one every
# build ships (the images bake it into /opt/monge3d-deps), or an `OCCT_TRIAL=<version>` line for a trial
# (decisions 487 and 488). The stamp covers the archive, the patches and the toolkits: any change
# rebuilds from a fresh source, and the build tree is deleted once installed.
set -euo pipefail
version="$1"
prefix="${2:-/work/build/occt-$version}"
repo="$(cd "$(dirname "$0")/../.." && pwd)"
lock="$repo/scripts/windows/deps.lock"
work="${OCCT_WORK:-$(dirname "$prefix")/occt-src-$version}"
v="${version//./\\.}"
read -r file sha url < <(awk -v v="$version" '$1 == "occt" && $2 == v { print $3, $4, $5 }' "$lock"
  sed -n "s/^OCCT_TRIAL=$v //p" "$lock") || { echo "occt: $version is not pinned in deps.lock" >&2; exit 1; }

find_occt="$repo/engine/cmake/FindOCCT.cmake"
words() { awk -v s="set($1" 'index($0, s) == 1 { on = 1 } on { print } on && /\)/ { exit }' "$find_occt" | tr -d '()' | sed "s/set$1//" | xargs; }
toolkits="$(words _occt_toolkits)"
patches=()
[ -d "$repo/scripts/occt-patches/$version" ] && mapfile -t patches < <(ls "$repo/scripts/occt-patches/$version"/*.patch 2>/dev/null)
stamp="$prefix/.built-$( { echo "$sha $toolkits"; [ ${#patches[@]} -eq 0 ] || cat "${patches[@]}"; } | sha1sum | cut -c1-12)"
[ -f "$stamp" ] && { echo "occt: $version already in $prefix"; exit 0; }

mkdir -p "$work"
# The logs are the only trace of a failure inside an image build.
show_logs() { for l in "$work"/*.log; do echo "== $l"; tail -n 40 "$l"; done >&2; }
trap show_logs ERR
if ! { [ -f "$work/$file" ] && echo "$sha  $work/$file" | sha256sum -c --quiet - 2>/dev/null; }; then
  curl -fsSL --retry 3 "$url" -o "$work/$file"
  echo "$sha  $work/$file" | sha256sum -c --quiet - || { echo "occt: checksum mismatch" >&2; exit 1; }
fi
rm -rf "$work/x" "$work/build" "$prefix" && mkdir -p "$work/x"
tar -xzf "$work/$file" -C "$work/x" --strip-components=1 --no-same-owner
for p in "${patches[@]}"; do
  # git apply works outside a repository, but must not find a checkout above the source.
  (cd "$work/x" && GIT_CEILING_DIRECTORIES="$work" git apply -p1 "$p")
done

# A translation unit of Open CASCADE takes up to about 1.5 GB: the jobs follow the memory of the container.
mem_kb="$(awk '/MemAvailable/ { print $2 }' /proc/meminfo)"
limit="$(cat /sys/fs/cgroup/memory.max 2>/dev/null || echo max)"
[ "$limit" != max ] && [ "$((limit / 1024))" -lt "$mem_kb" ] && mem_kb=$((limit / 1024))
jobs=$((mem_kb / 1500000)); [ "$jobs" -ge 1 ] || jobs=1
[ "$jobs" -le "$(nproc)" ] || jobs="$(nproc)"
[ -z "${OCCT_JOBS:-}" ] || [ "$OCCT_JOBS" -ge "$jobs" ] || jobs="$OCCT_JOBS"

started=$(date +%s)
# Frame pointers, as Ubuntu builds its packages: without them the leak checker's unwinder stops in
# the library, and a leak of the engine's own code reads as one of the library's.
cmake -S "$work/x" -B "$work/build" -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_LIBRARY_TYPE=Shared -DINSTALL_DIR="$prefix" -DINSTALL_DIR_LAYOUT=Unix \
  -DCMAKE_INSTALL_RPATH='$ORIGIN' -DCMAKE_CXX_FLAGS='-w -fno-omit-frame-pointer' -DCMAKE_C_FLAGS=-fno-omit-frame-pointer \
  -DBUILD_MODULE_FoundationClasses=OFF -DBUILD_MODULE_ModelingData=OFF \
  -DBUILD_MODULE_ModelingAlgorithms=OFF -DBUILD_MODULE_Visualization=OFF \
  -DBUILD_MODULE_ApplicationFramework=OFF -DBUILD_MODULE_DataExchange=OFF \
  -DBUILD_MODULE_Draw=OFF -DBUILD_ADDITIONAL_TOOLKITS="$toolkits" \
  -DUSE_TK=OFF -DUSE_FREETYPE=OFF -DUSE_FREEIMAGE=OFF -DUSE_OPENVR=OFF -DUSE_FFMPEG=OFF \
  -DUSE_TBB=OFF -DUSE_VTK=OFF -DUSE_RAPIDJSON=OFF -DUSE_DRACO=OFF \
  -DUSE_OPENGL=OFF -DUSE_GLES2=OFF -DUSE_D3D=OFF -DBUILD_GTEST=OFF \
  -DBUILD_DOC_Overview=OFF -DBUILD_SAMPLES_QT=OFF -DBUILD_Inspector=OFF \
  -DBUILD_RELEASE_DISABLE_EXCEPTIONS=OFF -DBUILD_USE_PCH=OFF >"$work/configure.log"
cmake --build "$work/build" -j "$jobs" >"$work/build.log"
cmake --install "$work/build" >"$work/install.log"
# The packages carry the libraries, and their licence with them.
install -D -m 0644 "$work/x/LICENSE_LGPL_21.txt" "$prefix/share/licenses/OpenCASCADE.LGPL-2.1.txt"
install -D -m 0644 "$work/x/OCCT_LGPL_EXCEPTION.txt" "$prefix/share/licenses/OpenCASCADE.exception.txt"
rm -rf "$work/build" "$work/x"
touch "$stamp"
echo "occt: $version built in $(($(date +%s) - started)) s with $jobs jobs, ${#patches[@]} patches, toolkits: $toolkits"
