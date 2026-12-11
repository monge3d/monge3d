// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { PlaneRef, SolveResult } from "../engine/types";
import { describeSketchItem, SketchEditor, type EditorHost, type Modifiers, type SketchItem } from "./editor";
import { Draft, openSketch, storeSketch, type StoredSketch } from "./model";
import { quickPickList, rankPicks, type PickCandidate } from "./picking";

const plane = { type: "datum", name: "XY" } as PlaneRef;
const none = { shift: false, ctrl: false, alt: false } as Modifiers;

/** Two lines meeting at (20, 10) through two end points held by a coincident constraint. */
function corner() {
  const draft = new Draft(openSketch(undefined));
  const across = draft.line([0, 10], [20, 10]);
  const up = draft.line([20, 10], [20, 30]);
  const coincident = draft.constrain("coincident", [across.p2!, up.p1!]);
  const host: EditorHost = {
    solve: async (sketch): Promise<SolveResult> => ({ sketch, solved: true, dof: 0, failed: [], redundant: [] }) as unknown as SolveResult,
    unitsPerPixel: () => 0.1,
    changed: () => {},
  };
  const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
  const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
  const box: PickCandidate = { item: { kind: "constraint", id: coincident }, tier: "annotation", d: 0 };
  return { editor, across, up, coincident, box, xAxis: draft.data.csys.x, data: draft.data };
}

const entity = (id: number): SketchItem => ({ kind: "entity", id });

describe("rankPicks", () => {
  const point: PickCandidate = { item: entity(5), tier: "point", d: 3 };
  const curve: PickCandidate = { item: entity(7), tier: "curve", d: 0.5 };
  const symbol: PickCandidate = { item: { kind: "constraint", id: 9 }, tier: "annotation", d: 0 };
  const axis: PickCandidate = { item: entity(2), tier: "axis", d: 0 };

  it("puts a point drawn under a symbol before it, and a symbol under the cursor before a point merely within reach", () => {
    expect(rankPicks([symbol, curve, point], [])[0]).toEqual(entity(5));
    expect(rankPicks([symbol, curve, point], [entity(2)])[0]).toEqual(entity(5));
    const near: PickCandidate = { ...point, d: 7 };
    expect(rankPicks([near, symbol], [])[0]).toEqual(symbol.item);
    expect(rankPicks([near, symbol], [entity(2)])[0]).toEqual(symbol.item);
  });

  it("lets a connection's box give way to the point it joins, unless constraints are selected", () => {
    const box: PickCandidate = { item: { kind: "constraint", id: 9 }, tier: "box", d: 0 };
    const joined: PickCandidate = { ...point, d: 7 };
    expect(rankPicks([box, joined], [])[0]).toEqual(entity(5));
    expect(rankPicks([box, joined], [entity(2)])[0]).toEqual(entity(5));
    expect(rankPicks([box, joined], [{ kind: "constraint", id: 4 }])[0]).toEqual(box.item);
  });

  it("gives the click to a symbol at its edge beside a selected curve", () => {
    const edge: PickCandidate = { item: entity(7), tier: "curve", d: 5.5 };
    expect(rankPicks([edge, symbol], [entity(7)])[0]).toEqual(symbol.item);
    expect(rankPicks([edge, symbol], [{ kind: "constraint", id: 4 }])[0]).toEqual(symbol.item);
  });

  it("orders the same whatever order the candidates come in", () => {
    const a: PickCandidate = { item: entity(20), tier: "point", d: 5.2 };
    const b: PickCandidate = { item: entity(21), tier: "point", d: 5.9, minor: true };
    const c: PickCandidate = { item: entity(22), tier: "point", d: 6.4 };
    const orders = [[a, b, c], [c, b, a], [b, a, c], [c, a, b], [a, c, b], [b, c, a]].map((list) => rankPicks(list, []));
    for (const order of orders) expect(order).toEqual(orders[0]);
  });

  it("puts the axes last among the geometry, and after the symbols whatever is selected", () => {
    expect(rankPicks([axis, curve], [])[0]).toEqual(entity(7));
    expect(rankPicks([axis, symbol], [entity(7)])[0]).toEqual(symbol.item);
    expect(rankPicks([axis, symbol], [])[0]).toEqual(symbol.item);
  });

  it("takes what is selected first when it is to be removed", () => {
    expect(rankPicks([point, curve], [entity(7)], true)[0]).toEqual(entity(7));
    expect(rankPicks([point, curve], [entity(7)])[0]).toEqual(entity(5));
  });

  it("ranks a hidden dimension handle after what lies under it", () => {
    const hidden: PickCandidate = { item: { kind: "constraint", id: 3 }, tier: "hidden", d: 0 };
    expect(rankPicks([hidden, curve], [])[0]).toEqual(entity(7));
    expect(rankPicks([hidden, axis], [])[0]).toEqual(entity(2));
  });

  it("lets the origin give way to a point of the profile as near", () => {
    const origin: PickCandidate = { item: entity(1), tier: "point", d: 0.2, minor: true };
    const own: PickCandidate = { item: entity(12), tier: "point", d: 0.6 };
    expect(rankPicks([origin, own], [])[0]).toEqual(entity(12));
  });

  it("leaves hidden handles and found relations out of the Pick List", () => {
    const hidden: PickCandidate = { item: { kind: "constraint", id: 3 }, tier: "hidden", d: 0 };
    const found: PickCandidate = { item: { kind: "found", key: "h:1" }, tier: "annotation", d: 0 };
    expect(quickPickList([hidden, found, curve, point], [])).toEqual([entity(5), entity(7)]);
  });
});

