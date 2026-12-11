// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { BusyTracker, mayChange, parseBodyEvents, parseProgress, ProgressPoller, progressText, SilenceWatch, StopRequest, stopStatus, viewKey, type EngineProgress } from "./engineBusy";

/** Timers run by hand: `advance` fires those due. */
function manualTimers() {
  let now = 0;
  let next = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  return {
    set(run: () => void, ms: number): unknown {
      due.set(++next, { at: now + ms, run });
      return next;
    },
    clear(handle: unknown): void {
      due.delete(handle as number);
    },
    advance(ms: number): void {
      now += ms;
      for (const [handle, timer] of [...due].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue;
        due.delete(handle);
        timer.run();
      }
    },
    pending: () => due.size,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the busy state", () => {
  it("shows only once the work has lasted the delay, and hides when it ends", () => {
    const timers = manualTimers();
    const seen: boolean[] = [];
    const tracker = new BusyTracker((shown) => seen.push(shown), 300, timers);
    tracker.update(true);
    timers.advance(299);
    expect(seen).toEqual([]);
    timers.advance(1);
    expect(seen).toEqual([true]);
    tracker.update(true);
    tracker.update(false);
    expect(seen).toEqual([true, false]);
  });

  it("never shows for quick work, and is not shown twice for one piece of work", () => {
    const timers = manualTimers();
    const seen: boolean[] = [];
    const tracker = new BusyTracker((shown) => seen.push(shown), 300, timers);
    tracker.update(true);
    timers.advance(200);
    tracker.update(false);
    timers.advance(500);
    expect(seen).toEqual([]);
    expect(timers.pending()).toBe(0);
    tracker.update(true);
    tracker.update(true);
    timers.advance(300);
    expect(seen).toEqual([true]);
    tracker.update(false);
    tracker.update(false);
    expect(seen).toEqual([true, false]);
  });
});

