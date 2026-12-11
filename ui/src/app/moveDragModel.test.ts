// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { MoveOutcome } from "../engine/types";
import { DYNAMIC_HANDLE, originOf, type MoveComponentDialog } from "./assemblyModel";
import { checkedDrag, dragCollision, dynamicDragged, motionBetween } from "./moveDragModel";
import { movedBy } from "./spaceMoveModel";

const at = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const near = (a: readonly number[], b: readonly number[]) => a.forEach((value, i) => expect(value).toBeCloseTo(b[i]!, 9));
const dialog = (patch: Partial<MoveComponentDialog>): MoveComponentDialog => ({ kind: "moveComponent", components: [1, 2], motion: "dynamic", vector: "+Z", distance: "", angle: "", axisPoint: null, vectorRef: null, from: null, to: null, step: "components", dragged: null, error: "", ...patch });

describe("motionBetween", () => {
  it("is the motion movedBy applies to go from one placement to the other", () => {
    const from = movedBy([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], at(10, 0, 0));
    near(movedBy(motionBetween(from, at(3, 4, 5)), from), at(3, 4, 5));
  });
});

describe("a drag of Dynamic", () => {
  const start = { component: at(10, 20, 30), handle: null };

  it("moves the component with the handles by default", () => {
    const moved = dynamicDragged(start, DYNAMIC_HANDLE + 2, 15, false);
    near(moved.component!, at(10, 20, 45));
    expect(moved.handle).toBeNull();
  });

  it("with Move Handles Only moves the handles alone", () => {
    const moved = dynamicDragged(start, DYNAMIC_HANDLE, 5, true);
    expect(moved.component).toBeNull();
    near(moved.handle!, at(15, 20, 30));
  });

  it("turns the component about handles set apart from it", () => {
    // Handles at (0, 20, 30), a quarter turn about their Z: the component 10 along X swings to 10 along Y.
    const moved = dynamicDragged({ component: at(10, 20, 30), handle: at(0, 20, 30) }, DYNAMIC_HANDLE + 5, 90, false);
    near(originOf(moved.component!), [0, 30, 30]);
    near(originOf(moved.handle!), [0, 20, 30]);
  });
});

describe("a drag checked for collisions", () => {
  const outcome: MoveOutcome = { components: [{ id: 1, transform: { origin: [40, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, matrix: at(40, 0, 0) }], collisions: [3], stopped: 0.8 };

  it("Stop Before Collision holds the components and the handles where the check stopped them", () => {
    const checked = checkedDrag(dialog({ collision: "stop" }), { component: at(50, 0, 0), handle: at(55, 0, 0) }, outcome);
    near(checked.dragged!, at(40, 0, 0));
    near(checked.handle!, at(45, 0, 0));
    expect(checked.collided).toEqual([3]);
  });

  it("a SpaceMouse push past the contact stays clamped at it", () => {
    const first = checkedDrag(dialog({ collision: "stop" }), { component: at(50, 0, 0), handle: null }, outcome);
    const further = checkedDrag(first, { component: at(80, 0, 0), handle: null }, outcome);
    near(further.dragged!, at(40, 0, 0));
  });

  it("Highlight Collisions leaves the drag where it is and names what it runs into", () => {
    const checked = checkedDrag(dialog({ collision: "highlight", dragged: at(50, 0, 0) }), { component: at(50, 0, 0), handle: null }, outcome);
    near(checked.dragged!, at(50, 0, 0));
    expect(checked.collided).toEqual([3]);
  });

  it("is not checked while copying or in an explosion", () => {
    expect(dragCollision(dialog({ collision: "stop" }))).toBe("stop");
    expect(dragCollision(dialog({ collision: "stop", copyMode: "copy" }))).toBe("none");
    expect(dragCollision(dialog({ collision: "stop", explosion: 1 }))).toBe("none");
  });
});
