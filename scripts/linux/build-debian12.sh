#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Runs inside local/monge3d-build-debian12 (docker/Dockerfile.debian12), on a bench, through
# `scripts/remote debian12`. Builds the release engine against Debian 12's libraries, then
# build/deb12/monge3d_<version>-1_amd64.deb with scripts/linux/package, copied into .logs/debian12/,
# which the gate brings back.
set -uo pipefail
. /work/scripts/in-container/common.sh
grep -q '^VERSION_CODENAME=bookworm$' /etc/os-release || { echo "error: not the Debian 12 image" >&2; exit 1; }

# Fresh, so that no probe result cached by an earlier image or find module outlives it.
step configure-debian12 cmake --preset debian12-release --fresh || exit 1
# A package whose engine refuses every solve is no release.
if grep -q 'simulation: no solver\|simulation: no mesher' "$LOG_DIR/configure-debian12.log"; then
  grep 'simulation: no' "$LOG_DIR/configure-debian12.log" >&2
  exit 1
fi
step build-debian12 cmake --build --preset debian12-release --target engine || exit 1
# The mesher target exists only when CMake found Netgen with its Open CASCADE interface.
if ninja -C /work/build/deb12/engine -t targets all | grep -q '^mesher: phony'; then
  step build-mesher-debian12 cmake --build --preset debian12-release --target mesher || exit 1
fi
rm -f /work/build/deb12/monge3d_*_amd64.deb
/work/scripts/linux/package --debian12 /work/build/deb12/engine/engine/monge3d-engine || exit 1
rm -rf "$LOG_DIR/debian12"
mkdir -p "$LOG_DIR/debian12"
cp /work/build/deb12/monge3d_*_amd64.deb "$LOG_DIR/debian12/"
