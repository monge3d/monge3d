#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The STEP campaign (engine/tools/campaign): the Release engine, mesher and step-parts built, then every file of
# .corpus/ (manifest, generated/ made afresh) and of local-step/ imported, drawn, meshed and solved through the
# protocol, one engine process each. Arguments go to run.mjs (`--only <regex>`, `--file-timeout <s>`).
# Writes .logs/campaign/results.{jsonl,md,json}. Never a verdict: it exits 0 once the run is done.
# `--dm` first runs the direct-modeling campaign instead (dm.mjs: `--only`, `--op-timeout <s>`,
# `--file-budget <s>`, `--bodies <n>`, `--ops <regex>`), into .logs/campaign-dm/. `--seq` runs the sequence
# campaign (seq.mjs: `--seeds <n>`, `--steps <min>-<max>`, `--sample <n>`, `--budget <s>`, `--replay <file,dir,...> [--timings]`), into .logs/campaign-seq/.
# `--sim` runs the simulation accuracy campaign instead (sim.mjs: `--only`, `--levels`, `--case-timeout <s>`),
# into .logs/campaign-sim/: it builds its parts by features and needs neither the corpus nor step-parts.
# `--roundtrip` runs the round-trip campaign (roundtrip.mjs: `--only`, `--formats <regex>`, `--op-timeout`, `--file-budget`), into .logs/campaign-rt/.
# `--features` runs the feature campaign (feat.mjs, the options of dm.mjs) into .logs/campaign-feat/.
# `--sketch` runs the sketch solver campaign (sketch.mjs: `--seeds`, `--sample`, `--budget`, `--replay`) into
# .logs/campaign-sketch/, `--history` the history campaign (history.mjs: `--seeds`, `--steps`, `--sample`,
# `--budget`, `--replay`) into .logs/campaign-history/.
# `--large` runs the large-assembly campaign (large.mjs: `--only`, `--series`, `--stage-timeout`, `--budget`, `--fresh`)
# into .logs/campaign-large/: it builds its assemblies itself and reads .corpus/large/public; a run goes on where the last stopped.
# `--occt <version>` before the rest builds Open CASCADE <version> from source (occt.sh) and the Release engine
# against it, then runs the campaign at once with both engines on the same files, the system one into
# .logs/<out>/ and the trial one into .logs/<out>-occt-<version>/ (decision 487); `--and <mode> <args>` adds another
# campaign alongside. `--ctest`, alone or among them, runs the engine's tests against it, built on two jobs so that
# the campaigns keep their memory. Netgen links the image's Open CASCADE: the trial build has no mesher. The trial
# toolkits find each other through their run path, so the image's engine never loads them.
# `--e2e` runs the end-to-end campaign on one file (e2e.mjs: `--file`, `--label`, `--groups`, `--stage-timeout`, `--parts`)
# into .logs/campaign-e2e/: what a user does with the file, from its import to its export read back.
# `--drawing` runs the drawing campaign (drawing.mjs: `--only`, `--stage-timeout <s>`, `--file-budget <s>`) into .logs/campaign-drawing/.
set -uo pipefail
. "$(dirname "$0")/common.sh"

build_dir="${CAMPAIGN_BUILD_DIR:-/work/build/campaign}"
corpus="${CAMPAIGN_CORPUS:-/work/.corpus}"

