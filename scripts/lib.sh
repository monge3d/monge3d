# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Sourced by the other scripts. The project slug is defined here and in
# compose.yaml, nowhere else on the shell side.

PROJECT_SLUG=monge3d
PROJECT_IMAGE=local/monge3d-build:occt-8.0.1
PROJECT_IMAGE_LABEL=org.monge3d.project=monge3d
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

die() { printf 'error: %s\n' "$1" >&2; exit "${2:-1}"; }

compose_cmd() { docker compose --project-directory "$REPO_ROOT" -f "$REPO_ROOT/compose.yaml" "$@"; }

# Docker creates missing mount points as root inside a bind mount; creating them
# first keeps the working tree owned by the caller.
ensure_mountpoints() { mkdir -p "$REPO_ROOT/build" "$REPO_ROOT/ui/node_modules" "$REPO_ROOT/.logs"; }

# Serialises heavy work behind a host-wide lock when MONGE3D_BUILD_LOCK names a
# file in an existing directory. Without it the command simply runs.
with_lock() {
  local lock="${MONGE3D_BUILD_LOCK:-}"
  if [ -z "$lock" ] || [ ! -d "$(dirname "$lock")" ]; then
    "$@"
    return
  fi
  (
    flock -w "${MONGE3D_LOCK_WAIT:-2700}" 9 || die "another build holds $lock" 4
    "$@"
  ) 9>>"$lock"
}

run_build() { ensure_mountpoints; with_lock compose_cmd --profile oneshot run --rm -T build "$@"; }
