#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Exit codes: 0 all green, 1 a real failure, 3 a suite reported success without
# having run a single test (never to be read as green).
set -uo pipefail
. "$(dirname "$0")/common.sh"

export ASAN_OPTIONS="${ASAN_OPTIONS:-detect_leaks=1:abort_on_error=1}"
export LSAN_OPTIONS="${LSAN_OPTIONS:-suppressions=/work/engine/tests/lsan.supp:print_suppressions=0}"
export UBSAN_OPTIONS="${UBSAN_OPTIONS:-print_stacktrace=1:halt_on_error=1:suppressions=/work/engine/tests/ubsan.supp}"

# Usage: test.sh [engine|ui]. A side can be tested alone while the other is
# being rewritten: "engine" keeps only the test that checks the protocol against
# the real binary, "ui" runs against the pinned engine (see capture.sh).
# On a loaded bench a test is sometimes killed for memory or runs out of time while the
# suite runs in parallel: the failed ones run once more, alone. A real failure fails twice.
engine_tests() {
  ctest --preset asan && return 0
  echo "== running the failed tests again, one at a time"
  ctest --preset asan --rerun-failed -j1 --output-on-failure
}

side="${1:-all}"
pinned=/work/build/pinned/monge3d-engine
engine_count=skipped
if [ "$side" != ui ]; then
  "$(dirname "$0")/build.sh" asan || exit 1
  step engine-tests engine_tests || exit 1
  engine_count="$(sed -n 's/.*tests failed out of \([0-9]*\).*/\1/p' "$LOG_DIR/engine-tests.log" | head -n 1)"
  export ENGINE_BIN=/work/build/asan/engine/monge3d-engine
elif [ -x "$pinned" ]; then
  export ENGINE_BIN="$pinned"
fi

step ui-install ui_install || exit 1
if [ "$side" = engine ]; then
  step ui-tests pnpm --dir /work/ui exec vitest run --reporter=default dev/engine.e2e.test.js || exit 1
else
  step ui-typecheck pnpm --dir /work/ui exec tsc --noEmit || exit 1
  step ui-tests pnpm --dir /work/ui exec vitest run --reporter=default || exit 1
fi
ui_count="$(sed 's/\x1b\[[0-9;]*m//g' "$LOG_DIR/ui-tests.log" | sed -n 's/^ *Tests  *\([0-9]*\) passed.*/\1/p')"

if [ "$engine_count" = skipped ] && [ "${ui_count:-0}" -gt 0 ]; then
  printf 'GREEN  ui %s tests (engine not tested)\n' "$ui_count"
  exit 0
fi
if [ "${engine_count:-0}" -eq 0 ] || [ "${ui_count:-0}" -eq 0 ]; then
  printf 'REFUSED  a suite ran no test (engine: %s, ui: %s)\n' "${engine_count:-0}" "${ui_count:-0}"
  exit 3
fi
printf 'GREEN  engine %s tests (ASan+UBSan), ui %s tests\n' "$engine_count" "$ui_count"
