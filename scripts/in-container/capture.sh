#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
set -uo pipefail
. "$(dirname "$0")/common.sh"

# Usage: capture.sh [--pinned] <scenario> | --all [--jobs N]
# With --pinned the scenario runs against the engine binary last saved by
# "capture.sh --pin" instead of the working tree's, so that the interface can be
# worked on while the engine does not compile.
pinned=/work/build/pinned/monge3d-engine
case "${1:-}" in
  --pin)
    "$(dirname "$0")/build.sh" dev || exit 1
    # The engine runs the mesher found beside itself: without it every body fails to mesh.
    mkdir -p "$(dirname "$pinned")" && cp /work/build/dev/engine/monge3d-engine "$pinned" \
      && cp /work/build/dev/engine/monge3d-mesher "$(dirname "$pinned")/" && echo "pinned $pinned"
    exit ;;
  --pinned)
    shift
    [ -x "$pinned" ] || { echo "no pinned engine: run capture --pin first" >&2; exit 1; }
    export ENGINE_BIN="$pinned" ;;
  *)
    "$(dirname "$0")/build.sh" dev || exit 1
    export ENGINE_BIN=/work/build/dev/engine/monge3d-engine ;;
esac
step ui-install ui_install || exit 1
cd /work/ui && node dev/capture.js "$@"
