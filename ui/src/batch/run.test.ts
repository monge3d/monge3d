// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { WorkerLike } from "../macro/sandbox";
import { runBatchPart, type BatchEngine } from "./run";

/** A worker that sends these messages once started, as the sandbox would for a journal. */
function scripted(messages: unknown[]): (text: string) => WorkerLike {
  return () => {
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(data) {
        if ((data as { start?: unknown }).start) setTimeout(() => messages.forEach((message) => worker.onmessage?.({ data: message })), 0);
      },
      terminate() {},
    };
    return worker;
  };
}

function fakeEngine() {
  const log: string[] = [];
  const engine = {
    openFile: async (content: string) => (log.push(`open ${content}`), { doc: 7, documents: [7, 8], replaced: [], problems: [] }),
    saveToFile: async (doc: number) => (log.push(`save ${doc}`), "saved part"),
    closeDocument: async (doc: number) => void log.push(`close ${doc}`),
    removeFeature: async (doc: number, id: number) => void log.push(`remove ${doc} ${id}`),
  } as unknown as BatchEngine;
  return { engine, log };
}

describe("a part of a batch run", () => {
  it("is opened, run, saved when asked and closed with what it loaded", async () => {
    const { engine, log } = fakeEngine();
    const result = await runBatchPart(engine, "", "part text", { save: true, worker: scripted([{ print: "hello" }, { call: 1, method: "removeFeature", args: [3] }, { done: true }]) });
    expect(result).toEqual({ ok: true, status: "Journal ran", lines: ["hello"], content: "saved part" });
    expect(log).toEqual(["open part text", "remove 7 3", "save 7", "close 7", "close 8"]);
  });

  it("gives the part to write when the journal saves it, without --save", async () => {
    const { engine } = fakeEngine();
    const result = await runBatchPart(engine, "", "x", { save: false, worker: scripted([{ call: 1, method: "save", args: [] }, { done: true }]) });
    expect(result.content).toBe("saved part");
    const quiet = await runBatchPart(engine, "", "x", { save: false, worker: scripted([{ done: true }]) });
    expect(quiet).toEqual({ ok: true, status: "Journal ran", lines: [] });
  });

  it("writes nothing when the journal fails, even after it saved", async () => {
    const { engine, log } = fakeEngine();
    const result = await runBatchPart(engine, "", "x", { save: true, worker: scripted([{ call: 1, method: "save", args: [] }, { failed: "boom", line: 4 }]) });
    expect(result).toEqual({ ok: false, status: "Journal failed at line 4: boom", lines: [] });
    expect(log.slice(-2)).toEqual(["close 7", "close 8"]);
  });

  it("fails on a part the engine cannot open, and on a journal refused before it runs", async () => {
    const { engine } = fakeEngine();
    const broken = { ...engine, openFile: async () => Promise.reject(new Error("not a part file")) } as BatchEngine;
    expect(await runBatchPart(broken, "", "x", { save: true, worker: scripted([]) })).toEqual({ ok: false, status: "Journal failed: not a part file", lines: [] });
    expect((await runBatchPart(engine, "import('x');", "x", { save: true, worker: scripted([]) })).status).toBe("Journal failed at line 1: import is not available in a journal");
  });
});
