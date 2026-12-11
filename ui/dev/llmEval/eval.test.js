// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The evaluation run itself, started by `scripts/llm-eval` only: skipped in the test gate. It writes a record
// per case and a summary, and fails only when the runner breaks, never on a model's score.
import { mkdirSync, writeFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EngineClient } from "../../src/engine/client";
import { EngineProcess } from "../engineProcess.js";
import { chosen } from "./cases/index.js";
import { aggregateLines, fakeCompleter, httpCompleter, MAX_TOOL_CALLS, runCase, summaryLine } from "./harness.js";

const env = process.env;
const binary = env.ENGINE_BIN;
const fake = env.MONGE3D_LLM_FAKE === "1";
const CASE_TIMEOUT = 1_800_000;
const enabled = env.MONGE3D_LLM_EVAL === "1" && Boolean(binary);

describe.skipIf(!enabled)("the Assistant's evaluation", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());
  const out = new URL("../../../.logs/llm-eval/", import.meta.url);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const model = fake ? "fake" : (env.MONGE3D_LLM_MODEL ?? "");
  const lines = [];
  const records = [];
  const runs = Math.max(1, Number(env.MONGE3D_LLM_RUNS) || 1);
  const http = fake || !enabled
    ? null
    : httpCompleter({ url: env.MONGE3D_LLM_URL ?? "", format: env.MONGE3D_LLM_FORMAT === "anthropic" ? "anthropic" : "openai", model, key: env.MONGE3D_LLM_KEY ?? "", socket: env.MONGE3D_LLM_SOCKET ?? "" });
  beforeAll(() => void mkdirSync(out, { recursive: true }));

  for (const item of chosen(enabled ? (env.MONGE3D_LLM_CASES ?? "") : "", enabled ? (env.MONGE3D_LLM_TIER ?? "") : "")) for (let run = 1; run <= runs; run += 1) {
    const name = runs > 1 ? `${item.id}-${run}` : item.id;
    it(
      name,
      async () => {
        const record = await runCase(item, { client, completer: fake ? fakeCompleter(item) : http, model, maxToolCalls: Number(env.MONGE3D_LLM_MAX_CALLS) || MAX_TOOL_CALLS });
        writeFileSync(new URL(`${stamp}-${name}.json`, out), `${JSON.stringify({ ...record, run }, null, 2)}\n`);
        records.push(record);
        lines.push(summaryLine(record));
        console.log(`llm-eval: ${lines.at(-1)}`);
        expect(record.case).toBe(item.id);
      },
      CASE_TIMEOUT,
    );
  }

  afterAll(() => {
    if (!enabled) return;
    const totals = aggregateLines(records);
    for (const line of totals) console.log(`llm-eval: ${line}`);
    writeFileSync(new URL(`${stamp}-summary.txt`, out), `model ${model}\n${lines.join("\n")}\n${totals.join("\n")}\n`);
  });
});
