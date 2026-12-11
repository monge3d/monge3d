// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { cellOf, expandedLayout, findSavedLayout, freshReplacement, newLayout, replacementIn, readSavedLayouts, replaced, resizedLayout, separatorsOf, shownName, splits, storedLayout, viewNames, withLockToggled, withSynchronized, withWork, type SavedLayout } from "./layouts";

describe("synchronized views and locked rotations", () => {
  it("ties the group of the view Synchronize Views is chosen in, switches to the other group from a view of it, and unties from the same group", () => {
    const layout = newLayout("L4");
    expect(withSynchronized(layout, 0).synchronized).toBe("orthogonal");
    expect(withSynchronized(layout, 1).synchronized).toBe("pictorial");
    expect(withSynchronized(withSynchronized(layout, 0), 1).synchronized).toBe("pictorial");
    expect("synchronized" in withSynchronized(withSynchronized(layout, 0), 2)).toBe(false);
  });

  it("keeps both in the window: a saved layout stores neither, a new layout has neither, Replace View and Work View keep them on their cells", () => {
    const tied = withLockToggled(withSynchronized(newLayout("L4"), 0), 2);
    const saved = storedLayout({ name: "Lay1", layout: tied, cameras: [] }).layout;
    expect("synchronized" in saved || "locked" in saved).toBe(false);
    expect(newLayout("L4").locked).toBeUndefined();
    expect(replaced(tied, { view: "left" }, 2).locked).toEqual([2]);
    expect(withWork(tied, 0)).toMatchObject({ synchronized: "orthogonal", locked: [2] });
    expect(expandedLayout(tied, 2)).toMatchObject({ synchronized: "orthogonal", locked: [2] });
  });

  it("toggles Lock Rotations on a view, and appends the lock to the view name", () => {
    const layout = newLayout("L4");
    const locked = withLockToggled(layout, 2);
    expect(locked.locked).toEqual([2]);
    expect(shownName(locked, 2)).toBe("Front Lock Rotations");
    expect(shownName(locked, 1)).toBe("Isometric");
    expect(withLockToggled(locked, 2).locked).toEqual([]);
  });
});

describe("the Replace View dialog across windows", () => {
  const l4 = { ...newLayout("L4"), work: 3 };

  it("opens on the Work View of its window", () => {
    expect(freshReplacement(1, l4)).toEqual({ window: 1, layout: "L4", target: 3, by: "view:top", fit: true });
    expect(freshReplacement(2, undefined).target).toBe(0);
  });

  it("is kept in its window and starts again in another one", () => {
    const state = { ...freshReplacement(1, l4), target: 0, by: "view:left", fit: false };
    expect(replacementIn(state, 1, l4)).toBe(state);
    expect(replacementIn(state, 2, newLayout("L2"))).toEqual(freshReplacement(2, newLayout("L2")));
  });

  it("starts again when the layout no longer has its view", () => {
    const state = freshReplacement(1, l4);
    expect(replacementIn(state, 1, newLayout("L2"))).toEqual(freshReplacement(1, newLayout("L2")));
    expect(replacementIn(state, 1, undefined)).toEqual(freshReplacement(1, undefined));
  });

  it("starts again when the layout changes, even where its view index still exists", () => {
    const state = { ...freshReplacement(1, l4), target: 1, by: "view:left" };
    const l9 = newLayout("L9");
    expect(replacementIn(state, 1, l9)).toEqual(freshReplacement(1, l9));
  });
});

