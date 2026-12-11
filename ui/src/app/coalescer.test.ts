// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { Coalescer } from "./coalescer";

/** A task that records the value it read when it started and waits to be released. */
function recorder() {
  let value = 0;
  const sent: number[] = [];
  const releases: (() => void)[] = [];
  const coalescer = new Coalescer(async () => {
    sent.push(value);
    await new Promise<void>((resolve) => releases.push(resolve));
  });
  const settle = async (): Promise<void> => {
    for (let k = 0; k < 10; k++) await Promise.resolve();
  };
  return {
    coalescer,
    sent,
    set: (next: number) => (value = next),
    release: async () => {
      releases.shift()?.();
      await settle();
    },
  };
}

describe("Coalescer", () => {
  it("never queues a stale request: the values asked for while one runs give one more run, with the latest", async () => {
    const { coalescer, sent, set, release } = recorder();
    set(30);
    coalescer.request();
    for (const value of [31, 32, 33, 34]) {
      set(value);
      coalescer.request();
    }
    expect(sent).toEqual([30]);
    expect(coalescer.busy).toBe(true);
    await release();
    expect(sent).toEqual([30, 34]);
    await release();
    expect(sent).toEqual([30, 34]);
    expect(coalescer.busy).toBe(false);
  });

  it("runs at once when idle and forgets a cancelled request", async () => {
    const { coalescer, sent, set, release } = recorder();
    set(1);
    coalescer.request();
    set(2);
    coalescer.request();
    coalescer.cancel();
    await release();
    expect(sent).toEqual([1]);
    expect(coalescer.busy).toBe(false);
    set(3);
    coalescer.request();
    expect(sent).toEqual([1, 3]);
    await release();
  });

  it("keeps running after a failed run", async () => {
    let runs = 0;
    const coalescer = new Coalescer(async () => {
      runs++;
      if (runs === 1) throw new Error("refused");
    });
    coalescer.request();
    coalescer.request();
    for (let k = 0; k < 10; k++) await Promise.resolve();
    expect(runs).toBe(2);
    expect(coalescer.busy).toBe(false);
  });
});