describe("picking in a sketch", () => {
  it("gives the corner point after an axis, not the coincident drawn on it, and Quick Dimension then dimensions the point to the axis", async () => {
    const { editor, across, box, xAxis } = corner();
    editor.select(entity(xAxis), false);
    const picked = editor.pickAmong([20.1, 10.1], [box]);
    expect(picked).toEqual(entity(across.p2!));
    editor.select(picked as SketchItem, false);
    editor.setTool("dimension");
    expect(editor.current.selection).toEqual([entity(xAxis), entity(across.p2!)]);
    editor.pointer("down", [30, 5], none);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const created = editor.current.data.constraints.find((constraint) => constraint.refs.includes(xAxis));
    expect(created?.refs).toContain(across.p2!);
    expect(created?.value).toBeCloseTo(10);
  });

  it("gives the point with nothing selected, and the coincident once a constraint is selected", () => {
    const { editor, across, box, coincident } = corner();
    expect(editor.pickAmong([20, 10], [box])).toEqual(entity(across.p2!));
    editor.select({ kind: "constraint", id: coincident }, false);
    expect(editor.pickAmong([20, 10], [box])).toEqual({ kind: "constraint", id: coincident });
  });

  it("takes the point at a corner inside Quick Dimension, and a line for Parallel", () => {
    const { editor, across, up } = corner();
    editor.setTool("dimension");
    editor.pointer("down", [20, 10], none);
    expect(editor.current.selection).toEqual([entity(across.p2!)]);
    editor.setTool("constraint", { constraintKind: "parallel" });
    editor.pointer("down", [20, 10.3], none);
    expect(editor.current.selection).toEqual([entity(up.id)]);
  });

  it("lists every object at a crowded corner by name, the points first and the curves last", () => {
    const { editor, across, up, box, coincident, data } = corner();
    const listed = editor.pickList([20, 10], [box]);
    expect(listed.slice(0, 2).map((item) => item.id).sort()).toEqual([across.p2!, up.p1!].sort());
    expect(listed).toContainEqual({ kind: "constraint", id: coincident });
    expect(listed).toContainEqual(entity(across.id));
    expect(listed.at(-1)).not.toEqual({ kind: "constraint", id: coincident });
    expect(listed.map((item) => describeSketchItem(data, item))).toContain("Coincident: End Point of Line " + across.id + ", Start Point of Line " + up.id);
  });

  it("lists only what the step takes inside a command, and a row chosen acts as its click", () => {
    const { editor, across, box } = corner();
    editor.setTool("dimension");
    const listed = editor.pickList([20, 10], [box]);
    expect(listed.every((item) => item.kind === "entity")).toBe(true);
    editor.choose(entity(across.id), [20, 10]);
    expect(editor.current.selection).toEqual([entity(across.id)]);
    editor.setTool("constraint", { constraintKind: "coincident" });
    expect(editor.pickList([20, 10], []).every((item) => editor.current.data.entities.find((other) => other.id === item.id)?.type === "point")).toBe(true);
  });

  it("takes out the selected line under a Shift press at a corner, not the point nearer", () => {
    const { editor, across, up } = corner();
    editor.select(entity(across.id), false);
    editor.select(entity(up.id), false);
    editor.pointer("down", [19.8, 10], { ...none, shift: true });
    editor.pointer("up", [19.8, 10], { ...none, shift: true });
    expect(editor.current.selection).toEqual([entity(up.id)]);
  });

  it("lets a Shift click on a symbol drawn beside the selection take it out, and a hidden handle let the curve under it be taken", () => {
    const { editor, across, box, coincident } = corner();
    editor.select({ kind: "constraint", id: coincident }, false);
    expect(editor.pickAmong([20, 10], [box], true)).toEqual({ kind: "constraint", id: coincident });
    const hidden: PickCandidate = { item: { kind: "constraint", id: 99 }, tier: "hidden", d: 0 };
    editor.select(entity(across.id), false);
    expect(editor.pickAmong([10, 10], [hidden])).toEqual(entity(across.id));
  });

  it("takes the curve first then the point for Point on Curve", async () => {
    const { editor, across, up } = corner();
    editor.setTool("constraint", { constraintKind: "pointOnCurve" });
    editor.pointer("down", [10, 10.2], none);
    editor.pointer("up", [10, 10.2], none);
    expect(editor.current.selection).toEqual([entity(across.id)]);
    editor.pointer("down", [20, 30], none);
    editor.pointer("up", [20, 30], none);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const created = editor.current.data.constraints.find((constraint) => constraint.refs.includes(across.id) && constraint.refs.includes(up.p2!));
    expect(created?.type).toBe("pointOnLine");
  });
});
