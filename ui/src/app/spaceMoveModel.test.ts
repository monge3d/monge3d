// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Matrix4, Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import type { Vec3 } from "../engine/types";
import { FULL_SPEED, type SpaceMotion } from "../viewport/spacemouse";
import { freeStep, movedBy, movedPoint, MOVE_PAUSE_MS, MoveGesture, stepMatrix, viewStep } from "./spaceMoveModel";

const still: SpaceMotion = { pan: [0, 0], zoom: 1, rotation: [0, 0, 0] };
const front = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
const top = new Quaternion();
const close = (actual: readonly number[], expected: readonly number[]) => actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 9));

describe("SpaceMouse moving a component", () => {
  it("moves the component right, up and towards the viewer as the view shows them, by half-heights of the view", () => {
    // Seen from the top the screen's right is +X, its up +Y, the viewer +Z.
    close(viewStep({ ...still, pan: [0.1, 0], zoom: 1 }, { orientation: top, half: 50 }).translation, [5, 0, 0]);
    close(viewStep({ ...still, pan: [0, 0.1] }, { orientation: top, half: 50 }).translation, [0, 5, 0]);
    // From the front, up on the screen is +Z and the viewer is at -Y.
    close(viewStep({ ...still, pan: [0, 0.1] }, { orientation: front, half: 50 }).translation, [0, 0, 5]);
    const closer = Math.exp(-0.1 * FULL_SPEED.zoom);
    close(viewStep({ ...still, zoom: closer }, { orientation: front, half: 20 }).translation, [0, -0.1 * FULL_SPEED.pan * 20, 0]);
    // Zoomed in twice as far, the same push moves half as far.
    expect(viewStep({ ...still, pan: [0.1, 0] }, { orientation: top, half: 25 }).translation[0]).toBeCloseTo(2.5, 9);
  });

  it("turns the component about the view's axes carried into the assembly", () => {
    // A spin about the screen's up is a turn about +Z seen from the front, about +Y seen from the top.
    close(viewStep({ ...still, rotation: [0, 0.2, 0] }, { orientation: front, half: 1 }).rotation, [0, 0, 0.2]);
    close(viewStep({ ...still, rotation: [0, 0.2, 0] }, { orientation: top, half: 1 }).rotation, [0, 0.2, 0]);
    const turned = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
    close(viewStep({ ...still, pan: [1, 0] }, { orientation: turned, half: 1 }).translation, [0, 1, 0]);
  });

  it("turns about the pivot, which stays where it is", () => {
    const pivot: Vec3 = [10, 0, 0];
    const motion = stepMatrix({ translation: [0, 0, 0], rotation: [0, 0, Math.PI / 2] }, pivot).toArray();
    close(movedPoint(motion, pivot), pivot);
    close(movedPoint(motion, [20, 0, 0]), [10, 10, 0]);
    const placed = movedBy(motion, new Matrix4().makeTranslation(20, 0, 0).toArray());
    close(placed.slice(12, 15), [10, 10, 0]);
    close(placed.slice(0, 3), [0, 1, 0]);
  });

  it("keeps only what the constraints leave free, turning on the free axis", () => {
    const step = { translation: [1, 2, 3] as Vec3, rotation: [0.1, 0.2, 0.3] as Vec3 };
    const pin = freeStep(step, { count: 2, translations: [[0, 0, 1]], rotations: [{ axis: [0, 0, 1], point: [5, 5, 0] }] });
    close(pin.step.translation, [0, 0, 3]);
    close(pin.step.rotation, [0, 0, 0.3]);
    expect(pin.pivot).toEqual([5, 5, 0]);
    const plane = freeStep(step, { count: 3, translations: [[1, 1, 0].map((v) => v / Math.SQRT2) as Vec3, [1, -1, 0].map((v) => v / Math.SQRT2) as Vec3], rotations: [{ axis: [0, 0, 1], point: [0, 0, 0] }] });
    close(plane.step.translation, [1, 2, 0]);
    const held = freeStep(step, { count: 0, translations: [], rotations: [] });
    close(held.step.translation, [0, 0, 0]);
    close(held.step.rotation, [0, 0, 0]);
    expect(held.pivot).toBeNull();
  });

  it("gathers the steps of one move into one motion, handed over once the cap has rested", () => {
    const gesture = new MoveGesture();
    expect(gesture.moving).toBe(false);
    gesture.add(stepMatrix({ translation: [1, 0, 0], rotation: [0, 0, 0] }, [0, 0, 0]), 0);
    gesture.add(stepMatrix({ translation: [0, 2, 0], rotation: [0, 0, 0] }, [0, 0, 0]), 16);
    gesture.add(stepMatrix({ translation: [0, 0, 0], rotation: [0, 0, Math.PI / 2] }, [0, 0, 0]), 32);
    expect(gesture.due(32 + MOVE_PAUSE_MS - 1)).toBe(false);
    expect(gesture.due(32 + MOVE_PAUSE_MS)).toBe(true);
    const motion = gesture.take()!;
    // Moved by (1, 2, 0), then turned a quarter about Z: the point ends at (-2, 1, 0).
    close(movedPoint(motion, [0, 0, 0]), [-2, 1, 0]);
    expect(gesture.moving).toBe(false);
    expect(gesture.take()).toBeNull();
    expect(gesture.due(10_000)).toBe(false);
  });

  it("hands over nothing for a move that came back to where it began", () => {
    const gesture = new MoveGesture();
    gesture.add(new Matrix4(), 0);
    expect(gesture.take()).toBeNull();
  });
});
