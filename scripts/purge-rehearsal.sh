#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Usage: scripts/purge-rehearsal.sh
#
# Proves that scripts/purge-project.sh removes a project completely and touches
# nothing else, without destroying the real environment: a throwaway copy of the
# project is brought up under another name, purged, and the Docker inventory is
# compared before and after.
set -euo pipefail
. "$(dirname "$0")/lib.sh"

rehearsal="$PROJECT_SLUG-purgetest"
copy="$(mktemp -d)/$rehearsal"
trap 'rm -rf "$(dirname "$copy")"' EXIT

inventory() {
  docker ps -a --format 'container {{.Names}} {{.Image}} {{.State}}'
  docker volume ls --format 'volume {{.Name}}'
  docker network ls --format 'network {{.Name}}'
  docker image ls --format 'image {{.Repository}}:{{.Tag}} {{.ID}}'
}

before="$(inventory | sort)"

mkdir -p "$copy"
git -C "$REPO_ROOT" ls-files -co --exclude-standard -z | (cd "$REPO_ROOT" && xargs -0 cp --parents -t "$copy")
sed -i "s#image: $PROJECT_IMAGE#image: local/$rehearsal-build:latest#" "$copy/compose.yaml"
mkdir -p "$copy/build" "$copy/ui/node_modules"

export COMPOSE_PROJECT_NAME="$rehearsal"
export PURGE_IMAGE="local/$rehearsal-build:latest"
compose_copy() { docker compose --project-directory "$copy" -f "$copy/compose.yaml" --profile oneshot "$@"; }
compose_copy build -q build
compose_copy run -d build sleep 600 >/dev/null

echo "--- rehearsal project is up ---"
"$copy/scripts/purge-project.sh" --dry-run
echo "--- purging ---"
printf '%s\n' "$rehearsal" | "$copy/scripts/purge-project.sh"

after="$(inventory | sort)"
if [ "$before" = "$after" ]; then
  echo "REHEARSAL PASSED: the Docker inventory is identical before and after."
else
  echo "REHEARSAL FAILED: the inventory changed:"
  diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") || true
  exit 1
fi
