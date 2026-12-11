#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
set -uo pipefail
. "$(dirname "$0")/common.sh"

# Usage: lint.sh [engine|ui]
#        lint.sh --changed <file>...   only what the given files touch (scripts/remote lists them)
# --changed analyses the changed engine sources, and the sources that include a changed engine
# header by its name; ESLint and REUSE see the changed files only; the type check stays whole,
# since a change reaches files it does not name. The full lint before a release is the plain one.
side="${1:-all}"
changed=()
changed_mode=0
if [ "$side" = --changed ]; then
  shift
  side=all
  changed_mode=1
  for f in "$@"; do [ -e "/work/$f" ] && changed+=("$f"); done
  echo "lint: ${#changed[@]} changed files"
fi
status=0
# Comment hygiene reads source text only: no build needed, so it runs first.
if [ "$changed_mode" = 1 ]; then
  step comments python3 "$(dirname "$0")/comment-lint.py" --root /work --changed "${changed[@]}" || status=1
else
  step comments python3 "$(dirname "$0")/comment-lint.py" --root /work || status=1
  grep -h '^comment density' "$LOG_DIR/comments.log"
fi
if [ "$side" != ui ]; then
  if [ "$changed_mode" = 1 ]; then
    declare -A pick=()
    for f in "${changed[@]}"; do
      case "$f" in
        engine/*.cpp) pick["/work/$f"]=1 ;;
        engine/*.hpp|engine/*.h)
          while IFS= read -r user; do pick["$user"]=1; done \
            < <(grep -rlF --include='*.cpp' "$(basename "$f")\"" /work/engine) ;;
      esac
    done
    sources=("${!pick[@]}")
  else
    mapfile -t sources < <(find /work/engine -name '*.cpp')
  fi
  if [ "${#sources[@]}" -gt 0 ]; then
    "$(dirname "$0")/build.sh" dev || exit 1
    # One file per process, several at a time: the analysis of a large file takes minutes.
    # At most 6 at once: eight in a 9 GB job container were killed for memory.
    tidy_jobs="${CMAKE_BUILD_PARALLEL_LEVEL:-2}"; [ "$tidy_jobs" -gt 6 ] && tidy_jobs=6
    # clang-tidy's resource headers lack omp.h (no libomp here): GCC's, searched after clang's own,
    # serve the sources built with -fopenmp. Its `__malloc__(deallocator, n)` attribute is GCC's
    # alone; the macro turns it into the plain `__malloc__` clang reads.
    omp_dir="$(dirname "$(g++ -print-file-name=include/omp.h)")"
    # Open CASCADE 8.0 counts handle references with inline atomics the analyzer cannot follow:
    # it assumes every release may reach zero, so two handles on one object read as a double
    # free ending in `Standard_Transient`'s operator delete. That one report is excused when it
    # is the only error of a file; any other error, or a failure without one, still fails.
    tidy_one() {
      local out rc
      out="$(clang-tidy -p /work/build/dev --quiet "--extra-arg=-idirafter$omp_dir" \
        '--extra-arg=-D__malloc__(...)=__malloc__' "$1" 2>&1)"
      rc=$?
      printf '%s\n' "$out"
      [ "$rc" = 0 ] && return 0
      local errors other
      errors="$(printf '%s\n' "$out" | grep -E '^[^ :]+:[0-9]+:[0-9]+: error: ')"
      other="$(printf '%s\n' "$errors" | grep -vE '/opencascade/Standard_Transient\.hxx:[0-9]+:[0-9]+: error: Use of memory after it is freed \[clang-analyzer-cplusplus\.NewDelete')"
      if [ -n "$errors" ] && [ -z "$other" ]; then
        echo "excused: handle reference count read as a double free in $1"
        return 0
      fi
      return 1
    }
    export -f tidy_one
    export omp_dir
    tidy() {
      printf '%s\0' "${sources[@]}" | xargs -0 -n 1 -P "$tidy_jobs" bash -c 'tidy_one "$1"' _
    }
    step engine-tidy tidy || status=1
  fi
fi
if [ "$side" != engine ]; then
  step ui-install ui_install || exit 1
  step ui-typecheck pnpm --dir /work/ui exec tsc --noEmit || status=1
  if [ "$changed_mode" = 1 ]; then
    ui_changed=()
    for f in "${changed[@]}"; do
      case "$f" in ui/*.ts|ui/*.tsx|ui/*.js|ui/*.mjs|ui/*.cjs) ui_changed+=("${f#ui/}") ;; esac
    done
    if [ "${#ui_changed[@]}" -gt 0 ]; then
      step ui-eslint pnpm --dir /work/ui exec eslint "${ui_changed[@]}" || status=1
    fi
    case " ${changed[*]} " in
      *" ui/package.json "*|*" ui/pnpm-lock.yaml "*) step licenses "$(dirname "$0")/licenses.sh" || status=1 ;;
    esac
  else
    step ui-eslint pnpm --dir /work/ui exec eslint . || status=1
    step licenses "$(dirname "$0")/licenses.sh" || status=1
  fi
fi
# `reuse lint` walks into the dependency volume mounted under ui/, so the check is
# given the exact list of files that belong to the repository instead.
# A file deleted but not yet committed is still listed by git: only what exists is checked.
reuse_files() {
  if [ "$changed_mode" = 1 ]; then
    [ "${#changed[@]}" -gt 0 ] || return 0
    (cd /work && printf '%s\0' "${changed[@]}" | xargs -0 reuse lint-file)
    return
  fi
  cd /work && git ls-files -co --exclude-standard -z \
    | while IFS= read -r -d '' file; do [ -e "$file" ] && printf '%s\0' "$file"; done \
    | xargs -0 reuse lint-file
}
step reuse reuse_files || status=1
exit "$status"
