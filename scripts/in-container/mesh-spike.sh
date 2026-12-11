#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
set -uo pipefail
. "$(dirname "$0")/common.sh"

# A build directory of its own: the dev and asan trees are shared between checkouts.
build_dir="${MESH_SPIKE_BUILD_DIR:-/work/build/mesh-spike}"
corpus_dir="$build_dir/corpus"
tool="$build_dir/engine/tools/mesh_spike/mesh-spike"

step mesh-spike-configure cmake -S /work -B "$build_dir" -G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF || exit 1
# `--solver [unknowns...]`: each phase of a static solve timed on 1 to N threads, one process per
# size so that a size killed for memory leaves the others (decision 364). Never a verdict.
if [ "${1:-}" = --solver ]; then
  shift
  # `--solver --variants [unknowns...]`: the preconditioners compared instead, on the allowed CPUs.
  extra=()
  if [ "${1:-}" = --variants ]; then extra=(--variants); shift; fi
  [ "$#" -gt 0 ] || set -- 200000 800000 2000000
  step solver-bench-build cmake --build "$build_dir" --target solver_bench || exit 1
  tool="$build_dir/engine/tools/solver_bench/solver-bench"
  { ldd "$tool" | grep -E 'blas|lapack|cholmod|gomp|omp'; "$tool" --probe; } >"$LOG_DIR/solver-bench.txt" 2>&1
  for size in "$@"; do
    "$tool" --unknowns "$size" "${extra[@]}" >>"$LOG_DIR/solver-bench.txt" 2>&1
    echo "solver-bench $size exit $?" >>"$LOG_DIR/solver-bench.txt"
  done
  cat "$LOG_DIR/solver-bench.txt"
  exit 0
