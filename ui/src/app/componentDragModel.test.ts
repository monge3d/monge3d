// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";

import type { AssemblyComponent, DragResult, Vec3 } from "../engine/types";
import { ComponentDrag, dragMotion, movedComponentAt, movedComponentPath, moveLevel, type ComponentDragActions } from "./componentDragModel";
import { movedBy } from "./spaceMoveModel";

const at = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const near = (a: readonly number[], b: readonly number[]) => a.forEach((value, i) => expect(value).toBeCloseTo(b[i]!, 9));
const point = (matrix: readonly number[], p: Vec3): number[] => movedBy(matrix, at(...p)).slice(12, 15);

describe("the component a pick moves", () => {
  it("is the component of the displayed assembly that holds the occurrence, whatever its depth", () => {
    const level = moveLevel(null, false);
    expect(movedComponentPath([4], level)).toEqual([4]);
    expect(movedComponentPath([4, 7, 9], level)).toEqual([4]);
    expect(movedComponentPath([], level)).toBeNull();
  });

  it("is the component directly under a subassembly work part, nothing outside it", () => {
    const level = moveLevel({ occurrence: [4] }, true);
    expect(level).toEqual([4]);
    expect(movedComponentPath([4, 7], level)).toEqual([4, 7]);
    expect(movedComponentPath([4, 7, 9, 2], level)).toEqual([4, 7]);
    expect(movedComponentPath([4], level)).toBeNull();
    expect(movedComponentPath([5, 7], level)).toBeNull();
  });

  it("is a component of the displayed assembly while the work part holds no components", () => {
    expect(movedComponentPath([4, 7], moveLevel({ occurrence: [4, 7] }, false))).toEqual([4]);
  });
});

describe("the component moved, where it stands", () => {
  const node = (id: number, path: number[], matrix: number[], children: AssemblyComponent[] = [], extra: Partial<AssemblyComponent> = {}) => ({ id, path, matrix, children, ...extra }) as AssemblyComponent;
  // A quarter turn about Z, then up to (200, 100, 50).
  const turned = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 200, 100, 50, 1];
  const brick = node(7, [4, 7], at(20, 5, 10), [], { position: "partiallyConstrained" });
  const tree = [node(4, [4], turned, [node(6, [4, 6], at(0, 0, 0)), brick]), node(5, [5], at(1, 2, 3))];

  it("is the component of the displayed assembly as the engine has it", () => {
    expect(movedComponentAt(tree, [], 5, turned)).toBe(tree[1]);
  });

  it("is a component of a subassembly work part placed in the displayed assembly, its state kept", () => {
    const found = movedComponentAt(tree, [4], 7, turned)!;
    near(found.matrix.slice(12, 15), [195, 120, 60]);
    near(found.matrix.slice(0, 3), [0, 1, 0]);
    expect(found.position).toBe("partiallyConstrained");
    expect(brick.matrix).toEqual(at(20, 5, 10));
  });

  it("is nothing for an id the level does not hold", () => {
    expect(movedComponentAt(tree, [4], 5, turned)).toBeUndefined();
    expect(movedComponentAt(tree, [9], 7, turned)).toBeUndefined();
  });
});

describe("the motion a drag asks for", () => {
  it("is the cursor's travel when the component may slide", () => {
    near(dragMotion([1, 2, 3], [4, 2, 3], { count: 3, translations: [[1, 0, 0], [0, 1, 0]], rotations: [{ axis: [0, 0, 1], point: [0, 0, 0] }] }), at(3, 0, 0));
    near(dragMotion([1, 2, 3], [4, 6, 3], undefined), at(3, 4, 0));
  });

  it("is a turn about the free axis when the constraints leave only turns", () => {
    const motion = dragMotion([20, 10, 5], [10, 20, 0], { count: 1, translations: [], rotations: [{ axis: [0, 0, 1], point: [10, 10, 0] }] });
    near(point(motion, [20, 10, 5]), [10, 20, 5]);
    near(point(motion, [10, 10, 7]), [10, 10, 7]);
  });
});

