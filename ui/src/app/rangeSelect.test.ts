// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it } from "vitest";
import { anchorOf, arrowPick, pickRow, rowsBetween, rowsPicked, setAnchor } from "./rangeSelect";

const rows = ["a", "b", "c", "d", "e"];
const plain = { shift: false, toggle: false };
const shift = { shift: true, toggle: false };

describe("rowsBetween", () => {
  it("includes both ends, whichever comes first", () => {
    expect(rowsBetween(rows, "b", "d")).toEqual(["b", "c", "d"]);
    expect(rowsBetween(rows, "d", "b")).toEqual(["b", "c", "d"]);
  });
  it("is the clicked row alone with no anchor or a hidden one", () => {
    expect(rowsBetween(rows, undefined, "c")).toEqual(["c"]);
    expect(rowsBetween(rows, "gone", "c")).toEqual(["c"]);
  });
  it("leaves out rows that are not shown, such as the children of a collapsed row", () => {
    expect(rowsBetween(["a", "b", "e"], "a", "e")).toEqual(["a", "b", "e"]);
  });
});

describe("pickRow", () => {
  beforeEach(() => {
    setAnchor("part", undefined);
    setAnchor("assembly", undefined);
  });
  it("sets the anchor on a plain or Ctrl click", () => {
    expect(pickRow("part", rows, "b", plain)).toEqual({ keys: ["b"], mode: "replace" });
    expect(anchorOf("part")).toBe("b");
    expect(pickRow("part", rows, "d", { shift: false, toggle: true })).toEqual({ keys: ["d"], mode: "toggle" });
    expect(anchorOf("part")).toBe("d");
  });
  it("extends from the anchor on Shift and keeps it", () => {
    pickRow("part", rows, "b", plain);
    expect(pickRow("part", rows, "d", shift)).toEqual({ keys: ["b", "c", "d"], mode: "replace" });
    expect(pickRow("part", rows, "a", shift)).toEqual({ keys: ["a", "b"], mode: "replace" });
    expect(anchorOf("part")).toBe("b");
  });
  it("adds the range with Shift and Ctrl", () => {
    pickRow("part", rows, "a", plain);
    expect(pickRow("part", rows, "c", { shift: true, toggle: true })).toEqual({ keys: ["a", "b", "c"], mode: "add" });
  });
  it("keeps one anchor per navigator", () => {
    pickRow("part", rows, "b", plain);
    expect(pickRow("assembly", rows, "d", shift).keys).toEqual(["d"]);
  });
  it("counts a packed row as one row", () => {
    const shown = ["plate", "screw/1", "spacer"];
    pickRow("part", shown, "plate", plain);
    expect(pickRow("part", shown, "spacer", shift).keys).toEqual(shown);
  });
});

describe("arrowPick", () => {
  beforeEach(() => {
    setAnchor("part", undefined);
  });
  it("picks the next row going down and the previous going up", () => {
    pickRow("part", rows, "b", plain);
    expect(arrowPick("part", rows, ["b"], "ArrowDown", false)).toEqual({ keys: ["c"], mode: "replace" });
    expect(arrowPick("part", rows, ["c"], "ArrowUp", false)).toEqual({ keys: ["b"], mode: "replace" });
    expect(anchorOf("part")).toBe("b");
  });
  it("does nothing with no selection or at either end", () => {
    expect(arrowPick("part", rows, [], "ArrowDown", false)).toBeNull();
    expect(arrowPick("part", rows, ["e"], "ArrowDown", false)).toBeNull();
    expect(arrowPick("part", rows, ["a"], "ArrowUp", false)).toBeNull();
  });
  it("reaches the DCS row above the first feature", () => {
    const tree = ["f:0", "f:1", "f:2"];
    pickRow("part", tree, "f:1", plain);
    expect(arrowPick("part", tree, ["f:1"], "ArrowUp", false)).toEqual({ keys: ["f:0"], mode: "replace" });
    pickRow("part", tree, "f:1", plain);
    expect(arrowPick("part", tree, ["f:1"], "ArrowUp", true)?.keys).toEqual(["f:0", "f:1"]);
  });
  it("skips rows that are not shown", () => {
    expect(arrowPick("part", ["a", "b", "e"], ["b"], "ArrowDown", false)?.keys).toEqual(["e"]);
  });
  it("extends from the anchor with Shift, one row further each time", () => {
    pickRow("part", rows, "b", plain);
    expect(arrowPick("part", rows, ["b"], "ArrowDown", true)?.keys).toEqual(["b", "c"]);
    expect(arrowPick("part", rows, ["b", "c"], "ArrowDown", true)?.keys).toEqual(["b", "c", "d"]);
    expect(arrowPick("part", rows, ["b", "c", "d"], "ArrowUp", true)?.keys).toEqual(["b", "c"]);
  });
  it("starts from the edge of a selection made without the keyboard", () => {
    setAnchor("part", undefined);
    pickRow("part", rows, "e", plain);
    expect(arrowPick("part", rows, ["b", "c"], "ArrowDown", false)?.keys).toEqual(["d"]);
  });
});

describe("rowsPicked", () => {
  const many = (count: number) => Array.from({ length: count }, (_, index) => `1/${index}`);
  const since = (start: number) => performance.now() - start;
  const best = (run: () => unknown) => Math.min(...[0, 1, 2].map(() => { const start = performance.now(); run(); return since(start); }));

  it("keeps the order of the rows, whatever the order of the keys", () => {
    expect(rowsPicked(rows, ["d", "b", "zz"], (row) => row)).toEqual(["b", "d"]);
  });
  it("picks a range over 20000 rows in the order shown, in time that grows no faster than 8 times for 4 times the rows", () => {
    const all = many(20000);
    const picked = rowsPicked(all, rowsBetween(all, all[0], all[19999]!), (row) => row);
    expect(picked).toEqual(all);
    const small = many(5000);
    const timeSmall = best(() => rowsPicked(small, small, (row) => row));
    const timeBig = best(() => rowsPicked(all, all, (row) => row));
    expect(timeBig).toBeLessThan(8 * Math.max(timeSmall, 1));
  });
  it("lets the arrow keys read 20000 selected rows without a lookup in a list per row", () => {
    const all = many(20000);
    const pick = arrowPick("assembly", all, all.slice(0, 19000), "ArrowDown", false);
    expect(pick?.keys).toEqual(["1/19000"]);
  });
});
