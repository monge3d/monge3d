// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { engineLostText, engineTurns, reloadDocuments, reloadMessage, ReloadGuard, TAINTED_AGAIN, TAINTED_GIVEN_UP, TAINTED_UNSAVED, TaintedRestart, type ReloadSteps, type RestartOutcome } from "./engineRecovery";

class Lost extends Error {}

function steps(overrides: Partial<ReloadSteps<object, object>> = {}) {
  const calls: string[] = [];
  const base: ReloadSteps<object, object> = {
    restore: async () => (calls.push("restore"), { restored: true, documents: 2, history: true }),
    reopen: async () => (calls.push("reopen"), 7),
    fresh: async () => (calls.push("fresh"), 8),
    lost: (error) => error instanceof Lost,
  };
  return { calls, steps: { ...base, ...overrides } };
}

describe("the failures that mean the engine process was lost", () => {
  it("are the words of the bridge for an engine that ended or was restarted under a request", () => {
    expect(engineLostText("the engine stopped (SIGSEGV)")).toBe(true);
    expect(engineLostText("the engine stopped (exit 134)")).toBe(true);
    expect(engineLostText("the engine was restarted")).toBe(true);
    expect(engineLostText("the engine could not be started: ENOENT")).toBe(false);
  });
});

describe("reloading the documents into a new engine", () => {
  it("gives the whole session back first, every document under its id", async () => {
    const { calls, steps: s } = steps();
    expect(await reloadDocuments({}, {}, new ReloadGuard(), s)).toEqual({ kind: "session", documents: 2, history: true });
    expect(calls).toEqual(["restore"]);
  });

  it("falls back to the displayed part alone when the engine refuses the session", async () => {
    const refused = steps({ restore: async () => ({ restored: false, documents: 0, history: false }) });
    expect(await reloadDocuments({}, {}, new ReloadGuard(), refused.steps)).toEqual({ kind: "part", doc: 7 });
    expect(refused.calls).toEqual(["reopen"]);
    const failed = steps({ restore: () => Promise.reject(new Error("a part cannot be read")) });
    expect(await reloadDocuments({}, {}, new ReloadGuard(), failed.steps)).toEqual({ kind: "part", doc: 7 });
  });

  it("starts an empty part when nothing was saved", async () => {
    const { calls, steps: s } = steps();
    expect(await reloadDocuments(null, null, new ReloadGuard(), s)).toEqual({ kind: "empty", doc: 8 });
    expect(calls).toEqual(["fresh"]);
  });

  it("tries each saved form once: a reload that ends the engine again is given up, the part alone included", async () => {
    const guard = new ReloadGuard();
    const session = {};
    const part = {};
    let attempts = 0;
    const { calls, steps: s } = steps({ restore: () => (attempts++, Promise.reject(new Lost())) });
    expect(await reloadDocuments(session, part, guard, s)).toEqual({ kind: "lostAgain" });
    expect(await reloadDocuments(session, part, guard, s)).toEqual({ kind: "givenUp" });
    expect(attempts).toBe(1);
    expect(calls).toEqual([]);
    // A later save, after the user opened or changed something, is tried again.
    expect(await reloadDocuments({}, {}, guard, steps().steps)).toEqual({ kind: "session", documents: 2, history: true });
  });

  it("gives up the part alone when reopening it ends the engine", async () => {
    const guard = new ReloadGuard();
    const part = {};
    const { steps: s } = steps({ reopen: () => Promise.reject(new Lost()) });
    expect(await reloadDocuments(null, part, guard, s)).toEqual({ kind: "lostAgain" });
    expect(await reloadDocuments(null, part, guard, s)).toEqual({ kind: "givenUp" });
  });

  it("lets a refusal of the part alone through, as a failure to report", async () => {
    const { steps: s } = steps({ reopen: () => Promise.reject(new Error("unreadable")) });
    await expect(reloadDocuments(null, {}, new ReloadGuard(), s)).rejects.toThrow("unreadable");
  });
});

describe("what the user is told", () => {
  it("says the engine failed, what came back and what is lost, in one message", () => {
    expect(reloadMessage({ kind: "session", documents: 1, history: true }, "lost")).toBe(
      "The modelling engine was restarted after a failure of the geometry engine. The part was reloaded as it was after the last completed action, with its undo history. What was in progress was not carried out: do it again.",
    );
    expect(reloadMessage({ kind: "session", documents: 3, history: false }, "lost")).toContain("The 3 open documents were reloaded as they were after the last completed action; their undo history is lost.");
  });

  it("fits the status bar after a restart at an idle moment, which cut nothing", () => {
    expect(reloadMessage({ kind: "session", documents: 1, history: true }, "tainted")).toBe("The geometry engine was restarted after a failure; the part was reloaded with its undo history");
    expect(reloadMessage({ kind: "session", documents: 3, history: false }, "tainted")).toBe("The geometry engine was restarted after a failure; the 3 documents were reloaded without undo history");
    expect(reloadMessage({ kind: "part", doc: 1 }, "tainted")).toContain("without undo history");
    expect(reloadMessage({ kind: "part", doc: 1 }, "lost")).toContain("its undo history and the other open documents are lost");
    expect(reloadMessage({ kind: "lostAgain" }, "lost")).toContain("not reloaded a second time");
  });

  it("says nothing when nothing was open, and says why documents given up earlier are not reloaded after a loss", () => {
    expect(reloadMessage({ kind: "empty", doc: 1 }, "lost")).toBeNull();
    expect(reloadMessage({ kind: "givenUp" }, "lost")).toContain("were not reloaded: reload the page");
    expect(reloadMessage({ kind: "givenUp" }, "tainted")).toBeNull();
  });
});

