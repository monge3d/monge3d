// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { RayTraceTimes } from "./rayTraceTimes";

describe("Ray Traced Studio phase times", () => {
  it("times each phase from the end of the one before, once", () => {
    const times = new RayTraceTimes(1000);
    times.mark("load", 1100);
    times.mark("scene", 1400);
    times.mark("scene", 9000);
    times.mark("compile", 81400);
    times.mark("first", 81450);
    expect(times.phases()).toEqual({ load: 100, scene: 300, compile: 80000, first: 50 });
    expect(times.summary()).toBe("load 100 ms, scene 300 ms, compile 80000 ms, first 50 ms, total 80450 ms");
  });

  it("counts a skipped phase as nothing", () => {
    const times = new RayTraceTimes(0);
    times.mark("load", 10);
    times.mark("first", 30);
    expect(times.phases()).toEqual({ load: 10, scene: 0, compile: 0, first: 20 });
    expect(times.has("compile")).toBe(true);
  });
});
