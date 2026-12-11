// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { PlaneRef, SolveResult } from "../engine/types";
import { setLanguage, tm } from "../i18n/i18n";
import { constraintStatus, SketchEditor } from "./editor";
import { droppedMessage, dropInferred, inferEqual } from "./equal";
import { Draft, openSketch, storeSketch, type SketchData, type StoredSketch } from "./model";

describe("equal size inferred while drawing", () => {
  it("gives a line about as long as another that length, along the direction drawn", () => {
    const draft = new Draft(openSketch(undefined));
    const existing = draft.line([10, 10], [40, 50]);
    const equal = inferEqual(draft.data, "line", [100, 0], [100.6, 50.4], 1);
    expect(equal?.type).toBe("equal");
    expect(equal?.other).toBe(existing.id);
    expect(Math.hypot(equal!.at[0] - 100, equal!.at[1])).toBeCloseTo(50, 9);
    expect(equal!.at[1] / (equal!.at[0] - 100)).toBeCloseTo(50.4 / 0.6, 9);
  });

  it("takes the nearest length within reach, and none beyond it", () => {
    const draft = new Draft(openSketch(undefined));
    draft.line([10, 10], [30, 10]);
    const closer = draft.line([10, 30], [30.8, 30]);
    expect(inferEqual(draft.data, "line", [0, 100], [20.5, 100], 1)?.other).toBe(closer.id);
    expect(inferEqual(draft.data, "line", [0, 100], [25, 100], 1)).toBeNull();
  });

  it("takes no size more than a few hundredths away, however far the snap reaches", () => {
    const draft = new Draft(openSketch(undefined));
    draft.circle([0, 0], 22);
    expect(inferEqual(draft.data, "round", [100, 0], [130, 0], 10)).toBeNull();
    expect(inferEqual(draft.data, "round", [100, 0], [122.5, 0], 10)?.type).toBe("equalRadius");
  });

  it("gives an arc or circle about as large as another its radius, and never a line's length", () => {
    const draft = new Draft(openSketch(undefined));
    draft.line([0, 0], [12, 0]);
    const circle = draft.circle([50, 50], 8);
    const equal = inferEqual(draft.data, "round", [100, 100], [100, 108.2], 1);
    expect(equal).toEqual({ type: "equalRadius", other: circle.id, at: [100, 108] });
    expect(inferEqual(draft.data, "round", [100, 100], [111.8, 100], 1)).toBeNull();
  });

  it("never takes the size of a sketch axis", () => {
    const draft = new Draft(openSketch(undefined));
    expect(inferEqual(draft.data, "line", [0, 0], [10, 0], 1e9)).toBeNull();
  });
});

describe("the status line with the found relations", () => {
  const data = (() => {
    const draft = new Draft(openSketch(undefined));
    draft.line([10, 10], [40, 10]);
    return draft.data;
  })();

  it("adds the freedoms left once the found relations hold, when they remove some", () => {
    expect(constraintStatus({ solved: true, dof: 4, redundant: [], data, withFound: { dof: 3, status: null } })).toBe("Sketch needs 4 constraints, 3 if the found relations are kept");
    expect(constraintStatus({ solved: true, dof: 4, redundant: [], data, withFound: { dof: 4, status: null } })).toBe("Sketch needs 4 constraints");
    expect(constraintStatus({ solved: true, dof: 4, redundant: [], data, withFound: null })).toBe("Sketch needs 4 constraints");
  });
});