describe("the progress of the engine", () => {
  it("is read while it runs, passed on only when it changes, kept between two requests, and cleared when it stops", async () => {
    const timers = manualTimers();
    const replies: (EngineProgress | null)[] = [null, { stage: "building", done: 1, total: 4 }, { stage: "building", done: 1, total: 4 }, { stage: "building", done: 2, total: 4 }, null];
    let reads = 0;
    const seen: (EngineProgress | null)[] = [];
    const poller = new ProgressPoller(async () => replies[reads++] ?? null, (progress) => seen.push(progress), 250, timers);
    poller.start();
    await settle();
    expect(seen).toEqual([]);
    for (let k = 0; k < 4; k++) {
      timers.advance(250);
      await settle();
    }
    expect(reads).toBe(5);
    expect(seen).toEqual([{ stage: "building", done: 1, total: 4 }, { stage: "building", done: 2, total: 4 }]);
    poller.stop();
    expect(seen.at(-1)).toBeNull();
    timers.advance(1000);
    await settle();
    expect(reads).toBe(5);
  });

  it("drops a reply that arrives after it stopped, and survives a failed read", async () => {
    const timers = manualTimers();
    let answer: (progress: EngineProgress | null) => void = () => {};
    const seen: (EngineProgress | null)[] = [];
    const poller = new ProgressPoller(() => new Promise<EngineProgress | null>((resolve) => (answer = resolve)), (progress) => seen.push(progress), 250, timers);
    poller.start();
    poller.stop();
    answer({ stage: "reading", done: 0, total: 0 });
    await settle();
    expect(seen).toEqual([]);
    expect(timers.pending()).toBe(0);

    const failing = new ProgressPoller(() => Promise.reject(new Error("unreachable")), (progress) => seen.push(progress), 250, timers);
    failing.start();
    await settle();
    expect(seen).toEqual([]);
    expect(timers.pending()).toBe(1);
    failing.stop();
  });

  it("is said by stage, with a share done when the stage is counted", () => {
    expect(progressText({ stage: "building", done: 11, total: 40 })).toEqual({ stage: "Building part 12 of 40", percent: 28 });
    expect(progressText({ stage: "building", done: 0, total: 1 })).toEqual({ stage: "Building the part", percent: 0 });
    expect(progressText({ stage: "transferring", done: 63, total: 100 })).toEqual({ stage: "Reading the shapes", percent: 63 });
    expect(progressText({ stage: "assembling", done: 0, total: 0 })).toEqual({ stage: "Placing the components", percent: null });
    expect(progressText({ stage: "meshing", done: 0, total: 0 }).stage).toBe("Meshing for display");
    expect(progressText({ stage: "saving", done: 2, total: 5, part: "bolt" })).toEqual({ stage: "Saving part 3 of 5: bolt", percent: 40 });
    expect(progressText({ stage: "saving", done: 0, total: 1, part: "plate" })).toEqual({ stage: "Saving: plate", percent: 0 });
    expect(progressText({ stage: "facets", done: 0, total: 0 })).toEqual({ stage: "Making the facets", percent: null });
    expect(progressText({ stage: "writing", done: 0, total: 0 }).stage).toBe("Writing the files");
    expect(parseProgress({ stage: "saving", done: 1, total: 3, part: "bolt" })).toEqual({ stage: "saving", done: 1, total: 3, part: "bolt" });
    expect(progressText({ stage: "meshing", done: 1, total: 2 })).toEqual({ stage: "Meshing body 2 of 2", percent: 50 });
    expect(progressText({ stage: "meshing", done: 3, total: 12, meshing: ["1:1", "4:1"] }, (body) => `Body ${body}`)).toEqual({ stage: "Meshing body 4 of 12: Body 1:1, Body 4:1", percent: 25 });
    expect(progressText({ stage: "assembling", done: 300, total: 1200 })).toEqual({ stage: "Assembling the stiffness", percent: 25 });
    expect(progressText({ stage: "solving", done: 0, total: 0 }).stage).toBe("Solving the equations");
    expect(progressText({ stage: "solving", done: 42, total: 5000, residual: 3.2e-5 })).toEqual({ stage: "Solving: iteration 42, residual 3.2e-5", percent: null });
    expect(progressText({ stage: "factoring", done: 0, total: 0 })).toEqual({ stage: "Solving the equations", percent: null });
    expect(progressText({ stage: "recovering", done: 0, total: 0 }).stage).toBe("Working out stresses and reactions");
    expect(progressText({ stage: "contact", done: 3, total: 50 })).toEqual({ stage: "Contact iteration 3", percent: null });
    expect(progressText({ stage: "drawing", done: 3, total: 12 })).toEqual({ stage: "Drawing parts: 3 of 12", percent: 25 });
    expect(progressText({ stage: "details", done: 30, total: 120 })).toEqual({ stage: "Reading parts: 30 of 120", percent: 25 });
    expect(progressText({ stage: "unknown", done: 5, total: 2 })).toEqual({ stage: "Working", percent: 100 });
  });

  it("is taken from the bridge only when it is well formed", () => {
    expect(parseProgress({ request: 3, stage: "reading", done: 0, total: 0 })).toEqual({ stage: "reading", done: 0, total: 0 });
    expect(parseProgress(null)).toBeNull();
    expect(parseProgress({ stage: "meshing", done: 1, total: 3, meshing: ["2:1", 4] })).toEqual({ stage: "meshing", done: 1, total: 3, meshing: ["2:1"] });
    const surface = { positions: [], triangles: [], edges: [], bodies: [], faces: [] };
    expect(parseBodyEvents({ stage: "meshing", events: [{ seq: 4, body: "1:1", kept: true, error: null, surface }, { seq: 5, body: "2:1", error: "no", surface: null }, { body: "3:1" }] })).toEqual([
      { seq: 4, body: "1:1", kept: true, error: null, surface },
      { seq: 5, body: "2:1", kept: false, error: "no", surface: null },
    ]);
    expect(parseBodyEvents({ stage: "meshing" })).toEqual([]);
    expect(parseProgress({ stage: "reading", done: "1", total: 0 })).toBeNull();
    expect(parseProgress({ request: 9, stage: "solving", done: 12, total: 5000, residual: 0.25 })).toEqual({ stage: "solving", done: 12, total: 5000, residual: 0.25 });
  });
});

describe("an engine that does not answer", () => {
  it("is not one while a slow solve reports its iterations, and is one once it falls silent", async () => {
    const timers = manualTimers();
    const silence = new SilenceWatch(1000, timers);
    const watched = silence.begin();
    let iteration = 0;
    let reporting = true;
    const poller = new ProgressPoller(
      () => Promise.resolve({ stage: "solving", done: reporting ? ++iteration : iteration, total: 5000, residual: 1 / (iteration + 1) }),
      (progress) => {
        if (progress) silence.alive();
      },
      250,
      timers,
    );
    poller.start();
    for (let tick = 0; tick < 40; tick++) {
      await settle();
      timers.advance(250);
    }
    expect(watched.signal.aborted).toBe(false);
    expect(iteration).toBeGreaterThan(30);
    reporting = false;
    for (let tick = 0; tick < 5; tick++) {
      await settle();
      timers.advance(250);
    }
    expect(watched.signal.aborted).toBe(true);
    expect(watched.silent).toBe(true);
    poller.stop();
  });

  it("lets a request that ends in time go, and gives up a silent one at the limit", () => {
    const timers = manualTimers();
    const silence = new SilenceWatch(1000, timers);
    const answered = silence.begin();
    answered.end();
    expect(timers.pending()).toBe(0);
    const silent = silence.begin();
    timers.advance(999);
    expect(silent.signal.aborted).toBe(false);
    timers.advance(1);
    expect(silent.signal.aborted).toBe(true);
    silence.alive();
    expect(timers.pending()).toBe(0);
  });
});

