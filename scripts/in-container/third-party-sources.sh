#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Runs in the toolchain container, through scripts/third-party-sources. Writes
# .logs/third-party-sources/monge3d-third-party-sources-<hash>.tar: every source archive of the
# "engine sources" section of scripts/windows/deps.lock, checked against its SHA-256; the patches of
# scripts/occt-patches; the Debian source packages of scripts/linux/carried-sources.lock, each .dsc
# checked against its SHA-256 and each file it lists against the .dsc; a README. <hash> is that of
# those pins, the patches and this script, so the name changes only when one of them does. The
# downloads are kept in build/third-party-sources/.
set -euo pipefail
die() { printf 'error: %s\n' "$1" >&2; exit 1; }
repo=/work
deps="$repo/scripts/windows/deps.lock"
carried="$repo/scripts/linux/carried-sources.lock"
cache="$repo/build/third-party-sources"
out="$repo/.logs/third-party-sources"

engine_pins() { sed -n '/^# --- section: engine sources/,/^# --- end section: engine sources/p' "$deps" | grep -v '^#' | awk 'NF'; }
debian_pins() { grep -v '^#' "$carried" | awk 'NF'; }
electron="$(sed -n 's/^ELECTRON_VERSION=//p' "$deps")"
pyodide="$(jq -r '.dependencies.pyodide' "$repo/ui/package.json")"
[ -n "$electron" ] && [ -n "$pyodide" ] || die "no Electron or Pyodide version pinned"

hash="$( { engine_pins; debian_pins; echo "electron $electron pyodide $pyodide"
  (cd "$repo" && find scripts/occt-patches -type f | LC_ALL=C sort | xargs sha256sum)
  sha256sum <"$0"; } | sha256sum | cut -c1-12)"
name="monge3d-third-party-sources-$hash"
mkdir -p "$out" "$cache/upstream" "$cache/debian"
if [ -s "$cache/$name.tar" ]; then
  echo "ok    $name.tar already assembled"
else
  # Fetches $2 into $1 unless a file there already has the SHA-256 $3; checks it either way.
  fetch() {
    local file="$1" url="$2" sha="$3"
    if ! { [ -f "$file" ] && echo "$sha  $file" | sha256sum -c --quiet - >/dev/null 2>&1; }; then
      curl -fsSL --retry 3 --proto '=https' "$url" -o "$file.part" || return 1
      mv "$file.part" "$file"
    fi
    echo "$sha  $file" | sha256sum -c --quiet - || { rm -f "$file"; die "$file does not match its SHA-256"; }
  }
  # The pool keeps only the current versions; snapshot.debian.org keeps every file by its SHA-1.
  fetch_debian() {
    local file="$1" pool="$2" sha256="$3" sha1="$4"
    fetch "$file" "https://deb.debian.org/debian/$pool" "$sha256" 2>/dev/null \
      || fetch "$file" "https://snapshot.debian.org/file/$sha1" "$sha256"
  }

  tree="$cache/tree/$name"
  rm -rf "$cache/tree"
  mkdir -p "$tree/upstream" "$tree/debian"
  readme="$tree/README.txt"
  {
    printf 'Monge3D: sources of the third-party components it redistributes\n'
    printf '===============================================================\n\n'
    printf 'The source of Monge3D itself is at https://monge3d.org/source.\n\n'
    printf 'upstream/: the archives Monge3D builds its engine from, as pinned with their\n'
    printf 'SHA-256 in scripts/windows/deps.lock, unmodified. Open CASCADE is built with the\n'
    printf 'patches of occt-patches/; the build scripts (scripts/in-container/occt.sh,\n'
    printf 'netgen.sh, scripts/windows/build-engine.sh) are part of the Monge3D source.\n\n'
  } >"$readme"
  while read -r component version file sha url; do
    fetch "$cache/upstream/$file" "$url" "$sha"
    ln "$cache/upstream/$file" "$tree/upstream/$file" 2>/dev/null || cp "$cache/upstream/$file" "$tree/upstream/$file"
    printf '  %-12s %-10s %s\n               %s\n' "$component" "$version" "upstream/$file" "$url" >>"$readme"
  done < <(engine_pins)
  cp -r "$repo/scripts/occt-patches" "$tree/occt-patches"

  {
    printf '\ndebian/: the Debian 12 source packages of the libraries the Linux package\n'
    printf 'carries in /opt/monge3d/resources/app/engine/lib, at the versions it carries,\n'
    printf 'from https://deb.debian.org/debian (or https://snapshot.debian.org); unpack one\n'
    printf 'with dpkg-source -x <name>.dsc.\n'
  } >>"$readme"
  while read -r source version dsc_sha256 dsc_sha1 pool; do
    dir="$tree/debian/$source"
    mkdir -p "$dir"
    dsc="$cache/debian/${pool##*/}"
    fetch_debian "$dsc" "$pool" "$dsc_sha256" "$dsc_sha1"
    cp "$dsc" "$dir/"
    printf '  %-12s %s\n' "$source" "$version" >>"$readme"
    # The files a .dsc lists, under Checksums-Sha256 and Checksums-Sha1: "<hash> <size> <name>".
    while read -r sha256 _ file; do
      sha1="$(awk -v f="$file" '/^Checksums-Sha1:/ { on = 1; next } /^[^ ]/ { on = 0 } on && $3 == f { print $1 }' "$dsc")"
      [ -n "$sha1" ] || die "$file has no SHA-1 in $dsc"
      fetch_debian "$cache/debian/$file" "${pool%/*}/$file" "$sha256" "$sha1"
      cp "$cache/debian/$file" "$dir/"
    done < <(awk '/^Checksums-Sha256:/ { on = 1; next } /^[^ ]/ { on = 0 } on && NF == 3' "$dsc")
  done < <(debian_pins)

  cat >>"$readme" <<EOF

