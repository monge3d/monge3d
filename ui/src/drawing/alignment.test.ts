// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { alignedViews, alignShift, dragAxes, pasteOrder, snapViewDrag, takesShift, toggledViews, viewRange } from "./sheet";

const box = (x0: number, y0: number, x1: number, y1: number) => ({ min: [x0, y0] as [number, number], max: [x1, y1] as [number, number] });

describe("help lines while a view is dragged", () => {
  const fixed = box(100, 100, 160, 140);

  it("snaps the centre of the dragged view to the centre of another within the tolerance, and draws the line across both", () => {
    // Dragged view 40 x 20 centred at (52, 32); dragged by (0, 87) its centre is at y 119, one off 120.
    const snapped = snapViewDrag(box(32, 22, 72, 42), [fixed], [0, 87], 2);
    expect(snapped.delta).toEqual([0, 88]);
    expect(snapped.lines).toEqual([{ from: [32, 120], to: [160, 120] }]);
  });

  it("snaps an edge to an edge on both axes and lets the drag go when nothing is near", () => {
    const snapped = snapViewDrag(box(0, 0, 10, 10), [fixed], [89, 129.5], 2);
    // Left edge 89 against the left edge 100 is too far; the right edge 99 meets 100. Top 139.5 meets 140.
    expect(snapped.delta).toEqual([90, 130]);
    expect(snapped.lines).toContainEqual({ from: [100, 100], to: [100, 140] });
    expect(snapped.lines).toContainEqual({ from: [90, 140], to: [160, 140] });
    expect(snapViewDrag(box(0, 0, 10, 10), [fixed], [40, 40], 2)).toEqual({ delta: [40, 40], lines: [] });
  });

  it("keeps the nearest match and snaps only along the free axis", () => {
    const free = snapViewDrag(box(0, 0, 10, 10), [fixed], [125.6, 0], 5).delta;
    expect(free[0]).toBeCloseTo(125);
    expect(free[1]).toBe(0);
    const along = snapViewDrag(box(0, 0, 10, 10), [fixed], [125.6, 99], 5, [0]).delta;
    expect(along[0]).toBeCloseTo(125);
    expect(along[1]).toBe(99);
  });

  it("frees both axes of a base view, one of a projected view, none of an auxiliary view", () => {
    expect(dragAxes({ type: "base" })).toEqual([0, 1]);
    expect(dragAxes({ type: "projected", side: "right" })).toEqual([0]);
    expect(dragAxes({ type: "section", side: "above" })).toEqual([1]);
    expect(dragAxes({ type: "projected", side: "right", direction: [0.6, 0.8] })).toEqual([]);
    expect(dragAxes({ type: "projected", side: "right", origin: [1, 2] })).toEqual([0, 1]);
  });
});

describe("View Alignment", () => {
  it("aligns horizontally, vertically, or overlays", () => {
    expect(alignShift("horizontal", [10, 20], [50, 70])).toEqual([0, 50]);
    expect(alignShift("vertical", [10, 20], [50, 70])).toEqual([40, 0]);
    expect(alignShift("overlay", [10, 20], [50, 70])).toEqual([40, 50]);
  });

  it("puts the view on the line square to the line picked, through the stationary point", () => {
    // A line at 45 degrees: the square line through (0, 0) runs along (-1, 1), and (10, 0) goes to (5, -5) on it.
    const shift = alignShift("perpendicular", [10, 0], [0, 0], [[0, 0], [1, 1]])!;
    expect(shift[0]).toBeCloseTo(-5);
    expect(shift[1]).toBeCloseTo(-5);
    expect(alignShift("perpendicular", [10, 0], [0, 0], [[3, 3], [3, 3]])).toBeNull();
    expect(alignShift("perpendicular", [10, 0], [0, 0], null)).toBeNull();
  });

  it("moves a projected view only along the axis of its side", () => {
    expect(takesShift({ type: "base" }, [3, 4])).toBe(true);
    expect(takesShift({ type: "projected", side: "right" }, [3, 0])).toBe(true);
    expect(takesShift({ type: "projected", side: "right" }, [3, 4])).toBe(false);
  });
});

describe("selecting, cutting and pasting several views", () => {
  it("adds a view to the selection or takes it out", () => {
    expect(toggledViews([1, 2], 3)).toEqual([1, 2, 3]);
    expect(toggledViews([1, 2, 3], 2)).toEqual([1, 3]);
  });

  it("pastes parents before their children and drops views gone", () => {
    const views = [{ id: 1 }, { id: 2, parent: 1 }, { id: 3, parent: 2 }, { id: 4 }];
    expect(pasteOrder(views, [3, 2, 9, 1])).toEqual([1, 2, 3]);
    expect(pasteOrder(views, [4, 3])).toEqual([4, 3]);
  });
});

describe("help lines of an alignment already exact", () => {
  it("draws the line when the dragged view is where the edge is, with nothing to snap", () => {
    const snapped = snapViewDrag(box(100, 0, 110, 10), [box(100, 100, 160, 140)], [0, 5], 2, [0]);
    expect(snapped.delta).toEqual([0, 5]);
    expect(snapped.lines).toEqual([{ from: [100, 5], to: [100, 140] }]);
  });

  it("lets the centre win a tie with an edge", () => {
    // The centre (10) is 1 short of the other's left edge (11), the right edge (20) 1 past its centre (19).
    const snapped = snapViewDrag(box(0, 0, 20, 10), [box(11, 100, 27, 110)], [0, 0], 3, [0]);
    expect(snapped.delta[0]).toBe(1);
    expect(snapped.lines).toEqual([{ from: [11, 0], to: [11, 110] }]);
  });

  it("snaps nothing on an axis the view is not free along", () => {
    expect(snapViewDrag(box(0, 0, 10, 10), [box(0, 0, 10, 10)], [1, 1], 5, [])).toEqual({ delta: [1, 1], lines: [] });
  });
});

describe("what an alignment moves", () => {
  const views = [
    { id: 1 },
    { id: 2, parent: 1, type: "projected" as const },
    { id: 3, parent: 2, type: "section" as const },
    { id: 4, parent: 1, type: "detail" as const },
    { id: 5, parent: 1, type: "projected" as const, origin: [10, 10] as [number, number] },
  ];

  it("leaves out a view whose parent is moved too, and names every view that follows", () => {
    const { moved, carried } = alignedViews(views, [3, 1, 2]);
    expect(moved).toEqual([1]);
    expect([...carried].sort()).toEqual([1, 2, 3]);
  });

  it("keeps a detail view and a view placed apart, which stay where they are put", () => {
    expect(alignedViews(views, [1, 4, 5]).moved).toEqual([1, 4, 5]);
    expect(alignedViews(views, [2]).moved).toEqual([2]);
  });
});

describe("a range of views in a list", () => {
  it("runs from the anchor to the view clicked, either way, and is the view alone without an anchor in the list", () => {
    expect(viewRange([1, 2, 3, 4], 2, 4)).toEqual([2, 3, 4]);
    expect(viewRange([1, 2, 3, 4], 3, 1)).toEqual([1, 2, 3]);
    expect(viewRange([1, 2, 3, 4], null, 3)).toEqual([3]);
    expect(viewRange([1, 2, 3, 4], 9, 3)).toEqual([3]);
  });
});
