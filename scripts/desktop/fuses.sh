#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Usage (in the toolchain container): scripts/desktop/fuses.sh <folder>
# Flips the Electron fuses of the executable staged in <folder> (Monge3D.exe or monge3d) with
# @electron/fuses, a byte patch that runs no program of the target platform, then reads them back.
# Called by the packaging scripts after the stage, never by stage.sh itself: packaging/desktop/smoke.mjs
# needs EnableNodeCliInspectArguments, so a --stage-only folder stays unflipped and is the one to smoke.
set -euo pipefail
stage="${1:?folder}"
die() { printf 'error: %s\n' "$1" >&2; exit 1; }
exe="$(find "$stage" -maxdepth 1 -type f \( -name monge3d -o -name Monge3D.exe \) | head -n 1)"
[ -n "$exe" ] || die "no Monge3D executable in $stage"

fuses="/work/ui/node_modules/.bin/electron-fuses"
[ -x "$fuses" ] || die "electron-fuses missing: run pnpm --dir /work/ui install --frozen-lockfile"

# resources/app is a folder, not an asar archive, so OnlyLoadAppFromAsar and the asar integrity
# check stay off: either would refuse to start the program. The page comes from forge3d://app, so
# the extra privileges of file:// pages are never needed.
wanted=(
  RunAsNode=off
  EnableNodeOptionsEnvironmentVariable=off
  EnableNodeCliInspectArguments=off
  EnableCookieEncryption=on
  GrantFileProtocolExtraPrivileges=off
)
"$fuses" write --app "$exe" "${wanted[@]}" >/dev/null
state="$("$fuses" read --app "$exe" | sed 's/\x1b\[[0-9;]*m//g')"
for want in "${wanted[@]}"; do
  name="${want%=*}"
  [ "${want#*=}" = on ] && label=Enabled || label=Disabled
  printf '%s\n' "$state" | grep -q "^ *$name is $label\$" || die "fuse $name is not $label in $exe"
done
echo "ok    fuses flipped in $(basename "$exe")"