describe("the turns of requests to the engine", () => {
  it("lets a held turn save, restart and reload in a row while every other request waits for its end", async () => {
    const order: string[] = [];
    const answers: (() => void)[] = [];
    const send = (request: ArrayBuffer) =>
      new Promise<ArrayBuffer>((resolve) => {
        order.push(`sent ${request.byteLength}`);
        answers.push(() => resolve(request));
      });
    const { transport, hold } = engineTurns(send);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    let release = () => {};
    const held = hold(async (own) => {
      await own(() => transport(new ArrayBuffer(1)));
      order.push("restart");
      await new Promise<void>((resolve) => (release = resolve));
      await own(() => transport(new ArrayBuffer(2)));
    });
    await settle();
    // A dialog confirmed while the session is being saved.
    const other = transport(new ArrayBuffer(9));
    answers.shift()!();
    await settle();
    release();
    await settle();
    answers.shift()!();
    await held;
    await settle();
    expect(order).toEqual(["sent 1", "restart", "sent 2", "sent 9"]);
    answers.shift()!();
    expect((await other).byteLength).toBe(9);
  });

  it("refuses a call whose request does not reach the engine at once, instead of waiting for ever", async () => {
    const { transport, hold } = engineTurns(async (request) => request);
    const late = async () => {
      await Promise.resolve();
      return transport(new ArrayBuffer(1));
    };
    await expect(hold((own) => own(late))).rejects.toThrow("did not reach the engine at once");
  });
});

describe("restarting a tainted engine", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function restarter(outcomes: RestartOutcome[], options: { taintOnReload?: boolean } = {}) {
    const log: string[] = [];
    let idle = true;
    let busy = false;
    const restart: TaintedRestart = new TaintedRestart(
      {
        idle: () => idle,
        hold: (on) => {
          busy = on;
        },
        restart: async (replaced) => {
          log.push(`restart busy=${busy}`);
          // The save, answered by the tainted engine before it is replaced.
          restart.taint();
          const outcome = outcomes.shift() ?? "restarted";
          if (outcome !== "restarted") return outcome;
          replaced();
          if (options.taintOnReload) restart.taint();
          // The reload shows the documents again.
          restart.changed();
          return outcome;
        },
        say: (status) => log.push(status),
      },
      1500,
    );
    return { log, restart, setIdle: (value: boolean) => (idle = value), busy: () => busy };
  }

  it("waits until nothing has been under way for a while, holds the interface during it, and restarts once", async () => {
    const { log, restart, setIdle, busy } = restarter([]);
    setIdle(false);
    restart.taint();
    restart.taint();
    await vi.advanceTimersByTimeAsync(5000);
    expect(log).toEqual([]);
    setIdle(true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(log).toEqual(["restart busy=true"]);
    expect(busy()).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(log).toEqual(["restart busy=true"]);
  });

  it("does not loop when the reload taints the new engine: says so once and waits for a change by the user", async () => {
    const { log, restart } = restarter([], { taintOnReload: true });
    restart.taint();
    await vi.advanceTimersByTimeAsync(1500);
    restart.taint();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(log).toEqual(["restart busy=true", TAINTED_AGAIN]);
    restart.changed();
    await vi.advanceTimersByTimeAsync(1500);
    expect(log).toEqual(["restart busy=true", TAINTED_AGAIN, "restart busy=true", TAINTED_AGAIN]);
  });

  it("leaves the engine running for good when the documents cannot be saved, said once", async () => {
    const { log, restart } = restarter(["unsaved"]);
    restart.taint();
    await vi.advanceTimersByTimeAsync(1500);
    restart.changed();
    restart.taint();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(log).toEqual(["restart busy=true", TAINTED_UNSAVED]);
  });

  it("does not kill the engine for documents whose reload was given up, until the user changes something", async () => {
    const { log, restart } = restarter(["givenUp"]);
    restart.taint();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(log).toEqual(["restart busy=true", TAINTED_GIVEN_UP]);
    restart.changed();
    await vi.advanceTimersByTimeAsync(1500);
    expect(log).toEqual(["restart busy=true", TAINTED_GIVEN_UP, "restart busy=true"]);
  });

  it("forgets the taint of an engine that died and was replaced", async () => {
    const { log, restart } = restarter([]);
    restart.taint();
    restart.replaced();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(log).toEqual([]);
  });
});
