// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { DEFAULT_RESULTS_MOVIE, moviePhase, readResultsMovie } from "./resultsMovie";

describe("Export Animation of results", () => {
  const kept = { codec: "vp9" as const, size: "window" as const, frameRate: 24 };
  const texts = { frames: "48", cycles: "2", width: "640", height: "480", scale: "5" };

  it("reads the dialog into options, the scale of the type chosen", () => {
    expect(readResultsMovie(kept, texts, "percent")).toEqual({ ...kept, frames: 48, cycles: 2, width: 0, height: 0, scale: { type: "percent", value: 5 } });
    expect(readResultsMovie({ ...kept, size: "custom" }, texts, "absolute")).toEqual({ ...kept, size: "custom", frames: 48, cycles: 2, width: 640, height: 480, scale: { type: "absolute", value: 5 } });
    expect(DEFAULT_RESULTS_MOVIE.frames).toBe(48);
    expect(DEFAULT_RESULTS_MOVIE.frameRate).toBe(24);
  });

  it("refuses frames, cycles, sizes and scales out of their range", () => {
    for (const bad of [{ frames: "3" }, { frames: "12.5" }, { cycles: "0" }, { cycles: "21" }, { scale: "-1" }, { scale: "" }]) {
      expect(readResultsMovie(kept, { ...texts, ...bad }, "percent")).toHaveProperty("error");
    }
    expect(readResultsMovie({ ...kept, size: "custom" }, { ...texts, width: "8" }, "percent")).toHaveProperty("error");
  });

  it("goes from no deformation to the full scale and back over a cycle, a mode through its positive and its negative", () => {
    expect(moviePhase(0, 48, false)).toBe(0);
    expect(moviePhase(12, 48, false)).toBe(0.5);
    expect(moviePhase(24, 48, false)).toBe(1);
    expect(moviePhase(36, 48, false)).toBe(0.5);
    expect(moviePhase(48, 48, false)).toBe(0);
    expect(moviePhase(12, 48, true)).toBeCloseTo(1, 12);
    expect(moviePhase(36, 48, true)).toBeCloseTo(-1, 12);
    expect(moviePhase(60, 48, true)).toBeCloseTo(1, 12);
    expect(moviePhase(5, 10, false)).toBe(1);
  });
});
