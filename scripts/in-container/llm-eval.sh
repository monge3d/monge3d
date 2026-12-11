#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The Assistant's evaluation (ui/dev/llmEval): the pinned engine, else the dev engine built, then each case of MONGE3D_LLM_CASES (those of tier MONGE3D_LLM_TIER, 1, 2, 3 or all, the first by default,
# when empty) run against MONGE3D_LLM_URL (MONGE3D_LLM_MODEL, else the first model it lists), or the scripted model with MONGE3D_LLM_FAKE=1. Writes
# .logs/llm-eval/<time>-<case>.json and <time>-summary.txt. Never a verdict: a low score exits 0.
set -uo pipefail
. "$(dirname "$0")/common.sh"

export MONGE3D_LLM_EVAL=1 ENGINE_BIN=/work/build/pinned/monge3d-engine
if [ ! -x "$ENGINE_BIN" ]; then
  "$(dirname "$0")/build.sh" dev || exit 1
  ENGINE_BIN=/work/build/dev/engine/monge3d-engine
fi
step ui-install ui_install || exit 1
if [ "${MONGE3D_LLM_FAKE:-0}" != 1 ] && [ -z "${MONGE3D_LLM_MODEL:-}" ]; then
  MONGE3D_LLM_MODEL=$(curl -fsS -m 60 ${MONGE3D_LLM_SOCKET:+--unix-socket "$MONGE3D_LLM_SOCKET"} "${MONGE3D_LLM_URL%/}/v1/models" \
    | node -e 'let t = ""; process.stdin.on("data", (c) => (t += c)).on("end", () => console.log(JSON.parse(t).data[0].id))') \
    || { echo "llm-eval: ${MONGE3D_LLM_URL:-no endpoint} lists no model" >&2; exit 1; }
  export MONGE3D_LLM_MODEL
fi
echo "llm-eval: model ${MONGE3D_LLM_MODEL:-fake} at ${MONGE3D_LLM_URL:-no endpoint}"
step llm-eval pnpm --dir /work/ui exec vitest run --reporter=default dev/llmEval/eval.test.js
status=$?
sed 's/\x1b\[[0-9;]*m//g' "$LOG_DIR/llm-eval.log" | grep -o 'llm-eval: .*' | sed 's/^llm-eval: //'
exit "$status"
