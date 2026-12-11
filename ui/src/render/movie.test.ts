// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { codecString, DEFAULT_ANIMATION_MOVIE, DEFAULT_TURNTABLE, frameCount, movieFileName, movieSize, readMovieFrame, readMovieSamples, readTurntable, traceFrames, turntableAngle, turntableAxisVector, type FrameTracer } from "./movie";

const window = { width: 1001, height: 603 };

describe("movie options", () => {
  it("sizes the frames from the window, the standard sizes or a custom one, even on both sides", () => {
    expect(movieSize(window, { ...DEFAULT_TURNTABLE, size: "window" })).toEqual({ width: 1002, height: 604 });
    expect(movieSize(window, { ...DEFAULT_TURNTABLE, size: "720p" })).toEqual({ width: 1280, height: 720 });
    expect(movieSize(window, { ...DEFAULT_TURNTABLE, size: "4k" })).toEqual({ width: 3840, height: 2160 });
    expect(movieSize(window, { size: "custom", width: 321, height: 240 })).toEqual({ width: 322, height: 240 });
    expect(movieSize({ width: 9000, height: 3000 }, { ...DEFAULT_TURNTABLE, size: "window" })).toEqual({ width: 4096, height: 1366 });
  });

  it("turns a whole turn over the movie without repeating the first frame at the end", () => {
    expect(frameCount({ frameRate: 24, seconds: 1 })).toBe(24);
    expect(frameCount({ frameRate: 30, seconds: 0.01 })).toBe(1);
    expect(turntableAngle(0, 24, "counterclockwise")).toBe(0);
    expect(turntableAngle(6, 24, "counterclockwise")).toBeCloseTo(Math.PI / 2);
    expect(turntableAngle(6, 24, "clockwise")).toBeCloseTo(-Math.PI / 2);
    expect(turntableAngle(23, 24, "counterclockwise")).toBeLessThan(2 * Math.PI);
  });

  it("turns about a principal axis of the part or any specified vector, made unit", () => {
    expect(turntableAxisVector("screen", [1, 0, 0])).toBeNull();
    expect(turntableAxisVector("partX", null)).toEqual([1, 0, 0]);
    expect(turntableAxisVector("partY", null)).toEqual([0, 1, 0]);
    expect(turntableAxisVector("partZ", [1, 0, 0])).toEqual([0, 0, 1]);
    expect(turntableAxisVector("vector", [0, 3, 4])).toEqual([0, 0.6, 0.8]);
    expect(turntableAxisVector("vector", [0, 0, 0])).toBeNull();
    expect(turntableAxisVector("vector", null)).toBeNull();
    expect(readTurntable({ ...DEFAULT_TURNTABLE, axis: "vector" }, { seconds: "1", width: "", height: "" })).toEqual({ error: "Specify a vector" });
    expect(readTurntable({ ...DEFAULT_TURNTABLE, axis: "vector", vector: [1, 1, 0] }, { seconds: "1", width: "", height: "" })).toMatchObject({ axis: "vector", vector: [1, 1, 0] });
  });

  it("reads the duration and a custom size as typed", () => {
    expect(readTurntable(DEFAULT_TURNTABLE, { seconds: "2.5", width: "x", height: "x" })).toMatchObject({ seconds: 2.5 });
    expect(readTurntable(DEFAULT_TURNTABLE, { seconds: "0", width: "", height: "" })).toHaveProperty("error");
    expect(readTurntable({ ...DEFAULT_TURNTABLE, size: "custom" }, { seconds: "1", width: "320", height: "240" })).toMatchObject({ width: 320, height: 240 });
    expect(readTurntable({ ...DEFAULT_TURNTABLE, size: "custom" }, { seconds: "1", width: "320.5", height: "240" })).toHaveProperty("error");
    expect(readTurntable({ ...DEFAULT_TURNTABLE, size: "custom" }, { seconds: "1", width: "8000", height: "240" })).toHaveProperty("error");
  });

  it("reads the size of an animation movie as that of a turntable", () => {
    const movie = { ...DEFAULT_ANIMATION_MOVIE, study: "Animation1" };
    expect(readMovieFrame(movie, { width: "x", height: "x" })).toBe(movie);
    expect(readMovieFrame({ ...movie, size: "custom" }, { width: "640", height: "360" })).toMatchObject({ study: "Animation1", width: 640, height: 360 });
    expect(readMovieFrame({ ...movie, size: "custom" }, { width: "640", height: "8" })).toHaveProperty("error");
  });

  it("names the codec at a level that carries the frame size, and the file", () => {
    expect(codecString("vp9", 320, 240)).toBe("vp09.00.31.08");
    expect(codecString("vp9", 1920, 1080)).toBe("vp09.00.41.08");
    expect(codecString("vp9", 3840, 2160)).toBe("vp09.00.51.08");
    expect(codecString("av1", 1920, 1080)).toBe("av01.0.08M.08");
    expect(movieFileName("spin.WEBM", "model1")).toBe("spin.webm");
    expect(movieFileName(" ", "model1")).toBe("model1.webm");
  });
});

