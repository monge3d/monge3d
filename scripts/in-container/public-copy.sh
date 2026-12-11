#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Usage (in the toolchain container, from scripts/public-copy): public-copy.sh <sha256 of the git-filter-repo release>
# Replaces main of /staging/source.git by its first-parent line from the public root, filters it by
# scripts/public-copy.rules, fetches the result into the empty bare repository /out, checks the
# whole of it and prints the report.
# Decision 645.
set -euo pipefail
sha="${1:?SHA-256 of the git-filter-repo release}"
archive="$(echo /staging/git-filter-repo-*.tar.xz)"
echo "$sha  $archive" | sha256sum -c --quiet - || { echo "public-copy: $archive does not match its SHA-256" >&2; exit 1; }
dir="${archive%.tar.xz}"
tar -xJf "$archive" -C /staging --no-same-owner "$(basename "$dir")/git-filter-repo"

rules=/work/scripts/public-copy.rules
here="$(dirname "$0")"
python3 -I "$here/public-copy.py" linearize "$rules" /staging/source.git
python3 -I "$here/public-copy.py" filter "$dir/git-filter-repo" "$rules" /staging/source.git

# A second repository holds only what the rewrite produced: no original object, no map of old
# to new commits, no reflog.
git init -q --bare -b main /out
git -C /out fetch -q --no-tags /staging/source.git main:main
git -C /out gc -q --aggressive --prune=now

status=0
python3 -I "$here/public-copy.py" verify "$rules" /out || status=1
git -C /out show main:scripts/remote | bash -n || { echo "public-copy: scripts/remote of the tip does not parse" >&2; status=1; }

echo "public-copy: main $(git -C /out rev-parse main), $(git -C /out rev-list --count main) commits, $(du -sh /out | cut -f1) on disk"
exit "$status"