describe("a press on a component", () => {
  const solved = (matrix: number[]): DragResult => ({ components: [{ id: 2, transform: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, matrix }, { id: 3, transform: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, matrix: at(0, 0, 50) }], solved: true, timedOut: false });
  const actions = (answer: (matrix: number[]) => DragResult = solved) => {
    const shown: (ReadonlyMap<number, number[]> | null)[] = [];
    const made = {
      solve: vi.fn<ComponentDragActions["solve"]>(async (_id, matrix) => answer(matrix)),
      commit: vi.fn<ComponentDragActions["commit"]>(async () => undefined),
      show: vi.fn((placed: ReadonlyMap<number, number[]> | null) => void shown.push(placed)),
    } satisfies ComponentDragActions;
    return { made, shown };
  };

  it("released without moving is a click: the engine is asked nothing and nothing is drawn", async () => {
    const { made } = actions();
    const drag = new ComponentDrag(2, at(10, 0, 0), made);
    await drag.end();
    expect(drag.dragging).toBe(false);
    expect(made.solve).not.toHaveBeenCalled();
    expect(made.commit).not.toHaveBeenCalled();
    expect(made.show).not.toHaveBeenCalled();
  });

  it("moved, is solved and drawn where the engine puts it, then kept by one request at the release", async () => {
    // The engine keeps the component on its plane: the lift asked is taken away.
    const { made, shown } = actions((matrix) => solved(at(matrix[12]!, matrix[13]!, 0)));
    const drag = new ComponentDrag(2, at(10, 0, 0), made);
    drag.move(at(5, 0, 8));
    await drag.end();
    expect(made.solve).toHaveBeenCalledTimes(1);
    near(made.solve.mock.calls[0]![1], at(15, 0, 8));
    near(shown[0]!.get(2)!, at(15, 0, 0));
    expect(shown[0]!.get(3)).toEqual(at(0, 0, 50));
    expect(made.commit).toHaveBeenCalledTimes(1);
    near(made.commit.mock.calls[0]![1], at(15, 0, 0));
    expect(shown.at(-1)).toBeNull();
  });

  it("solves one place at a time, the latest, from the last answer", async () => {
    let release: () => void = () => undefined;
    const { made } = actions();
    made.solve.mockImplementationOnce(async (_id, matrix) => {
      await new Promise<void>((resolve) => (release = resolve));
      return solved(matrix);
    });
    const drag = new ComponentDrag(2, at(0, 0, 0), made);
    drag.move(at(1, 0, 0));
    drag.move(at(2, 0, 0));
    drag.move(at(3, 0, 0));
    expect(made.solve).toHaveBeenCalledTimes(1);
    release();
    await drag.end();
    expect(made.solve).toHaveBeenCalledTimes(2);
    near(made.solve.mock.calls[1]![1], at(3, 0, 0));
    expect(made.solve.mock.calls[1]![2]?.[0]?.matrix).toEqual(at(1, 0, 0));
    near(made.commit.mock.calls[0]![1], at(3, 0, 0));
  });

  it("held by its constraints, it stays where it was and nothing is kept", async () => {
    const { made } = actions(() => solved(at(10, 0, 0)));
    const drag = new ComponentDrag(2, at(10, 0, 0), made);
    drag.move(at(5, 5, 0));
    await drag.end();
    expect(made.commit).not.toHaveBeenCalled();
  });

  it("cancelled, draws the components back where they are and keeps nothing", async () => {
    const { made, shown } = actions();
    const drag = new ComponentDrag(2, at(0, 0, 0), made);
    drag.move(at(4, 0, 0));
    drag.cancel();
    await Promise.resolve();
    expect(made.commit).not.toHaveBeenCalled();
    expect(shown.at(-1)).toBeNull();
  });
});