/** A tracer that completes a sample every `tiles` calls, logging what it is asked. */
function fakeTracer(tiles: number, log: string[], stopAt = -1): FrameTracer {
  let calls = 0;
  return {
    start: (index) => {
      calls = 0;
      log.push(`start ${index}`);
    },
    get samples() {
      return Math.floor(calls / tiles);
    },
    sample: () => void calls++,
    finish: async (index) => {
      log.push(`finish ${index}`);
      return index !== stopAt;
    },
  };
}

describe("ray traced movie", () => {
  const now = () => Promise.resolve();

  it("traces each frame to its samples before the next starts, telling each sample once", async () => {
    const log: string[] = [];
    const heard: string[] = [];
    const done = await traceFrames(3, 2, fakeTracer(3, log), (index, samples) => heard.push(`${index}:${samples}`) > 0, now);
    expect(done).toBe(true);
    expect(log).toEqual(["start 0", "finish 0", "start 1", "finish 1", "start 2", "finish 2"]);
    expect(heard).toEqual(["0:0", "0:1", "0:2", "1:0", "1:1", "1:2", "2:0", "2:1", "2:2"]);
  });

  it("stops within a frame when told, or after the frame handed on refuses more", async () => {
    const log: string[] = [];
    expect(await traceFrames(3, 4, fakeTracer(1, log), (index, samples) => !(index === 1 && samples === 2), now)).toBe(false);
    expect(log).toEqual(["start 0", "finish 0", "start 1"]);
    const second: string[] = [];
    expect(await traceFrames(3, 1, fakeTracer(1, second, 0), () => true, now)).toBe(false);
    expect(second).toEqual(["start 0", "finish 0"]);
  });

  it("reads the samples a frame only when the movie is ray traced", () => {
    expect(readMovieSamples(DEFAULT_ANIMATION_MOVIE, "junk")).toBe(DEFAULT_ANIMATION_MOVIE);
    expect(readMovieSamples({ ...DEFAULT_ANIMATION_MOVIE, samples: 16 }, " 32 ")).toEqual({ ...DEFAULT_ANIMATION_MOVIE, samples: 32 });
    expect(readMovieSamples({ ...DEFAULT_ANIMATION_MOVIE, samples: 16 }, "0")).toEqual({ error: "Samples must be a whole number from 1 to 4096" });
    expect(readTurntable({ ...DEFAULT_TURNTABLE, samples: 16 }, { seconds: "1", width: "", height: "", samples: "2.5" })).toEqual({ error: "Samples must be a whole number from 1 to 4096" });
    expect(readTurntable({ ...DEFAULT_TURNTABLE, samples: 16 }, { seconds: "1", width: "", height: "", samples: "8" })).toEqual({ ...DEFAULT_TURNTABLE, samples: 8, seconds: 1 });
  });

  it("stops each frame at the first power of two where its noise is under the threshold, or at the cap", async () => {
    const log: string[] = [];
    const checked: number[] = [];
    const tracer = fakeTracer(1, log);
    // Converged from 16 samples in frame 0, never in frame 1.
    let frame = 0;
    const start = tracer.start;
    tracer.start = (index) => {
      frame = index;
      start(index);
    };
    tracer.converged = (noise, ratio) => {
      expect([noise, ratio]).toEqual([0.05, 0.95]);
      checked.push(tracer.samples);
      return frame === 0 && tracer.samples >= 16;
    };
    const last: number[] = [];
    expect(await traceFrames(2, { samples: 64, noise: 0.05, ratio: 0.95 }, tracer, (index, samples) => ((last[index] = samples), true), now)).toBe(true);
    expect(last).toEqual([16, 64]);
    expect(checked).toEqual([4, 8, 16, 4, 8, 16, 32, 64]);
    expect(log).toEqual(["start 0", "finish 0", "start 1", "finish 1"]);
    // Without a threshold, convergence is never read.
    tracer.converged = () => expect.unreachable();
    expect(await traceFrames(1, { samples: 8, noise: 0 }, tracer, () => true, now)).toBe(true);
  });

  it("reads the quality's samples, or for Custom the samples, noise and ratio typed", () => {
    const traced = { ...DEFAULT_TURNTABLE, samples: 16 };
    expect(readMovieSamples({ ...traced, quality: "draft" }, { samples: "junk" })).toEqual({ ...traced, quality: "draft", samples: 16 });
    expect(readMovieSamples({ ...traced, quality: "final" }, {})).toEqual({ ...traced, quality: "final", samples: 1024 });
    expect(readMovieSamples({ ...traced, quality: "custom" }, { samples: "100", noise: "2", ratio: "95" })).toEqual({ ...traced, quality: "custom", samples: 100, noise: 0.02, ratio: 0.95 });
    expect(readMovieSamples({ ...traced, quality: "custom" }, { samples: "100", noise: "-1", ratio: "95" })).toEqual({ error: "Noise Threshold must be from 0 to 50 %" });
    expect(readMovieSamples({ ...traced, quality: "custom" }, { samples: "100", noise: "2", ratio: "20" })).toEqual({ error: "Pixel Completion Ratio must be from 50 to 100 %" });
  });
});