fi
# `--parts [dir]`: the test parts of the STEP campaign written with their manifest, into .logs/step-parts by default.
if [ "${1:-}" = --parts ]; then
  step step-parts-build cmake --build "$build_dir" --target step_parts || exit 1
  out="${2:-$LOG_DIR/step-parts}"
  case "$out" in /*) ;; *) out="/work/$out" ;; esac
  mkdir -p "$out" && rm -f "$out"/*.step "$out/manifest.json"
  "$build_dir/engine/tools/step_parts/step-parts" "$out" 2>&1 | grep '^step-parts:' | tee "$LOG_DIR/step-parts.txt"
  exit "${PIPESTATUS[0]}"
fi
# `--import <files>`: the import of each file timed stage by stage in Release, one process per file
# so that each peak memory is its own, then the triangles of its parts. Never a verdict.
if [ "${1:-}" = --import ]; then
  shift
  step import-timing-build cmake --build "$build_dir" --target import_timing || exit 1
  : >"$LOG_DIR/import-timing.txt"
  # `--import --measures|--stats <files | synthetic>`: the time of the volume and area of each solid instead.
  # `--import --stl <cells>`: a closed cube STL of 12 cells^2 triangles imported, drawn, measured and exported.
  # `--import --glued <blocks> <cells> [--ties] [--iterative <setup>]...`: a column of glued cubes solved iteratively.
  # `--import --thread`: a detailed thread cut, stage by stage.
  if [ "${1:-}" = --thread ]; then
    MONGE3D_TIMINGS=1 "$build_dir/engine/tools/import_timing/import-timing" --thread >>"$LOG_DIR/import-timing.txt" 2>&1 || status=1
    set --
  fi
  # `--import --mesh <files>`: every part meshed for a simulation by the engine, on one mesher then on all.
  if [ "${1:-}" = --mesh ]; then
    step mesher-build cmake --build "$build_dir" --target mesher || exit 1
    for threads in 1 0; do
      MONGE3D_MESHER="$build_dir/engine/monge3d-mesher" MONGE3D_MESH_THREADS="$threads" \
        "$build_dir/engine/tools/import_timing/import-timing" "$@" >>"$LOG_DIR/import-timing.txt" 2>&1 || status=1
    done
    set --
  fi
  # `--import --solve <files>`: every part meshed, then solved static, thermal and modal, stage by stage.
  if [ "${1:-}" = --solve ]; then
    step mesher-build cmake --build "$build_dir" --target mesher || exit 1
    ldd "$build_dir/engine/tools/import_timing/import-timing" | grep -E 'blas|lapack|cholmod|gomp' >>"$LOG_DIR/import-timing.txt"
    MONGE3D_MESHER="$build_dir/engine/monge3d-mesher" "$build_dir/engine/tools/import_timing/import-timing" "$@" >>"$LOG_DIR/import-timing.txt" 2>&1 || status=$?
    echo "import-timing exit ${status:-0}" >>"$LOG_DIR/import-timing.txt"
    set --
  fi
  # `--import --convergence <file> <label:size|auto:span>... [K=V...]`: the static timing study at each mesh,
  # one process each, then probes read on every run against the last one, the reference.
  if [ "${1:-}" = --convergence ]; then
    file="$2"
    shift 2
    step mesher-build cmake --build "$build_dir" --target mesher || exit 1
    runs=()
    envs=()
    for a in "$@"; do case "$a" in *=*) envs+=("$a") ;; *) runs+=("$a") ;; esac; done
    mkdir -p "$LOG_DIR/convergence"
    labels=()
    for r in "${runs[@]}"; do
      IFS=: read -r label size span <<<"$r"
      # A label alone takes the run kept from an earlier call on this bench.
      [ -z "$size" ] || rm -f "$LOG_DIR/convergence/$label.txt"
      [ -z "$size" ] || (cd "$LOG_DIR/convergence" && MONGE3D_MESHER="$build_dir/engine/monge3d-mesher" \
        "$build_dir/engine/tools/import_timing/import-timing" --convergence "$label" "$size" "$span" "/work/$file" "${envs[@]}") \
        >>"$LOG_DIR/import-timing.txt" 2>&1 || echo "$label exit $?" >>"$LOG_DIR/import-timing.txt"
      [ -f "$LOG_DIR/convergence/$label.txt" ] && labels+=("$LOG_DIR/convergence/$label.txt")
    done
    if [ "${#labels[@]}" -gt 0 ]; then
      ref="${labels[-1]}"
      "$build_dir/engine/tools/import_timing/import-timing" --probes "$ref" "${labels[@]:0:${#labels[@]}-1}" >>"$LOG_DIR/import-timing.txt" 2>&1 || status=1
    fi
    set --
  fi
  # `--import --stl-session <torus|studs>:<triangles>[:ascii]...`: an STL imported as the page asks, one process each.
  if [ "${1:-}" = --stl-session ]; then
    shift
    for spec in "$@"; do
      "$build_dir/engine/tools/import_timing/import-timing" --stl-session "$spec" >>"$LOG_DIR/import-timing.txt" 2>&1 || echo "$spec exit $?" >>"$LOG_DIR/import-timing.txt"
    done
    set --
  fi
  # `--import --faces <files>`: the faces each part is drawn without, why, and which repair meshes them; one process each.
  if [ "${1:-}" = --faces ]; then
    shift
    for file in "$@"; do
      "$build_dir/engine/tools/import_timing/import-timing" --faces "/work/$file" >>"$LOG_DIR/import-timing.txt" 2>&1 || echo "$file exit $?" >>"$LOG_DIR/import-timing.txt"
    done
    set --
  fi
  # `--import --step-transfer [--profile <count>]... <count>...`: the library's STEP reader switch by switch on
  # assemblies of that many distinct parts, its transfer sampled on the counts profiled (decision 498).
  if [ "${1:-}" = --measures ] || [ "${1:-}" = --stats ] || [ "${1:-}" = --step-transfer ] || [ "${1:-}" = --stl ] || [ "${1:-}" = --glued ]; then
    "$build_dir/engine/tools/import_timing/import-timing" "$@" >>"$LOG_DIR/import-timing.txt" 2>&1 || status=1
    set --
  fi
  for file in "$@"; do
    MONGE3D_TIMINGS=1 "$build_dir/engine/tools/import_timing/import-timing" "$file" >>"$LOG_DIR/import-timing.txt" 2>&1 || status=1
  done
  grep -v '^\*\|^ *[0-9]* % \|Step\|Warning\|^$' "$LOG_DIR/import-timing.txt" | cut -c1-2000
  exit "${status:-0}"
fi
if ! grep -q 'mesh-spike:' "$LOG_DIR/mesh-spike-configure.log"; then
  grep 'mesh-spike skipped' "$LOG_DIR/mesh-spike-configure.log" >&2
  exit 1
fi
grep 'mesh-spike:' "$LOG_DIR/mesh-spike-configure.log"
step mesh-spike-build cmake --build "$build_dir" --target mesh_spike || exit 1

rm -rf "$corpus_dir"
step mesh-spike-generate "$tool" --generate "$corpus_dir" || exit 1
# The generator's own stdout also carries OCCT's transfer chatter, so the corpus is listed from disk.
# `--only` as first argument leaves the corpus and the fixtures out: the given files alone.
if [ "${1:-}" = --only ]; then
  shift
  files=()
else
  mapfile -t files < <(find "$corpus_dir" /work/engine/tests /work/ui/dev -type f \( -iname '*.step' -o -iname '*.stp' \) | sort)
fi
files+=("$@")

# Netgen's progress goes to stderr, kept whole in the log; stdout is the JSON lines.
"$tool" "${files[@]}" >"$LOG_DIR/mesh-spike.jsonl" 2>"$LOG_DIR/mesh-spike.log"
status=$?
"$tool" --summary "$LOG_DIR/mesh-spike.jsonl" | tee "$LOG_DIR/mesh-spike.txt"
exit "$status"
