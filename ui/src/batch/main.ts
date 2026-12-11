// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The page of a batch run: shown in no window, it runs one journal on each part the shell hands it.
import { EngineClient, httpTransport } from "../engine/client";
import { journalText, readDialog, valuesFromText } from "../macro/dialog";
import type { JournalLanguage } from "../macro/recorder";
import { scriptRefusal, statusOf } from "../macro/sandbox";
import { runBatchPart, type BatchResult } from "./run";

/** What the shell gives this page (`packaging/desktop/batchPreload.cjs`). */
interface BatchBridge {
  job(): Promise<{ source: string; language?: JournalLanguage; params: Record<string, string>; save: boolean }>;
  /** The content of the next part file, or null when none is left. */
  next(): Promise<{ content: string } | null>;
  result(result: BatchResult): Promise<void>;
  /** The run cannot start: the journal or its parameters are refused. */
  fail(message: string): void;
  done(): void;
}

const bridge = (globalThis as { monge3dBatch?: BatchBridge }).monge3dBatch;

async function main(shell: BatchBridge): Promise<void> {
  const job = await shell.job();
  const language: JournalLanguage = job.language === "python" ? "python" : "javascript";
  const read = readDialog(job.source, language);
  if ("error" in read) return shell.fail(statusOf({ kind: "failed", message: read.error, line: read.line }));
  const values = valuesFromText(read.dialog, job.params);
  if ("error" in values) return shell.fail(values.error);
  const prepared = journalText(job.source, values.values, language);
  if ("error" in prepared) return shell.fail(statusOf({ kind: "failed", message: prepared.error, line: prepared.line }));
  const refused = language === "javascript" ? scriptRefusal(prepared.text) : null;
  if (refused) return shell.fail(statusOf({ kind: "failed", ...refused }));
  const engine = new EngineClient(httpTransport);
  for (let part = await shell.next(); part; part = await shell.next()) await shell.result(await runBatchPart(engine, prepared.text, part.content, { save: job.save, language }));
  shell.done();
}

if (bridge) void main(bridge).catch((error: unknown) => bridge.fail(error instanceof Error ? error.message : String(error)));