describe("inferred equal relations the other constraints repeat or contradict", () => {
  /**
   * An engine that knows only lengths and Equal Length: lines tied by equals with two dimensions
   * are redundant, or in conflict when the dimensions differ, every relation of the group blamed.
   */
  const engine = async (sketch: Pick<SketchData, "entities" | "constraints">): Promise<SolveResult> => {
    const parent = new Map<number, number>();
    const root = (id: number): number => (parent.has(id) ? root(parent.get(id)!) : id);
    for (const constraint of sketch.constraints) {
      if (constraint.type !== "equal") continue;
      const [x, y] = [root(constraint.refs[0]!), root(constraint.refs[1]!)];
      if (x !== y) parent.set(x, y);
    }
    const failed: number[] = [];
    const redundant: number[] = [];
    const tops = new Set(sketch.constraints.filter((constraint) => constraint.type === "length").map((constraint) => root(constraint.refs[0]!)));
    for (const top of tops) {
      const members = sketch.constraints.filter((constraint) => (constraint.type === "length" || constraint.type === "equal") && root(constraint.refs[0]!) === top);
      const lengths = members.filter((constraint) => constraint.type === "length");
      if (new Set(lengths.map((constraint) => constraint.value)).size > 1) failed.push(...members.map((constraint) => constraint.id));
      else if (lengths.length > 1) redundant.push(...members.map((constraint) => constraint.id));
    }
    const solved = failed.length === 0;
    return { sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved, dof: 0, failed, redundant: solved ? redundant : [] };
  };
  const plane = { type: "datum", name: "XY" } as PlaneRef;
  const editorOf = (draft: Draft) =>
    new SketchEditor(
      { solve: engine, unitsPerPixel: () => 0.1, changed: () => {} },
      { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored: { ...storeSketch(draft.data), plane } as StoredSketch },
    );
  const settle = async () => {
    for (let k = 0; k < 10; k++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  /** Two lines 30 long, the first held by a dimension. */
  const pair = () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [30, 0]);
    const b = draft.line([0, 20], [30, 20]);
    draft.dimension("length", [a.id], 30);
    return { draft, a, b };
  };
  const equals = (editor: SketchEditor) => editor.current.data.constraints.filter((constraint) => constraint.type === "equal");

  it("deletes an inferred Equal Length that two dimensions repeat, leaving the sketch not over constrained", async () => {
    const { draft, a, b } = pair();
    draft.constrain("equal", [b.id, a.id], { inferred: true });
    draft.dimension("length", [b.id], 30);
    const editor = editorOf(draft);
    await settle();
    expect(equals(editor)).toEqual([]);
    expect(editor.current.redundant).toEqual([]);
    expect(constraintStatus(editor.current)).toBe("Sketch is fully constrained");
    expect(editor.current.message).toBe("Equal Length not kept: the sketch already sets this size; Undo restores it");
  });

  it("counts the relations not kept when there are several, and says Undo restores them", () => {
    const { draft, a, b } = pair();
    const c = draft.line([0, 40], [30, 40]);
    const ids = [draft.constrain("equal", [b.id, a.id], { inferred: true }), draft.constrain("equal", [c.id, a.id], { inferred: true })];
    const message = droppedMessage(draft.data.constraints.filter((constraint) => ids.includes(constraint.id)));
    expect(message).toBe("2 Equal Length relations not kept: the sketch already sets these sizes; Undo restores them");
    setLanguage("fr");
    try {
      expect(tm(message)).toMatch(/^2 relations .* non gardées : l'esquisse fixe déjà ces tailles ; Annuler les rétablit$/);
    } finally {
      setLanguage("en");
    }
  });

  it("keeps an Equal Length the user added and reports the sketch over constrained", async () => {
    const { draft, a, b } = pair();
    const equal = draft.constrain("equal", [b.id, a.id]);
    draft.dimension("length", [b.id], 30);
    const editor = editorOf(draft);
    await settle();
    expect(equals(editor).map((constraint) => constraint.id)).toEqual([equal]);
    expect(editor.current.redundant).toContain(equal);
    expect(constraintStatus(editor.current)).toBe("Sketch contains over constrained geometry");
  });

  it("gives a dimension that repeats an inferred Equal Length the last word, Undo bringing the relation back", async () => {
    const { draft, a, b } = pair();
    draft.constrain("equal", [b.id, a.id], { inferred: true });
    const editor = editorOf(draft);
    await settle();
    expect(equals(editor)).toHaveLength(1);
    editor.select({ kind: "entity", id: b.id }, false);
    await editor.acceptProposal();
    await settle();
    expect(editor.current.data.constraints.filter((constraint) => constraint.type === "length" && constraint.refs[0] === b.id)).toMatchObject([{ value: 30 }]);
    expect(editor.current.data.references).toEqual([]);
    expect(equals(editor)).toEqual([]);
    expect(editor.current.redundant).toEqual([]);
    editor.undo();
    await settle();
    expect(equals(editor)).toMatchObject([{ refs: [b.id, a.id], inferred: true }]);
    expect(editor.current.data.constraints.some((constraint) => constraint.type === "length" && constraint.refs[0] === b.id)).toBe(false);
  });

  it("deletes the most recent inferred relation of a conflict first, and only as many as settle it", async () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [30, 0]);
    const b = draft.line([0, 20], [30, 20]);
    const c = draft.line([0, 40], [40, 40]);
    draft.dimension("length", [a.id], 30);
    draft.dimension("length", [c.id], 40);
    draft.constrain("equal", [b.id, a.id], { inferred: true });
    draft.constrain("equal", [c.id, b.id], { inferred: true });
    const { entities, constraints } = draft.data;
    const { result, dropped } = await dropInferred(constraints, await engine({ entities, constraints }), (kept) => engine({ entities, constraints: kept }));
    expect(result.solved).toBe(true);
    expect(dropped.map((constraint) => constraint.refs)).toEqual([[c.id, b.id]]);
  });
});
