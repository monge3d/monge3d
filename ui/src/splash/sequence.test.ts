// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { moduleKind, moduleLines, Sequencer, versionLine, type Clock, type SplashLine } from "./sequence";

function fakeClock() {
  let time = 0;
  const pending: { at: number; run: () => void }[] = [];
  const clock: Clock = { now: () => time, later: (run, ms) => void pending.push({ at: time + ms, run }) };
  const advance = (ms: number) => {
    const end = time + ms;
    for (;;) {
      pending.sort((a, b) => a.at - b.at);
      const next = pending[0];
      if (!next || next.at > end) break;
      pending.shift();
      time = next.at;
      next.run();
    }
    time = end;
  };
  return { clock, advance };
}

const timing = { minimum: 1200, step: 70, quickTotal: 600, readyHold: 220 };

describe("startup screen", () => {
  it("writes the version, the build number and the date of the build", () => {
    expect(versionLine("0.0.1", { number: 806, commit: "abc", dirty: false, date: "2026-11-08 09:12" })).toBe("Version 0.0.1 · build 806 · 2026-11-08");
    expect(versionLine("0.0.1", { number: 806, commit: "abc", dirty: true, date: "2026-11-08 09:12" })).toBe("Version 0.0.1 · build 806+ · 2026-11-08");
    expect(versionLine("0.0.1", null)).toBe("Version 0.0.1 · build dev");
  });

  it("names what each loaded file is from its name", () => {
    expect(moduleKind("libTKernel.so.7.6")).toBe("Open CASCADE");
    expect(moduleKind("TKBool.dll")).toBe("Open CASCADE");
    expect(moduleKind("libslvs.so.1")).toBe("sketch solver");
    expect(moduleKind("monge3d-engine.exe")).toBe("engine");
    expect(moduleKind("libc.so.6")).toBe("shared library");
    expect(moduleLines(["monge3d-engine", "libTKMath.so.7.6", "libm.so.6"])).toEqual([
      { name: "libTKMath.so.7.6", what: "Open CASCADE", quick: true },
      { name: "libm.so.6", what: "shared library", quick: true },
    ]);
  });

  it("shows one line at a time, then Ready, and closes no sooner than the minimum time", () => {
    const { clock, advance } = fakeClock();
    const seen: { line: SplashLine; progress: number; ready: boolean }[] = [];
    let finished = 0;
    const sequence = new Sequencer((line, progress, ready) => seen.push({ line, progress, ready }), () => finished++, timing, clock);
    sequence.add([{ name: "Monge3D", what: "interface" }, { name: "IBM Plex Sans", what: "font" }]);
    expect(seen.map((s) => s.line.name)).toEqual(["Monge3D"]);
    advance(70);
    expect(seen.map((s) => s.line.name)).toEqual(["Monge3D", "IBM Plex Sans"]);
    sequence.ready();
    expect(seen.at(-1)?.ready).toBe(false);
    advance(70);
    expect(seen.at(-1)).toEqual({ line: { name: "Ready", what: "" }, progress: 1, ready: true });
    advance(1000);
    expect(finished).toBe(0);
    advance(60);
    expect(finished).toBe(1);
    const bars = seen.map((s) => s.progress);
    expect(bars).toEqual([...bars].sort((a, b) => a - b));
  });

  it("plays a long list of libraries within its own short time", () => {
    const { clock, advance } = fakeClock();
    const names: string[] = [];
    let finished = false;
    const sequence = new Sequencer((line) => names.push(line.name), () => (finished = true), timing, clock);
    sequence.add(moduleLines(Array.from({ length: 300 }, (_, i) => `libTK${i}.so.7`)));
    sequence.ready();
    advance(600);
    expect(names.length).toBe(301);
    expect(names.at(-1)).toBe("Ready");
    advance(600);
    expect(finished).toBe(true);
  });

  it("holds Ready a moment even when startup took longer than the minimum", () => {
    const { clock, advance } = fakeClock();
    let finished = false;
    const sequence = new Sequencer(() => {}, () => (finished = true), timing, clock);
    advance(5000);
    sequence.ready();
    advance(219);
    expect(finished).toBe(false);
    advance(1);
    expect(finished).toBe(true);
  });
});