Licences
--------
  Open CASCADE Technology  LGPL-2.1-only WITH OCCT-exception-1.0  https://dev.opencascade.org
  Netgen                   LGPL-2.1-only                          https://ngsolve.org
  SolveSpace (libslvs)     GPL-3.0-or-later                       https://solvespace.com
  SuiteSparse              CHOLMOD LGPL-2.1-or-later and GPL-2.0-or-later, the rest BSD-3-Clause;
                           METIS Apache-2.0                       https://github.com/DrTimothyAldenDavis/SuiteSparse
  METIS                    Apache-2.0                             https://github.com/KarypisLab/METIS
  Eigen                    MPL-2.0                                https://eigen.tuxfamily.org
  mimalloc                 MIT                                    https://github.com/microsoft/mimalloc
  JSON for Modern C++      MIT                                    https://github.com/nlohmann/json
  zlib                     Zlib                                   https://zlib.net
  AMGCL                    MIT                                    https://github.com/ddemidov/amgcl
  OpenBLAS                 BSD-3-Clause                           https://www.openblas.net
Each archive carries its own licence texts; each Debian source package its
debian/copyright.

Not in this archive
-------------------
  Electron $electron, with the Chromium, Node.js and FFmpeg (LGPL-2.1-or-later) it is
  built from, is used unmodified from its official release: its source is at
  https://github.com/electron/electron/tree/v$electron, whose DEPS file pins the
  Chromium and the FFmpeg it builds.
  Pyodide $pyodide (MPL-2.0), with CPython, used unmodified from its npm package:
  https://github.com/pyodide/pyodide/tree/$pyodide.
EOF
  # The same inputs give the same bytes.
  tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C "$cache/tree" -cf "$cache/$name.tar.part" "$name"
  mv "$cache/$name.tar.part" "$cache/$name.tar"
  rm -rf "$cache/tree"
fi
find "$out" -maxdepth 1 -name 'monge3d-third-party-sources-*.tar' ! -name "$name.tar" -delete
cp "$cache/$name.tar" "$out/$name.tar"
echo "ok    $name.tar ($(du -h "$out/$name.tar" | cut -f1))"
tar -tvf "$out/$name.tar" | awk '$3 > 0 { printf "      %10d  %s\n", $3, $6 }'