describe("keys while the engine works", () => {
  const press = (key: string, modifiers: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers });

  it("leave free those that only move the view", () => {
    expect(viewKey(press("Home"))).toBe(true);
    expect(viewKey(press("F8"))).toBe(true);
    expect(viewKey(press("f", { ctrlKey: true }))).toBe(true);
    expect(viewKey(press("t", { ctrlKey: true, altKey: true }))).toBe(true);
  });

  it("hold back those that change the model", () => {
    expect(viewKey(press("z", { ctrlKey: true }))).toBe(false);
    expect(viewKey(press("Delete"))).toBe(false);
    expect(viewKey(press("x"))).toBe(false);
    expect(viewKey(press("F8", { shiftKey: true }))).toBe(false);
    expect(viewKey(press("F4"))).toBe(false);
  });
});

describe("Stop while the engine works", () => {
  it("asks the engine once, and only while the work is shown", () => {
    let posts = 0;
    const stop = new StopRequest(async () => void posts++);
    expect(stop.ask(false)).toBe(false);
    expect(posts).toBe(0);
    expect(stop.ask(true)).toBe(true);
    expect(stop.ask(true)).toBe(false);
    expect(posts).toBe(1);
    expect(stop.pending).toBe(true);
  });

  it("says whether the work stopped or finished first, then is ready for the next work", () => {
    const stop = new StopRequest(async () => undefined);
    expect(stop.ended()).toBeNull();
    stop.begin();
    stop.exchanged("doc.state", false);
    stop.ask(true);
    stop.exchanged("feature.update", true);
    expect(stop.ended()).toBe("interrupted");
    expect(stop.pending).toBe(false);
    stop.begin();
    stop.ask(true);
    stop.exchanged("feature.update", false);
    expect(stop.ended()).toBe("finished");
    // An interrupted response with no Stop asked belongs to no work of this page.
    stop.exchanged("feature.update", true);
    expect(stop.ended()).toBeNull();
  });

  it("tells a work stopped after it already changed the model by an earlier request", () => {
    const stop = new StopRequest(async () => undefined);
    stop.begin();
    stop.exchanged("feature.add", false);
    stop.exchanged("Tessellate", false);
    stop.ask(true);
    stop.exchanged("feature.add", true);
    // What comes after the interrupted request does not move what was done before it.
    stop.exchanged("feature.add", false);
    expect(stop.ended()).toBe("interruptedAfterChanges");
    stop.begin();
    stop.exchanged("measure.distance", false);
    stop.exchanged("feature.preview", false);
    stop.ask(true);
    stop.exchanged("expression.update", true);
    expect(stop.ended()).toBe("interrupted");
  });

  it("counts as changes only the calls that may change the model", () => {
    expect(mayChange("feature.update")).toBe(true);
    expect(mayChange("expression.add")).toBe(true);
    expect(mayChange("doc.state")).toBe(false);
    expect(mayChange("measure.distance")).toBe(false);
    expect(mayChange("Tessellate")).toBe(false);
  });

  it("survives a bridge that cannot be reached", async () => {
    const stop = new StopRequest(() => Promise.reject(new Error("offline")));
    expect(stop.ask(true)).toBe(true);
    await Promise.resolve();
    expect(stop.ended()).toBe("finished");
  });

  it("says in the Status line what was interrupted", () => {
    expect(stopStatus("interrupted", "Updating the part")).toBe("Updating the part: interrupted, nothing was changed");
    expect(stopStatus("finished", "Opening rig.prt")).toBe("Opening rig.prt: finished before it could be stopped");
    expect(stopStatus("interrupted", "")).toBe("The work: interrupted, nothing was changed");
    expect(stopStatus("interruptedAfterChanges", "Importing rig.step")).toBe("Importing rig.step: the last step was interrupted; what was done before it stays");
  });
});
