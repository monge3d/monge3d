// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineClient } from "../engine/client";
import { dispatch, JOURNAL_METHODS, journalApi, type JournalEngine } from "../macro/api";
import { runPython } from "../macro/python";
import type { JournalLanguage } from "../macro/recorder";
import { runScript, statusOf, type RunLimits, type WorkerLike } from "../macro/sandbox";

export type BatchEngine = JournalEngine & Pick<EngineClient, "openFile" | "saveToFile" | "closeDocument" | "createPart">;

export interface BatchResult {
  ok: boolean;
  status: string;
  lines: string[];
  /** The part to write back to its file: given only when the journal ended without failure and the part was saved. */
  content?: string;
}

const OUTPUT_LINES = 500;

/**
 * One part of a batch run: opened from the content the shell read, the journal run on it in the
 * same sandbox and limits as in the window, then closed. The journal never names a file: its
 * `part.save()`, or `save` given to the run, asks for the part's content, which the shell writes.
 */
export async function runBatchPart(
  engine: BatchEngine,
  text: string,
  content: string,
  options: { save: boolean; worker?: (text: string) => WorkerLike; limits?: RunLimits; language?: JournalLanguage },
): Promise<BatchResult> {
  const lines: string[] = [];
  let opened: { doc: number; documents: number[] } | null = null;
  const made: number[] = [];
  try {
    opened = await engine.openFile(content);
    const doc = opened.doc;
    let saved: string | undefined;
    // Parts a journal makes are closed with the run: only the part of the file is written back.
    const api = journalApi(engine, doc, {
      name: "part",
      save: async (current) => {
        if (current !== doc) throw new Error("a batch run saves the part of its file only");
        saved = await engine.saveToFile(doc);
      },
      createPart: async (name, units) => {
        const part = (await engine.createPart(name, units)).doc;
        made.push(part);
        return part;
      },
      show: async () => undefined,
    });
    const print = (line: string) => {
      lines.push(line);
      if (lines.length > OUTPUT_LINES) lines.shift();
    };
    const call = (method: unknown, args: unknown) => dispatch(api, method, args);
    const run = options.language === "python" ? runPython : runScript;
    const outcome = await run(text, JOURNAL_METHODS, call, print, { worker: options.worker, limits: options.limits }).done;
    if (outcome.kind !== "done") return { ok: false, status: statusOf(outcome), lines };
    if (options.save) saved = await engine.saveToFile(doc);
    return { ok: true, status: statusOf(outcome), lines, ...(saved !== undefined ? { content: saved } : {}) };
  } catch (error) {
    return { ok: false, status: statusOf({ kind: "failed", message: error instanceof Error ? error.message : String(error), line: null }), lines };
  } finally {
    for (const doc of new Set([...(opened?.documents ?? []), ...(opened ? [opened.doc] : []), ...made])) await engine.closeDocument(doc).catch(() => undefined);
  }
}