describe("view layouts", () => {
  it("makes L4 as default four views, Top and Isometric above Front and Right, the isometric view taking the commands", () => {
    const layout = newLayout("L4");
    expect(layout.views).toEqual(["top", "isometric", "front", "right"]);
    expect(viewNames(layout)).toEqual(["Top", "Isometric", "Front", "Right"]);
    expect(layout.work).toBe(1);
    expect(layout.columns).toEqual([0.5, 0.5]);
    expect(layout.rows).toEqual([0.5, 0.5]);
    expect(splits(layout)).toBe(true);
  });

  it("treats L1 as the plain window", () => {
    expect(splits(newLayout("L1"))).toBe(false);
    expect(splits(undefined)).toBe(false);
    expect(newLayout("L2").views).toHaveLength(2);
  });

  it("numbers the views row by row", () => {
    const layout = newLayout("L4");
    expect(cellOf(layout, 0)).toEqual({ column: 0, row: 0, columns: 1, rows: 1 });
    expect(cellOf(layout, 1)).toEqual({ column: 1, row: 0, columns: 1, rows: 1 });
    expect(cellOf(layout, 3)).toEqual({ column: 1, row: 1, columns: 1, rows: 1 });
    expect(cellOf(newLayout("L2"), 1)).toEqual({ column: 1, row: 0, columns: 1, rows: 1 });
  });

  it("makes L3 with the trimetric view down the left beside Top and Front", () => {
    const layout = newLayout("L3");
    expect(layout.views).toEqual(["trimetric", "top", "front"]);
    expect(layout.work).toBe(0);
    expect(cellOf(layout, 0)).toEqual({ column: 0, row: 0, columns: 1, rows: 2 });
    expect(cellOf(layout, 2)).toEqual({ column: 1, row: 1, columns: 1, rows: 1 });
  });

  it("makes L6 and L9 by growing L4, every standard view shown in L9", () => {
    const six = newLayout("L6");
    expect([six.columns.length, six.rows.length]).toEqual([3, 2]);
    expect(six.views.slice(0, 2)).toEqual(["top", "isometric"]);
    expect(viewNames(newLayout("L9"))[8]).toBe("Isometric#");
    expect(six.work).toBe(1);
    const nine = newLayout("L9");
    expect([nine.columns.length, nine.rows.length]).toEqual([3, 3]);
    expect(new Set(nine.views).size).toBe(8);
    expect(cellOf(nine, 8)).toEqual({ column: 2, row: 2, columns: 1, rows: 1 });
  });

  it("does not cut a view that spans a separator", () => {
    expect(separatorsOf(newLayout("L4"))).toEqual([
      { axis: "columns", index: 0, along: 0 },
      { axis: "columns", index: 0, along: 1 },
      { axis: "rows", index: 0, along: 0 },
      { axis: "rows", index: 0, along: 1 },
    ]);
    expect(separatorsOf(newLayout("L3"))).toEqual([
      { axis: "columns", index: 0, along: 0 },
      { axis: "columns", index: 0, along: 1 },
      { axis: "rows", index: 0, along: 1 },
    ]);
    expect(separatorsOf(newLayout("L2"))).toEqual([{ axis: "columns", index: 0, along: 0 }]);
  });

  it("changes the Work View only to a view that exists", () => {
    const layout = newLayout("L4");
    expect(withWork(layout, 2).work).toBe(2);
    expect(withWork(layout, 7)).toBe(layout);
  });

  it("replaces the view of the Work View, or of a given cell", () => {
    const layout = newLayout("L4");
    expect(replaced(layout, { view: "back" }).views).toEqual(["top", "back", "front", "right"]);
    expect(viewNames(replaced(layout, { view: "back" }))).toEqual(["Top", "Back", "Front", "Right"]);
    expect(replaced(layout, { view: "bottom" }, 0).views[0]).toBe("bottom");
    expect(replaced(layout, { view: "bottom" }, 9)).toBe(layout);
  });

  it("appends # to the name of a view already in the layout", () => {
    const layout = newLayout("L4");
    const twice = replaced(layout, { view: "top" }, 3);
    expect(twice.views).toEqual(["top", "isometric", "front", "top"]);
    expect(viewNames(twice)).toEqual(["Top", "Isometric", "Front", "Top#"]);
    expect(viewNames(replaced(twice, { view: "top" }, 2))).toEqual(["Top", "Isometric", "Top##", "Top#"]);
    expect(viewNames(replaced(layout, { view: "top" }, 0))).toEqual(["Top", "Isometric", "Front", "Right"]);
  });

  it("puts a saved view in a cell under its name, the cell keeping its standard view for the engine", () => {
    const layout = replaced(newLayout("L4"), { saved: "Detail" }, 2);
    expect(layout.views).toEqual(["top", "isometric", "front", "right"]);
    expect(viewNames(layout)).toEqual(["Top", "Isometric", "Detail", "Right"]);
    expect(viewNames(replaced(layout, { saved: "detail" }, 0))).toEqual(["detail#", "Isometric", "Detail", "Right"]);
    expect(storedLayout({ name: "Review", layout, cameras: layout.views.map(() => camera) }).layout).not.toHaveProperty("names");
  });

  it("expands a view, which becomes the Work View, and gives the layout back when expanded again", () => {
    const layout = newLayout("L4");
    const expanded = expandedLayout(layout, 3);
    expect(expanded.expanded).toBe(3);
    expect(expanded.work).toBe(3);
    expect(expandedLayout(expanded, 3).expanded).toBeUndefined();
    expect(expandedLayout(expanded, 3).work).toBe(3);
    expect(expandedLayout(expanded, 0).expanded).toBe(0);
    expect(expandedLayout(layout, 9)).toBe(layout);
  });

  it("moves one separator, leaving the other axis alone", () => {
    const layout = resizedLayout(newLayout("L4"), "columns", 0, 0.2);
    expect(layout.columns[0]).toBeCloseTo(0.7);
    expect(layout.columns[1]).toBeCloseTo(0.3);
    expect(layout.rows).toEqual([0.5, 0.5]);
  });
});

const camera = { orientation: [0, 0, 0, 1] as [number, number, number, number], centre: [1, 2, 3] as [number, number, number], half: 50 };
const saved = (name: string, layout = newLayout("L2")): SavedLayout => ({ name, layout: { ...layout, title: name }, cameras: layout.views.map(() => camera) });

describe("layouts saved under a name", () => {
  it("finds a layout by its name whatever its case, and gives the engine what it keeps, without the title", () => {
    const list = [saved("Review"), saved("Side", newLayout("L4"))];
    expect(findSavedLayout(list, " SIDE ")?.layout.name).toBe("L4");
    const stored = storedLayout(list[1]!);
    expect(stored.layout).toEqual({ name: "L4", views: ["top", "isometric", "front", "right"], work: 1, columns: [0.5, 0.5], rows: [0.5, 0.5] });
    expect(readSavedLayouts(JSON.parse(JSON.stringify([stored])))).toEqual([list[1]]);
  });

  it("reads back what it wrote, and drops a layout that is not well formed, not the others", () => {
    const good = saved("Review", newLayout("L6"));
    const read = readSavedLayouts(JSON.parse(JSON.stringify([good, { ...good, name: "" }, { ...saved("Bad"), cameras: [] }, { ...saved("Odd"), layout: { ...newLayout("L2"), name: "L5" } }, saved("review")])));
    expect(read).toEqual([good]);
    expect(readSavedLayouts("nothing")).toEqual([]);
    expect(readSavedLayouts([{ ...saved("Wide"), layout: { ...newLayout("L2"), columns: [1, -1] } }])).toEqual([]);
  });
});