occt=""
if [ "${1:-}" = --occt ]; then
  occt="$2"; shift 2
  # The simulation and large-assembly campaigns run one engine only.
  case "${1:-}" in --sim|--large|--e2e) echo "campaign: --occt does not combine with $1" >&2; exit 2 ;; esac
  trial_dir="/work/build/campaign-occt-$occt"
  trial_cmake=(-G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_PREFIX_PATH="/work/build/occt-$occt" -DCMAKE_DISABLE_FIND_PACKAGE_Netgen=ON)
  step occt-build "$(dirname "$0")/occt.sh" "$occt" || exit 1
  tail -n 1 "$LOG_DIR/occt-build.log"
  trial_tests() {
    step occt-tests-configure cmake -S /work -B "$trial_dir-tests" "${trial_cmake[@]}" -DBUILD_TESTING=ON || return 1
    step occt-tests-build nice cmake --build "$trial_dir-tests" -j 2 -- -k 0 || return 1
    ctest --test-dir "$trial_dir-tests" -j 2 --timeout 900 --output-on-failure >"$LOG_DIR/occt-tests.log" 2>&1
    grep -E 'tests passed|tests failed|\*\*\*|Failed|Exception|Timeout' "$LOG_DIR/occt-tests.log" | tail -n 60
  }
  if [ "${1:-}" = --ctest ] && [ $# -eq 1 ]; then trial_tests; exit 0; fi
  step occt-engine-configure cmake -S /work -B "$trial_dir" "${trial_cmake[@]}" -DBUILD_TESTING=OFF || exit 1
  step occt-engine-build cmake --build "$trial_dir" --target engine || exit 1
fi
step campaign-configure cmake -S /work -B "$build_dir" -G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF || exit 1
if [ "${1:-}" = --sim ]; then
  shift
  step campaign-build cmake --build "$build_dir" --target engine mesher || exit 1
  mkdir -p "$LOG_DIR/campaign-sim"
  node /work/engine/tools/campaign/sim.mjs --engine "$build_dir/engine/monge3d-engine" --mesher "$build_dir/engine/monge3d-mesher" \
    --out "$LOG_DIR/campaign-sim" "$@" 2>"$LOG_DIR/campaign-sim.log" | tee "$LOG_DIR/campaign-sim/progress.txt"
  exit 0
fi
if [ "${1:-}" = --e2e ]; then
  shift
  step campaign-build cmake --build "$build_dir" --target engine mesher || exit 1
  mkdir -p "$LOG_DIR/campaign-e2e"
  node /work/engine/tools/campaign/e2e.mjs --engine "$build_dir/engine/monge3d-engine" --mesher "$build_dir/engine/monge3d-mesher" \
    --out "$LOG_DIR/campaign-e2e" "$@" 2>"$LOG_DIR/campaign-e2e.log" | tee -a "$LOG_DIR/campaign-e2e/progress.txt"
  exit 0
fi
if [ "${1:-}" = --large ]; then
  shift
  step campaign-build cmake --build "$build_dir" --target engine mesher || exit 1
  mkdir -p "$LOG_DIR/campaign-large"
  node /work/engine/tools/campaign/large.mjs --engine "$build_dir/engine/monge3d-engine" --mesher "$build_dir/engine/monge3d-mesher" \
    --corpus "$corpus" --out "$LOG_DIR/campaign-large" "$@" 2>"$LOG_DIR/campaign-large.log" | tee -a "$LOG_DIR/campaign-large/progress.txt"
  exit 0
fi
step campaign-build cmake --build "$build_dir" --target engine mesher step_parts || exit 1
# The generated parts are made again by this engine at each run: they follow its exporter.
mkdir -p "$corpus/generated" && rm -f "$corpus/generated"/*.step "$corpus/generated/manifest.json"
"$build_dir/engine/tools/step_parts/step-parts" "$corpus/generated" 2>&1 | grep '^step-parts:' | tail -n 3 >"$LOG_DIR/campaign-parts.txt"
# The cache comes with the worktree (fetched where 7z exists); here it is only checked, never fetched.
python3 -I /work/engine/tools/campaign/fetch.py --check --cache "$corpus" | tail -n 3
# Sets tool and out from a mode; returns 1 when the word is no mode.
mode() {
  case "$1" in
    --dm) tool=dm.mjs out=campaign-dm ;;
    --seq) tool=seq.mjs out=campaign-seq ;;
    --roundtrip) tool=roundtrip.mjs out=campaign-rt ;;
    --features) tool=feat.mjs out=campaign-feat ;;
    --sketch) tool=sketch.mjs out=campaign-sketch ;;
    --history) tool=history.mjs out=campaign-history ;;
    --drawing) tool=drawing.mjs out=campaign-drawing ;;
    *) tool=run.mjs out=campaign; return 1 ;;
  esac
}
run_tool() {
  local tool="$1" engine="$2" out="$3"
  shift 3
  mkdir -p "$LOG_DIR/$out"
  node /work/engine/tools/campaign/$tool --engine "$engine" --mesher "$build_dir/engine/monge3d-mesher" \
    --corpus "$corpus" --local /work/local-step --out "$LOG_DIR/$out" "$@" 2>"$LOG_DIR/$out.log" \
    | tee "$LOG_DIR/$out/progress.txt" | grep -v '^[0-9]*/[0-9]* '
}
if [ -z "$occt" ]; then
  mode "${1:-}" && shift
  run_tool "$tool" "$build_dir/engine/monge3d-engine" "$out" "$@"
  exit 0
fi
# With --occt, `--and <mode> <args>` runs a further campaign alongside, so that one bench run measures several.
while [ $# -gt 0 ]; do
  if [ "$1" = --ctest ]; then
    shift; [ "${1:-}" = --and ] && shift
    trial_tests &
    continue
  fi
  mode "$1" && shift
  args=()
  while [ $# -gt 0 ] && [ "$1" != --and ]; do args+=("$1"); shift; done
  [ $# -gt 0 ] && shift
  run_tool "$tool" "$build_dir/engine/monge3d-engine" "$out" "${args[@]}" | sed "s/^/$out system: /" &
  run_tool "$tool" "$trial_dir/engine/monge3d-engine" "$out-occt-$occt" "${args[@]}" | sed "s/^/$out occt $occt: /" &
done
wait
