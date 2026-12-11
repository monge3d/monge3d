#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Usage: scripts/purge-project.sh [--dry-run] [--delete-files]
#
# Removes every Docker resource that belongs to this project and nothing else.
# Resources are selected by the Compose project label and by the image label;
# no prune command is ever run. Without --delete-files the working tree is kept.
#
# What this script cannot remove is listed in docs/DEV_ENV.md.
set -euo pipefail
. "$(dirname "$0")/lib.sh"

# COMPOSE_PROJECT_NAME lets the procedure be rehearsed on a throwaway copy of the
# project without touching the real one.
project="${COMPOSE_PROJECT_NAME:-$PROJECT_SLUG}"
image="${PURGE_IMAGE:-$PROJECT_IMAGE}"
dry_run=0
delete_files=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry_run=1 ;;
    --delete-files) delete_files=1 ;;
    *) die "unknown option: $arg" 2 ;;
  esac
done

case "$project" in
  "$PROJECT_SLUG" | "$PROJECT_SLUG"-*) ;;
  *) die "refusing to purge a project that is not named $PROJECT_SLUG or $PROJECT_SLUG-*: $project" 2 ;;
esac

label="label=com.docker.compose.project=$project"
containers() { docker ps -aq --filter "$label"; }
volumes() { docker volume ls -q --filter "$label"; }
networks() { docker network ls -q --filter "$label"; }
images() {
  # An image is only ours if it carries the project label; a foreign image must
  # not be removed on the strength of its name. The tag is removed, not the id,
  # so content shared with another tag survives.
  docker image inspect "$image" --format '{{index .Config.Labels "org.monge3d.project"}}' 2>/dev/null \
    | grep -qx "$PROJECT_SLUG" && echo "$image" || true
}

show() {
  echo "Compose project: $project"
  echo "Containers:"; docker ps -a --filter "$label" --format '  {{.Names}}  ({{.Image}}, {{.State}})'
  echo "Volumes:";    docker volume ls --filter "$label" --format '  {{.Name}}'
  echo "Networks:";   docker network ls --filter "$label" --format '  {{.Name}}'
  echo "Images:";     for ref in $(images); do docker image inspect "$ref" --format "  $ref  {{.Id}}"; done
}

show
if [ "$dry_run" -eq 1 ]; then
  echo "Dry run: nothing was removed."
  exit 0
fi

printf '\nType the project name (%s) to remove the resources listed above: ' "$project"
read -r answer
[ "$answer" = "$project" ] || die "confirmation did not match; nothing was removed"

ids="$(containers)"; [ -z "$ids" ] || docker rm -f $ids >/dev/null
ids="$(volumes)";    [ -z "$ids" ] || docker volume rm $ids >/dev/null
# A reverse proxy from outside the project may have been attached to its network;
# only that attachment is undone, the foreign container itself is left alone.
for net in $(networks); do
  for attached in $(docker network inspect "$net" --format '{{range .Containers}}{{.Name}} {{end}}'); do
    docker network disconnect -f "$net" "$attached"
  done
done
ids="$(networks)";   [ -z "$ids" ] || docker network rm $ids >/dev/null
ids="$(images)";     [ -z "$ids" ] || docker image rm $ids >/dev/null

leftovers="$(containers; volumes; networks; images)"
if [ -n "$leftovers" ]; then
  show
  die "some resources are still present"
fi
echo "No Docker resource of project $project remains."

if [ "$delete_files" -eq 1 ]; then
  # Deleting a directory is only attempted on a path that is unmistakably this
  # project: a compose.yaml declaring the slug, below the caller's home, and not
  # the home itself.
  target="$(realpath "$REPO_ROOT")"
  home="$(realpath "$HOME")"
  grep -qx "name: $PROJECT_SLUG" "$target/compose.yaml" || die "$target does not look like this project"
  case "$target" in
    "$home"/?*) ;;
    *) die "refusing to delete a directory outside $home: $target" ;;
  esac
  printf 'Type the full path to delete it permanently (%s): ' "$target"
  read -r answer
  [ "$answer" = "$target" ] || die "path did not match; the directory was kept"
  rm -rf -- "$target"
  echo "Removed $target."
else
  echo "Kept on disk (remove by hand if wanted): $REPO_ROOT"
fi
echo "Not covered: shared build cache layers, Docker daemon logs, backups. See docs/DEV_ENV.md."
