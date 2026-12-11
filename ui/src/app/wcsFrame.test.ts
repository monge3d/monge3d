// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Frame, Vec3 } from "../engine/types";
import { snapHandle } from "../viewport/handles";
import { ABSOLUTE_FRAME, alignedFrame, frameAt, framePlacement, reversedFrame, rotatedFrame, squaredAxes } from "./wcsFrame";
import { isAbsolute, movedFrame } from "./wire";

const close = (actual: Vec3, expected: Vec3) => actual.forEach((value, k) => expect(value).toBeCloseTo(expected[k]!, 9));
const same = (actual: Frame, expected: Frame) => {
  close(actual.origin, expected.origin);
  close(actual.x, expected.x);
  close(actual.y, expected.y);
  close(actual.normal, expected.normal);
};
const s = Math.sqrt(3) / 2;

describe("WCS frame", () => {
  it("turns about ZC from XC toward YC", () => {
    same(rotatedFrame(ABSOLUTE_FRAME, 2, 30), { origin: [0, 0, 0], x: [s, 0.5, 0], y: [-0.5, s, 0], normal: [0, 0, 1] });
  });

  it("turns about YC from ZC toward XC and about XC from YC toward ZC", () => {
    same(rotatedFrame(ABSOLUTE_FRAME, 1, 90), { origin: [0, 0, 0], x: [0, 0, -1], y: [0, 1, 0], normal: [1, 0, 0] });
    same(rotatedFrame(ABSOLUTE_FRAME, 0, 90), { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 0, 1], normal: [0, -1, 0] });
  });

  it("turns about its own axes once moved, keeping its origin", () => {
    const moved: Frame = { origin: [5, 6, 7], x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] };
    same(rotatedFrame(moved, 2, 90), { origin: [5, 6, 7], x: [0, 0, 1], y: [0, -1, 0], normal: [1, 0, 0] });
  });

  it("snaps a dragged angle to its increment", () => {
    expect(snapHandle(37.4, 30)).toBe(30);
    expect(snapHandle(-50, 45)).toBe(-45);
    expect(snapHandle(37.4, 0)).toBe(37.4);
  });

  it("aligns an axis to a vector by the least turn", () => {
    same(alignedFrame(ABSOLUTE_FRAME, 2, [0, -2, 0])!, { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 0, 1], normal: [0, -1, 0] });
    const tilted = alignedFrame(ABSOLUTE_FRAME, 0, [1, 1, 0])!;
    close(tilted.x, [Math.SQRT1_2, Math.SQRT1_2, 0]);
    close(tilted.normal, [0, 0, 1]);
  });

  it("aligns an axis to the opposite direction by half a turn about the next axis", () => {
    same(alignedFrame(ABSOLUTE_FRAME, 0, [-1, 0, 0])!, { origin: [0, 0, 0], x: [-1, 0, 0], y: [0, 1, 0], normal: [0, 0, -1] });
    expect(alignedFrame(ABSOLUTE_FRAME, 0, [0, 0, 0])).toBeNull();
  });

  it("reverses one axis and stays right-handed", () => {
    same(reversedFrame(ABSOLUTE_FRAME, 0), { origin: [0, 0, 0], x: [-1, 0, 0], y: [0, -1, 0], normal: [0, 0, 1] });
    same(reversedFrame(ABSOLUTE_FRAME, 2), { origin: [0, 0, 0], x: [-1, 0, 0], y: [0, 1, 0], normal: [0, 0, -1] });
  });

  it("moves its origin to a point and goes back to absolute", () => {
    const placed = frameAt(rotatedFrame(ABSOLUTE_FRAME, 2, 30), [10, 0, 20]);
    close(placed.origin, [10, 0, 20]);
    close(placed.x, [s, 0.5, 0]);
    const back = movedFrame(placed, [0, 0, 0], [0, 0, -30]);
    expect(isAbsolute(frameAt(back, [0, 0, 0]))).toBe(true);
    expect(framePlacement(ABSOLUTE_FRAME)).toEqual({ origin: [0, 0, 0], xAxis: [1, 0, 0], yAxis: [0, 1, 0] });
  });

  it("stays unit, square and right-handed over a thousand turns, folds and alignments", () => {
    let frame = ABSOLUTE_FRAME;
    for (let k = 0; k < 1000; k++) {
      const axis = (k % 3) as 0 | 1 | 2;
      frame = squaredAxes(k % 7 === 0 ? reversedFrame(frame, axis) : rotatedFrame(frame, axis, 37.3));
      if (k % 11 === 0) frame = alignedFrame(frame, axis, [Math.sin(k), Math.cos(k * 3), 0.3])!;
      if (k % 13 === 0) frame = alignedFrame(frame, axis, [-frame.x[0], -frame.x[1], -frame.x[2] + (k % 2) * 1e-10])!;
    }
    const dotOf = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    for (const axis of [frame.x, frame.y, frame.normal]) expect(Math.hypot(...axis)).toBeCloseTo(1, 12);
    expect(dotOf(frame.x, frame.y)).toBeCloseTo(0, 12);
    expect(dotOf(frame.y, frame.normal)).toBeCloseTo(0, 12);
    expect(dotOf(frame.x, frame.normal)).toBeCloseTo(0, 12);
    const [x, y] = [frame.x, frame.y];
    close(frame.normal, [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]);
  });
});
