#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Runs inside the build-windows container. Downloads each source of deps.lock
# into a new, empty directory of its own under /work/build/win/src/<name> and
# checks it against its SHA-256. An archive already there and matching is kept.
# A line whose checksum is "-" is refused: the hash is printed for review and
# must be written into deps.lock before the build goes on.
set -euo pipefail
lock="$(dirname "$0")/deps.lock"
base=/work/build/win/src
mkdir -p "$base"
missing=0
while read -r name version file sha url; do
  case "$name" in ''|'#'*|*=*) continue ;; esac
  dir="$base/$name"
  if [ "$sha" != "-" ] && [ -f "$dir/$file" ] && echo "$sha  $dir/$file" | sha256sum -c --quiet - 2>/dev/null; then
    continue
  fi
  rm -rf "$dir"
  mkdir "$dir"
  curl -fsSL --retry 3 "$url" -o "$dir/$file"
  if [ "$sha" = "-" ]; then
    printf 'unpinned %s %s: %s\n' "$name" "$version" "$(sha256sum "$dir/$file" | cut -d' ' -f1)"
    missing=1
    continue
  fi
  echo "$sha  $dir/$file" | sha256sum -c - || { echo "checksum mismatch for $name" >&2; exit 1; }
done < "$lock"
[ "$missing" -eq 0 ] || { echo "pin the checksums above in deps.lock" >&2; exit 1; }
echo "sources: all checksums verified"
