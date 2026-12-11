// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { readEntry } from "../commands/formula";
import type { PlaneRef, SketchConstraint, SketchEntity, SolveResult, Vec2 } from "../engine/types";
import { createLine } from "./create";
import { constraintStatus, relaxedIn, SketchEditor, type EditorHost, type Modifiers } from "./editor";
import { distance, pointAt } from "./geometry";
import { Draft, migrateDraft, openSketch, storeSketch, type StoredSketch } from "./model";

const plane = { type: "datum", name: "XY" } as PlaneRef;

/** A sketch with one free line 37.4 long, and an engine that refuses what `refuse` says. */
function open(refuse: (lengths: SketchConstraint[]) => "conflict" | "redundant" | null = () => null) {
  const draft = new Draft(openSketch(undefined));
  const line = draft.line([0, 0], [37.4, 0]);
  return { editor: editorOf(draft, refuse), line };
}

function editorOf(draft: Draft, refuse: (lengths: SketchConstraint[]) => "conflict" | "redundant" | null = () => null) {
  const host: EditorHost = {
    solve: async (sketch): Promise<SolveResult> => {
      const lengths = sketch.constraints.filter((constraint) => constraint.type === "length");
      const verdict = refuse(lengths);
      return {
        sketch: { entities: sketch.entities, constraints: sketch.constraints },
        solved: verdict !== "conflict",
        dof: 0,
        failed: verdict === "conflict" ? lengths.map((constraint) => constraint.id) : [],
        redundant: verdict === "redundant" ? lengths.map((constraint) => constraint.id) : [],
      };
    },
    unitsPerPixel: () => 0.1,
    changed: () => {},
  };
  const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
  return new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
}

describe("proposed dimensions", () => {
  it("follow the selection and go away with it", () => {
    const { editor, line } = open();
    editor.select({ kind: "entity", id: line.id }, false);
    expect(editor.current.proposed).toMatchObject({ type: "length", refs: [line.id] });
    editor.select({ kind: "entity", id: line.id }, true);
    expect(editor.current.proposed).toBeNull();
  });

  it("are not offered again for a line whose length a dimension between its ends already gives", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [39, 0]);
    draft.dimension("hdistance", [line.p1!, line.p2!], 39);
    const editor = editorOf(draft);
    editor.select({ kind: "entity", id: line.id }, false);
    expect(editor.current.proposed).toBeNull();
  });

  it("keep a label the user moved", () => {
    const { editor, line } = open();
    editor.select({ kind: "entity", id: line.id }, false);
    editor.moveLabel(editor.current.proposed!.id, [5, 9]);
    expect(editor.current.proposed?.label).toEqual([5, 9]);
  });

  it("move by their text whatever their kind, reference dimensions included", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [40, 0]);
    const b = draft.line([0, 0], [0, 30]);
    const round = draft.circle([60, 60], 10);
    const arc = draft.arc([100, 0], [110, 0], [100, 10]);
    const ellipse = draft.ellipse([0, 80], 20, 10, 0);
    const ids = [
      draft.dimension("length", [a.id], 40),
      draft.dimension("distance", [a.p1!, round.center!], 60),
      draft.dimension("hdistance", [a.p1!, round.center!], 60),
      draft.dimension("vdistance", [a.p1!, round.center!], 60),
      draft.dimension("pointLineDistance", [round.center!, a.id], 60),
      draft.dimension("diameter", [round.id], 20),
      draft.dimension("radius", [arc.id], 10),
      draft.dimension("angle", [a.id, b.id], 90),
      draft.dimension("majorRadius", [ellipse.id], 20),
      draft.dimension("minorRadius", [ellipse.id], 10),
      draft.dimension("ellipseAngle", [ellipse.id], 0),
    ];
    draft.data.references.push({ id: draft.data.nextId++, type: "length", refs: [b.id] });
    const editor = editorOf(draft);
    const all = [...editor.current.data.constraints, ...editor.current.data.references].filter((one) => one.type !== "fixed" && [...ids, draft.data.nextId - 1].includes(one.id));
    expect(new Set(all.map((one) => one.type)).size).toBe(11);
    for (const [k, one] of all.entries()) editor.moveLabel(one.id, [k, -k]);
    for (const [k, one] of all.entries()) {
      const moved = [...editor.current.data.constraints, ...editor.current.data.references].find((each) => each.id === one.id);
      expect(moved?.label).toEqual([k, -k]);
    }
  });

  it("are created rounded to their own scale when the sketch allows it", async () => {
    const { editor, line } = open();
    editor.select({ kind: "entity", id: line.id }, false);
    await editor.acceptProposal();
    expect(editor.current.data.constraints.find((constraint) => constraint.type === "length")?.value).toBe(37);
    expect(editor.current.proposed).toBeNull();
    expect(editor.current.selection).toEqual([]);
  });

  it("keep the measured value when the rounded one contradicts the sketch", async () => {
    const { editor, line } = open((lengths) => (lengths.some((constraint) => constraint.value !== 37.4) ? "conflict" : null));
    editor.select({ kind: "entity", id: line.id }, false);
    await editor.acceptProposal();
    expect(editor.current.data.constraints.find((constraint) => constraint.type === "length")?.value).toBe(37.4);
  });

  it("become reference dimensions when the sketch already holds the value", async () => {
    const { editor, line } = open((lengths) => (lengths.length > 0 ? "redundant" : null));
    editor.select({ kind: "entity", id: line.id }, false);
    await editor.acceptProposal();
    expect(editor.current.data.constraints.some((constraint) => constraint.type === "length")).toBe(false);
    expect(editor.current.data.references).toMatchObject([{ type: "length", refs: [line.id] }]);
  });
});

describe("an angular dimension being placed", () => {
  /** Two lines that meet at (10, 0), outside both, at 60 degrees. */
  function corner() {
    const draft = new Draft(openSketch(undefined));
    const s = Math.sqrt(3);
    const along = draft.line([20, 0], [40, 0]);
    const rising = draft.line([12, 2 * s], [16, 6 * s]);
    const editor = editorOf(draft);
    editor.setTool("dimension", { dimensionCommand: "angular", dimensionMethod: "angular" });
    editor.pointer("down", [30, 0], {} as Modifiers);
    editor.pointer("down", [14, 4 * s], {} as Modifiers);
    return { editor, refs: [along.id, rising.id] };
  }

  it("measures the sector under the cursor, previewed live, and keeps it when its value is edited", async () => {
    const { editor, refs } = corner();
    editor.pointer("move", [16, 2], {} as Modifiers);
    expect(editor.current.placing).toMatchObject({ type: "angle", refs, label: [16, 2] });
    expect(editor.current.placing!.sector).toBeUndefined();
    expect(editor.current.placing!.value).toBeCloseTo(60);
    editor.pointer("move", [8, 3], {} as Modifiers);
    expect(editor.current.placing).toMatchObject({ sector: [1, -1] });
    expect(editor.current.placing!.value).toBeCloseTo(120);
    editor.pointer("down", [8, 3], {} as Modifiers);
    // The value of a placed dimension is tried against the sketch before it is made.
    for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
    const placed = editor.current.data.constraints.find((constraint) => constraint.type === "angle")!;
    expect(placed).toMatchObject({ refs, sector: [1, -1], label: [8, 3] });
    expect(placed.value).toBeCloseTo(120);
    editor.setDimensionValue(placed.id, "100");
    expect(editor.current.data.constraints.find((constraint) => constraint.id === placed.id)).toMatchObject({ value: 100, sector: [1, -1] });
  });

  it("measures the angle itself on the far side of the crossing", async () => {
    const { editor } = corner();
    editor.pointer("down", [7, -2], {} as Modifiers);
    for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
    const placed = editor.current.data.constraints.find((constraint) => constraint.type === "angle")!;
    expect(placed.sector).toBeUndefined();
    expect(placed.value).toBeCloseTo(60);
  });
});

describe("a new value of a dimension on an L profile whose right angle is only found", () => {
  /** Enforces what it is sent by moving each constraint's points the least, as the engine does. */
  function project(sketch: { entities: SketchEntity[]; constraints: SketchConstraint[] }): SketchEntity[] {
    const at = new Map(sketch.entities.filter((entity) => entity.type === "point").map((entity) => [entity.id, [entity.x ?? 0, entity.y ?? 0] as Vec2]));
    const ends = (id: number) => {
      const line = sketch.entities.find((entity) => entity.id === id)!;
      return [line.p1!, line.p2!] as const;
    };
    for (let pass = 0; pass < 400; pass++) {
      for (const constraint of sketch.constraints) {
        if (!["coincident", "horizontal", "vertical", "length"].includes(constraint.type)) continue;
        const [a, b] = constraint.type === "coincident" ? (constraint.refs as [number, number]) : ends(constraint.refs[0]!);
        const [pa, pb] = [at.get(a)!, at.get(b)!];
        const mid: Vec2 = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2];
        if (constraint.type === "coincident") [pa[0], pa[1], pb[0], pb[1]] = [...mid, ...mid];
        else if (constraint.type === "horizontal") pa[1] = pb[1] = mid[1];
        else if (constraint.type === "vertical") pa[0] = pb[0] = mid[0];
        else if (constraint.type === "length") {
          const size = distance(pa, pb);
          const half = (constraint.value as number) / 2 / size;
          [pa[0], pa[1], pb[0], pb[1]] = [mid[0] - (pb[0] - pa[0]) * half, mid[1] - (pb[1] - pa[1]) * half, mid[0] + (pb[0] - pa[0]) * half, mid[1] + (pb[1] - pa[1]) * half];
        }
      }
    }
    return sketch.entities.map((entity) => (entity.type === "point" ? { ...entity, x: at.get(entity.id)![0], y: at.get(entity.id)![1] } : entity));
  }

  function profile() {
    const draft = new Draft(openSketch(undefined));
    const base = draft.line([10, 10], [59.6, 10]);
    const upright = draft.line([59.6, 10], [59.6, 40]);
    draft.constrain("coincident", [base.p2!, upright.p1!]);
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => ({ sketch: { entities: project(sketch), constraints: sketch.constraints }, solved: true, dof: 0, failed: [], redundant: [] }),
      unitsPerPixel: () => 0.1,
      changed: () => {},
    };
    const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
    const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
    return { editor, base, upright };
  }
  const settle = async () => {
    for (let k = 0; k < 12; k++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  function expectRightAngleKept(editor: SketchEditor, base: SketchEntity, upright: SketchEntity, length: number, height = 30) {
    const { entities } = editor.current.data;
    const [b1, b2, u1, u2] = [base.p1!, base.p2!, upright.p1!, upright.p2!].map((id) => pointAt(entities, id));
    expect(Math.abs(b1![1] - b2![1])).toBeLessThan(1e-9);
    expect(Math.abs(u1![0] - u2![0])).toBeLessThan(1e-9);
    expect(distance(b2!, u1!)).toBeLessThan(1e-9);
    expect(distance(b1!, b2!)).toBeCloseTo(length, 9);
    expect(distance(u1!, u2!)).toBeCloseTo(height, 9);
    expect(editor.current.data.constraints.some((constraint) => ["horizontal", "vertical"].includes(constraint.type))).toBe(false);
  }

  it("keeps the right angle when the measured 49.6 is accepted rounded to 50", async () => {
    const { editor, base, upright } = profile();
    await settle();
    editor.select({ kind: "entity", id: base.id }, false);
    await editor.acceptProposal();
    await settle();
    expect(editor.current.data.constraints.find((constraint) => constraint.type === "length")?.value).toBe(50);
    expectRightAngleKept(editor, base, upright, 50);
  });

  it("keeps it when a value is typed", async () => {
    const { editor, base, upright } = profile();
    await settle();
    editor.select({ kind: "entity", id: base.id }, false);
    await editor.acceptProposal();
    await settle();
    const id = editor.current.data.constraints.find((constraint) => constraint.type === "length")!.id;
    editor.setDimensionValue(id, "62.5");
    await settle();
    // The one dimension of the sketch scales it whole.
    expectRightAngleKept(editor, base, upright, 62.5, 37.5);
  });

  it("keeps it when the value is dragged, the drag ending while its last value waits for a solve", async () => {
    const { editor, base, upright } = profile();
    await settle();
    editor.select({ kind: "entity", id: base.id }, false);
    await editor.acceptProposal();
    await settle();
    const id = editor.current.data.constraints.find((constraint) => constraint.type === "length")!.id;
    editor.dragDimension(id, 51);
    editor.dragDimension(id, 53);
    editor.endDimensionDrag();
    await settle();
    expectRightAngleKept(editor, base, upright, 53);
  });
});

describe("dragging a dimension", () => {
  it("changes its value live and undoes in one step", async () => {
    const { editor, line } = open();
    editor.select({ kind: "entity", id: line.id }, false);
    await editor.acceptProposal();
    const id = editor.current.data.constraints.find((constraint) => constraint.type === "length")!.id;
    const undoDepth = () => (editor as unknown as { undoStack: unknown[] }).undoStack.length;
    const depth = undoDepth();
    for (const value of [38, 40, 45]) editor.dragDimension(id, value);
    editor.endDimensionDrag();
    expect(editor.current.data.constraints.find((constraint) => constraint.id === id)?.value).toBe(45);
    expect(undoDepth()).toBe(depth + 1);
    editor.undo();
    expect(editor.current.data.constraints.find((constraint) => constraint.id === id)?.value).toBe(37);
  });
});

describe("a fully constrained curve dragged", () => {
  it("is refused without leaving a step of Undo, and keeps the Redo", async () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [40, 0]);
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => ({
        sketch: { entities: sketch.entities, constraints: sketch.constraints },
        solved: true,
        dof: 0,
        failed: [],
        redundant: [],
        status: { points: [], curves: [{ id: line.id, constrained: true, dof: 0, state: "fully" }], constraints: [] },
      }),
      unitsPerPixel: () => 0.1,
      changed: () => {},
    };
    const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored: { ...storeSketch(draft.data), plane } as StoredSketch });
    const settle = async () => {
      for (let k = 0; k < 8; k++) await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const stacks = editor as unknown as { undoStack: unknown[]; redoStack: unknown[] };
    editor.select({ kind: "entity", id: line.id }, false);
    await editor.acceptProposal();
    await settle();
    editor.undo();
    await settle();
    const [undoDepth, redoDepth] = [stacks.undoStack.length, stacks.redoStack.length];
    expect(redoDepth).toBe(1);
    const none = { shift: false, ctrl: false, alt: false };
    editor.pointer("down", [20, 0], none);
    editor.pointer("move", [25, 3], none);
    await settle();
    expect(editor.current.message).toContain("cannot be dragged");
    editor.pointer("up", [25, 3], none);
    await settle();
    expect([stacks.undoStack.length, stacks.redoStack.length]).toEqual([undoDepth, redoDepth]);
    expect(pointAt(editor.current.data.entities, line.p1!)).toEqual([0, 0]);
  });
});

describe("the sketch axes", () => {
  it("are picked anywhere along their infinite lines, after the curves", () => {
    const { editor, line } = open();
    const { csys } = editor.current.data;
    expect(editor.itemAt([-900, 0.5])).toEqual({ kind: "entity", id: csys.x });
    expect(editor.itemAt([0.4, 1200])).toEqual({ kind: "entity", id: csys.y });
    expect(editor.itemAt([20, 0.3])).toEqual({ kind: "entity", id: line.id });
    expect(editor.itemAt([300, 300])).toBeNull();
  });
});

describe("found and persistent relations", () => {
  /** A sketch with a slanted line and a horizontal one; the engine accepts everything and remembers what it was sent. */
  function recording() {
    const draft = new Draft(openSketch(undefined));
    const slanted = draft.line([10, 10], [30, 20]);
    const flat = draft.line([10, 40], [30, 40]);
    const sent: SketchConstraint[][] = [];
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => {
        sent.push(sketch.constraints);
        return { sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved: true, dof: 0, failed: [], redundant: [] };
      },
      unitsPerPixel: () => 0.1,
      changed: () => {},
    };
    const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
    const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
    return { editor, slanted, flat, sent };
  }
  const settle = async () => {
    for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const has = (constraints: SketchConstraint[], type: string, refs: number[]) => constraints.some((constraint) => constraint.type === type && constraint.refs.join() === refs.join());

  it("stores the relation of a Make command whatever Create Persistent Relations says", async () => {
    for (const createPersistent of [false, true]) {
      const { editor, slanted, sent } = recording();
      await settle();
      editor.setSettings({ createPersistent });
      editor.select({ kind: "entity", id: slanted.id }, false);
      editor.constrain("horizontal");
      await settle();
      expect(sent.some((constraints) => has(constraints, "horizontal", [slanted.id]))).toBe(true);
      expect(has(editor.current.data.constraints, "horizontal", [slanted.id])).toBe(true);
    }
  });

  it("keeps a Make command's relation on a line already found so through later dimensions and into the stored sketch", async () => {
    const draft = new Draft(openSketch(undefined));
    const upright = draft.line([18, 0], [18, 16]);
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => ({ sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved: true, dof: 0, failed: [], redundant: [] }),
      unitsPerPixel: () => 0.1,
      changed: () => {},
    };
    const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
    const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
    await settle();
    expect(editor.foundRelations().some((relation) => relation.type === "vertical" && relation.refs[0] === upright.id)).toBe(true);
    editor.select({ kind: "entity", id: upright.id }, false);
    editor.constrain("vertical");
    await settle();
    expect(has(editor.current.data.constraints, "vertical", [upright.id])).toBe(true);
    expect(editor.foundRelations().some((relation) => relation.type === "vertical" && relation.refs[0] === upright.id)).toBe(false);
    editor.select({ kind: "entity", id: upright.id }, false);
    await editor.acceptProposal();
    await settle();
    expect(editor.current.data.constraints.some((constraint) => constraint.type === "length")).toBe(true);
    expect(has(storeSketch(editor.current.data).constraints, "vertical", [upright.id])).toBe(true);
  });

  it("honours found relations when a dimension changes, but not the relaxed ones, and never stores them", async () => {
    const { editor, flat, sent } = recording();
    editor.select({ kind: "entity", id: flat.id }, false);
    await editor.acceptProposal();
    await settle();
    const length = editor.current.data.constraints.find((constraint) => constraint.type === "length")!;
    sent.length = 0;
    editor.setDimensionValue(length.id, "25");
    await settle();
    expect(has(sent[0]!, "horizontal", [flat.id])).toBe(true);
    expect(has(editor.current.data.constraints, "horizontal", [flat.id])).toBe(false);

    const key = editor.foundRelations().find((relation) => relation.type === "horizontal" && relation.refs[0] === flat.id)!.key;
    editor.select({ kind: "entity", id: flat.id }, false);
    editor.relax(key);
    sent.length = 0;
    editor.setDimensionValue(length.id, "20");
    await settle();
    expect(has(sent[0]!, "horizontal", [flat.id])).toBe(false);
  });

  it("takes back a Make command that conflicts with the sketch, naming the relations it fights", async () => {
    const draft = new Draft(openSketch(undefined));
    const first = draft.line([10, 10], [30, 10]);
    const second = draft.line([10, 40], [30, 40]);
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => {
        const refused = sketch.constraints.filter((constraint) => constraint.type === "perpendicular").map((constraint) => constraint.id);
        const fought = refused.length > 0 ? sketch.constraints.filter((constraint) => constraint.type === "horizontal").map((constraint) => constraint.id) : [];
        return { sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved: refused.length === 0, dof: 0, failed: [...refused, ...fought], redundant: [] };
      },
      unitsPerPixel: () => 0.1,
      changed: () => {},
    };
    const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
    const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
    await settle();
    for (const line of [first, second]) {
      editor.select({ kind: "entity", id: line.id }, false);
      editor.constrain("horizontal");
      await settle();
    }
    editor.select({ kind: "entity", id: first.id }, false);
    editor.select({ kind: "entity", id: second.id }, false);
    editor.constrain("perpendicular");
    await settle();
    expect(editor.current.data.constraints.some((constraint) => constraint.type === "perpendicular")).toBe(false);
    expect(editor.current.solved).toBe(true);
    expect(editor.current.message).toMatch(/^Perpendicular conflicts with Horizontal.*Line \d+.*; Horizontal.*: not applied$/);
    editor.undo();
    await settle();
    expect(editor.current.data.constraints.filter((constraint) => constraint.type === "horizontal")).toHaveLength(1);
  });

  it("converts a found relation to a persistent one", async () => {
    const { editor, flat } = recording();
    const key = editor.foundRelations().find((relation) => relation.type === "horizontal")!.key;
    editor.makePersistent(key);
    await settle();
    expect(has(editor.current.data.constraints, "horizontal", [flat.id])).toBe(true);
    expect(editor.foundRelations().some((relation) => relation.key === key)).toBe(false);
  });

  it("ignores a found relation: no longer found, stored with the sketch, deleted or undone back", async () => {
    const { editor, flat } = recording();
    const key = editor.foundRelations().find((relation) => relation.type === "horizontal" && relation.refs[0] === flat.id)!.key;
    editor.toggleIgnoring();
    expect(editor.current.ignoring).toBe(true);
    expect(editor.current.cue).toBe("Select a curve, then the found relation to ignore");
    editor.ignore(key);
    await settle();
    expect(storeSketch(editor.current.data).ignored).toEqual([{ type: "horizontal", refs: [flat.id] }]);
    expect(editor.foundRelations().some((relation) => relation.key === key)).toBe(false);
    editor.escape();
    expect(editor.current.ignoring).toBe(false);

    editor.unignore(`horizontal:${flat.id}`);
    await settle();
    expect(storeSketch(editor.current.data).ignored).toBeUndefined();
    expect(editor.foundRelations().some((relation) => relation.key === key)).toBe(true);
    editor.undo();
    expect(editor.current.data.ignored).toHaveLength(1);
  });
});

describe("expressions of dimensions", () => {
  /** A line with a length dimension of 30; the part has an expression `len` = 80, used by feature 2 when `used`. */
  async function named(used = false, formulasOf: (id: number) => Record<string, string> = () => ({ len: "80" })) {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [30, 0]);
    const id = draft.dimension("length", [line.id], 30);
    const formulas = formulasOf(id);
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => ({ sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved: true, dof: 0, failed: [], redundant: [] }),
      unitsPerPixel: () => 0.1,
      changed: () => {},
      evaluate: (text, local = {}) => readEntry(text, { len: 80, loop: 80, ...local }),
      expressionNames: () => Object.keys(formulas),
      expressionFormulas: () => formulas,
      expressionUsers: (name) => (used && name === `p${id}` ? ["Extrude (2)"] : []),
    };
    const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
    const editor = new SketchEditor(host, { featureId: 1, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
    const dimension = () => editor.current.data.constraints.find((constraint) => constraint.id === id)!;
    const settle = async () => {
      for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
    };
    return { editor, id, dimension, settle };
  }

  it("are none until asked: a plain value or a formula without = names nothing", async () => {
    const { editor, id, dimension, settle } = await named();
    expect(dimension().name).toBeUndefined();
    editor.setDimensionValue(id, "len/2");
    await settle();
    expect(dimension()).toMatchObject({ value: "len/2" });
    expect(dimension().name).toBeUndefined();
  });

  it("are made by a value starting with =, or name=formula, refused when the name is taken", async () => {
    const { editor, id, dimension, settle } = await named();
    editor.setDimensionValue(id, "=len/4");
    await settle();
    expect(dimension()).toMatchObject({ name: `p${id}`, value: "len/4" });
    expect(editor.namedValues()).toEqual({ [`p${id}`]: { value: 20, length: 1 } });
    editor.setDimensionValue(id, "=25");
    await settle();
    expect(dimension()).toMatchObject({ name: `p${id}`, value: 25 });
    editor.setDimensionValue(id, "len=12");
    expect(editor.current.message).toBe("An expression named len already exists");
    editor.setDimensionValue(id, "side=12");
    await settle();
    expect(dimension()).toMatchObject({ name: "side", value: 12 });
  });

  it("are made by Convert to Expression and removed keeping the value, unless a formula uses them", async () => {
    const { editor, id, dimension, settle } = await named(true);
    editor.select({ kind: "constraint", id }, false);
    editor.convertToExpression();
    await settle();
    expect(dimension().name).toBe(`p${id}`);
    editor.removeExpression();
    expect(editor.current.message).toBe(`p${id} is used by Extrude (2): it stays an expression`);
    expect(dimension().name).toBe(`p${id}`);
  });

  it("keep the value they came to when removed", async () => {
    const { editor, id, dimension, settle } = await named();
    editor.setDimensionValue(id, "=len - 45");
    await settle();
    editor.select({ kind: "constraint", id }, false);
    editor.removeExpression();
    await settle();
    expect(dimension().name).toBeUndefined();
    expect(dimension().value).toBe(35);
  });

  it("refuse a formula that uses its own dimension, directly or through another expression, with or without =", async () => {
    const { editor, id, dimension, settle } = await named(false, (dimension) => ({ len: "80", loop: `p${dimension} * 2` }));
    editor.setDimensionValue(id, "=40");
    await settle();
    editor.setDimensionValue(id, `p${id} + 1`);
    expect(editor.current.message).toBe(`p${id} cannot use itself`);
    editor.setDimensionValue(id, "loop / 4");
    expect(editor.current.message).toBe(`These expressions would use one another in a circle: p${id} > loop > p${id}`);
    expect(dimension().value).toBe(40);
  });

  it("refuse deleting a dimension whose expression a sibling uses, and drop the name of a reference made driving", async () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [30, 0]);
    const other = draft.line([0, 10], [30, 10]);
    const first = draft.dimension("length", [line.id], 30);
    const second = draft.dimension("length", [other.id], 30);
    draft.data.constraints.find((constraint) => constraint.id === first)!.name = "a";
    draft.data.constraints.find((constraint) => constraint.id === second)!.value = "a";
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => ({ sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved: true, dof: 0, failed: [], redundant: [] }),
      unitsPerPixel: () => 0.1,
      changed: () => {},
      evaluate: (text, local = {}) => readEntry(text, local),
    };
    const editor = new SketchEditor(host, { featureId: 1, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored: { ...storeSketch(draft.data), plane } as StoredSketch });
    editor.select({ kind: "entity", id: line.id }, false);
    editor.deleteSelection();
    expect(editor.current.message).toBe(`a is used by dimension ${second}: delete or change what uses it first`);
    editor.select({ kind: "constraint", id: first }, false);
    editor.deleteSelection();
    expect(editor.current.data.constraints.some((constraint) => constraint.id === first)).toBe(true);
    editor.toggleReference();
    expect(editor.current.message).toBe(`a is used by dimension ${second}: it stays a driving dimension`);
  });
});

describe("a sketch draft kept before dimensions had to be named", () => {
  it("keeps names only on dimensions given as formulas, renaming those that clash, and none on references", () => {
    const migrated = migrateDraft(
      {
        constraints: [
          { id: 4, type: "length", refs: [1], value: 30, name: "p4" },
          { id: 5, type: "length", refs: [2], value: "len/2", name: "p5" },
          { id: 6, type: "length", refs: [3], value: "p5 * 2", name: "LEN" },
          { id: 7, type: "horizontal", refs: [1] },
        ],
        references: [{ id: 8, type: "length", refs: [1], value: 30, name: "p8" }],
      },
      ["len"],
    );
    expect(migrated.constraints.map((constraint) => constraint.name)).toEqual([undefined, "p5", "p0", undefined]);
    expect(migrated.references![0]!.name).toBeUndefined();
  });
});


const EQUATIONS: Record<string, number> = { coincident: 2, horizontal: 1, vertical: 1, pointOnLine: 1, parallel: 1, perpendicular: 1, collinear: 2 };

describe("Profile with Create Persistent Relations", () => {
  /** The equations the stored constraints put on the curves, a fixed point or axis counting as given. */
  const equations = (constraints: SketchConstraint[]) =>
    constraints.reduce((sum, constraint) => sum + (EQUATIONS[constraint.type] ?? 0), 0);

  async function drawProfile(corners: [number, number][]) {
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => ({ sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved: true, dof: 0, failed: [], redundant: [] }),
      unitsPerPixel: () => 0.1,
      changed: () => {},
    };
    const stored = { ...storeSketch(openSketch(undefined)), plane } as StoredSketch;
    const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
    const settle = async () => {
      for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
    };
    editor.setSettings({ createPersistent: true });
    editor.setTool("profile");
    const none = { shift: false, ctrl: false, alt: false };
    for (const at of corners) {
      editor.pointer("move", at, none);
      editor.pointer("down", at, none);
      editor.pointer("up", at, none);
      await settle();
    }
    const lines = editor.current.data.entities.filter((entity) => entity.type === "line" && !entity.construction);
    const constraints = editor.current.data.constraints.filter((constraint) => constraint.type !== "fixed");
    return { lines, constraints };
  }

  it("closes a rectangle on the origin without over constraining it: only its width and height stay free", async () => {
    const { lines, constraints } = await drawProfile([[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]);
    expect(lines).toHaveLength(4);
    expect(equations(constraints)).toBe(4 * 4 - 2);
  });

  it("does not put on an axis the end of a line kept along it from the origin", () => {
    const draft = new Draft(openSketch(undefined));
    const { origin, x } = draft.data.csys;
    const line = createLine(draft, { at: [0, 0], snap: { type: "end", at: [0, 0], point: origin } }, { at: [20, 0], snap: { type: "onCurve", at: [20, 0], curves: [x] } }, { type: "horizontal" });
    expect(draft.data.constraints.filter((constraint) => constraint.refs.includes(line.p2!))).toEqual([]);
    expect(draft.data.constraints.some((constraint) => constraint.type === "horizontal")).toBe(true);
    const free = new Draft(openSketch(undefined));
    const loose = createLine(free, { at: [0, 0], snap: null }, { at: [20, 0], snap: { type: "onCurve", at: [20, 0], curves: [x] } }, { type: "horizontal" });
    expect(free.data.constraints.some((constraint) => constraint.type === "pointOnLine" && constraint.refs[0] === loose.p2)).toBe(true);
  });
});

describe("snaps that name no type of their own", () => {
  it("keeps the middle taken as a Control Point on its line through createLine", () => {
    const draft = new Draft(openSketch(undefined));
    const base = draft.line([0, 0], [20, 0]);
    const line = createLine(draft, { at: [0, 0], snap: null }, { at: [10, 0], snap: { type: "control", controlOf: "mid", at: [10, 0], curves: [base.id] } }, { type: "collinear", other: base.id });
    expect(draft.data.constraints.some((constraint) => constraint.type === "midpoint" && constraint.refs.join() === [line.p2, base.id].join())).toBe(true);
  });

  it("stores point on circle for a line ended at a Tangent Point, and Tangent only with Create Persistent Relations", async () => {
    const settle = async () => {
      for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const none = { shift: false, ctrl: false, alt: false };
    for (const createPersistent of [false, true]) {
      const draft = new Draft(openSketch(undefined));
      const circle = draft.circle([50, 50], 10);
      const editor = editorOf(draft);
      await settle();
      editor.setSettings({ createPersistent });
      editor.setTool("line");
      const from: [number, number] = [50, 20];
      // One of the two points where a line from [50, 20] touches the circle.
      const d = Math.hypot(from[0] - 50, from[1] - 50);
      const base = Math.atan2(from[1] - 50, from[0] - 50);
      const half = Math.acos(10 / d);
      const at: [number, number] = [50 + 10 * Math.cos(base + half), 50 + 10 * Math.sin(base + half)];
      for (const point of [from, at]) {
        editor.pointer("move", point, none);
        editor.pointer("down", point, none);
        editor.pointer("up", point, none);
        await settle();
      }
      const line = editor.current.data.entities.find((entity) => entity.type === "line" && !entity.construction);
      const constraints = editor.current.data.constraints;
      expect(line).toBeDefined();
      expect(constraints.some((constraint) => constraint.type === "pointOnCircle" && constraint.refs.join() === [line!.p2, circle.id].join())).toBe(true);
      expect(constraints.some((constraint) => constraint.type === "tangent" && constraint.refs.includes(circle.id))).toBe(createPersistent);
    }
  });
});

describe("Relax Relations and Relax Dimensions", () => {
  // A vertical line on the X axis, held by its length and its distance to the origin, under a profile.
  const stored = {
    plane,
    constraints: [
      { id: 6, refs: [1], type: "fixed" },
      { id: 7, refs: [2], type: "fixed" },
      { id: 8, refs: [3], type: "fixed" },
      { id: 12, refs: [9, 4], type: "pointOnLine" },
      { id: 16, refs: [13, 10], type: "coincident" },
      { id: 20, refs: [17, 14], type: "coincident" },
      { id: 24, refs: [21, 18], type: "coincident" },
      { id: 25, refs: [22, 9], type: "coincident" },
      { id: 27, refs: [11], type: "length", value: 16 },
      { id: 28, refs: [15], type: "length", value: 19 },
      { id: 29, refs: [19], type: "length", value: 12 },
      { id: 34, refs: [1, 11], type: "pointLineDistance", value: 16 },
    ],
    csys: { origin: 1, x: 4, xEnd: 2, y: 5, yEnd: 3 },
    entities: [
      { id: 1, type: "point", x: 2, y: 0 },
      { id: 2, type: "point", x: 102, y: 0 },
      { id: 3, type: "point", x: 2, y: 100 },
      { construction: true, id: 4, p1: 1, p2: 2, type: "line" },
      { construction: true, id: 5, p1: 1, p2: 3, type: "line" },
      { id: 9, type: "point", x: 18, y: 0 },
      { id: 10, type: "point", x: 18, y: 16 },
      { id: 11, p1: 9, p2: 10, type: "line" },
      { id: 13, type: "point", x: 18, y: 16 },
      { id: 14, type: "point", x: 37, y: 16 },
      { id: 15, p1: 13, p2: 14, type: "line" },
      { id: 17, type: "point", x: 37, y: 16 },
      { id: 18, type: "point", x: 37, y: 4 },
      { id: 19, p1: 17, p2: 18, type: "line" },
      { id: 21, type: "point", x: 37, y: 4 },
      { id: 22, type: "point", x: 18, y: 0 },
      { id: 23, p1: 21, p2: 22, type: "line" },
    ],
    nextId: 41,
  } as StoredSketch;
  const settle = async () => {
    for (let k = 0; k < 8; k++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  /** An engine that puts the dragged point where the pointer is and leaves the rest. */
  function open(extra: SketchConstraint[] = []) {
    const drags: SketchConstraint[][] = [];
    const host: EditorHost = {
      solve: async (sketch, drag): Promise<SolveResult> => {
        if (drag) drags.push(sketch.constraints);
        const entities = sketch.entities.map((entity) => (drag && entity.id === drag.point ? { ...entity, x: drag.at[0], y: drag.at[1] } : entity));
        return { sketch: { entities, constraints: sketch.constraints }, solved: true, dof: 0, failed: [], redundant: [] };
      },
      unitsPerPixel: () => 0.1,
      changed: () => {},
    };
    const editor = new SketchEditor(host, { featureId: 1, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored: structuredClone({ ...stored, constraints: [...stored.constraints, ...extra] }) });
    return { editor, drags };
  }
  const dragTop = async (editor: SketchEditor, during?: () => void) => {
    editor.pointer("down", [18, 16], {} as Modifiers);
    editor.pointer("move", [22, 16], {} as Modifiers);
    await settle();
    editor.pointer("move", [24, 16], {} as Modifiers);
    await settle();
    during?.();
    editor.pointer("up", [24, 16], {} as Modifiers);
    await settle();
  };
  const has = (constraints: SketchConstraint[], type: string, refs: number[]) => constraints.some((constraint) => constraint.type === type && constraint.refs.join() === refs.join());
  const ids = (constraints: SketchConstraint[]) => constraints.map((constraint) => constraint.id);

  it("are off by default, and the found vertical then holds the drag", async () => {
    const { editor, drags } = open();
    await settle();
    expect(editor.current.settings).toMatchObject({ relaxRelations: false, relaxDimensions: false });
    await dragTop(editor);
    expect(drags.length).toBeGreaterThan(0);
    expect(drags.every((sent) => has(sent, "vertical", [11]))).toBe(true);
  });

  it("let go of the found vertical and the connections of the point dragged, shown relaxed, while fixed points and dimensions hold", async () => {
    const { editor, drags } = open();
    await settle();
    editor.setSettings({ relaxRelations: true });
    let shown: string[] = [];
    await dragTop(editor, () => (shown = editor.current.relaxed));
    editor.setSettings({ relaxRelations: false });
    expect(shown).toContain("vertical:11");
    for (const sent of drags) {
      expect(has(sent, "vertical", [11])).toBe(false);
      expect(has(sent, "horizontal", [15])).toBe(true);
      expect(ids(sent)).not.toContain(16);
      expect(ids(sent)).toEqual(expect.arrayContaining([6, 7, 8, 12, 25, 27, 34]));
    }
    expect(editor.current.relaxed).toEqual([]);
    expect(editor.current.data.constraints.some((constraint) => constraint.type === "vertical")).toBe(false);
    expect(ids(editor.current.data.constraints)).not.toContain(16);
    expect(editor.current.message).toBe("Coincident: Start Point of Line 15, End Point of Line 11 deleted, the drag broke it; Undo restores it");
    editor.undo();
    expect(ids(editor.current.data.constraints)).toContain(16);
  });

  it("let go of every relaxable stored relation of what is dragged, and of none held on purpose", async () => {
    const relaxable: SketchConstraint[] = [
      { id: 50, type: "vertical", refs: [11] },
      { id: 51, type: "parallel", refs: [11, 5] },
      { id: 52, type: "perpendicular", refs: [11, 4] },
      { id: 53, type: "verticalAlignment", refs: [10, 9] },
    ];
    const { editor, drags } = open([...relaxable, { id: 55, type: "constantLength", refs: [11] }]);
    await settle();
    editor.setSettings({ relaxRelations: true });
    await dragTop(editor);
    for (const sent of drags) {
      for (const constraint of relaxable) expect(ids(sent)).not.toContain(constraint.id);
      expect(ids(sent)).toContain(55);
    }
    for (const constraint of relaxable) expect(ids(editor.current.data.constraints)).not.toContain(constraint.id);
    expect(ids(editor.current.data.constraints)).toContain(55);
    expect(editor.current.message).toMatch(/Vertical: Line 11; Parallel: Line 11, Y Axis; .* deleted, the drag broke them; Undo restores them$/);
  });

  it("let go of the relations of the whole selection when a selected object is dragged", async () => {
    const { editor, drags } = open([{ id: 60, type: "vertical", refs: [19] }, { id: 61, type: "horizontal", refs: [15] }]);
    await settle();
    editor.select({ kind: "entity", id: 10 }, false);
    editor.select({ kind: "entity", id: 19 }, false);
    editor.setSettings({ relaxRelations: true });
    const shown = [...relaxedIn(editor.current).constraints];
    expect(shown).toContain(60);
    expect(shown).not.toContain(61);
    await dragTop(editor);
    expect(drags.length).toBeGreaterThan(0);
    for (const sent of drags) {
      expect(ids(sent)).not.toContain(60);
      expect(ids(sent)).toContain(61);
    }
  });

  it("keep a dimension a formula uses, whose dependents would jump", async () => {
    const { editor } = open([{ id: 62, refs: [23], type: "length", value: "side + 3" }]);
    await settle();
    editor.current.data.constraints.find((constraint) => constraint.id === 27)!.name = "side";
    editor.select({ kind: "entity", id: 11 }, false);
    editor.setSettings({ relaxDimensions: true });
    const shown = relaxedIn(editor.current).constraints;
    expect(shown.has(27)).toBe(false);
    expect(shown.has(34)).toBe(true);
  });

  it("let go of a persistent vertical, which the drag breaks and deletes", async () => {
    const { editor, drags } = open();
    await settle();
    editor.select({ kind: "entity", id: 11 }, false);
    editor.constrain("vertical");
    await settle();
    const vertical = editor.current.data.constraints.find((constraint) => constraint.type === "vertical")!;
    editor.setSettings({ relaxRelations: true });
    let shown: number[] = [];
    await dragTop(editor, () => (shown = editor.current.relaxedConstraints));
    editor.setSettings({ relaxRelations: false });
    expect(shown).toContain(vertical.id);
    expect(drags.every((sent) => !ids(sent).includes(vertical.id))).toBe(true);
    expect(editor.current.data.constraints.some((constraint) => constraint.id === vertical.id)).toBe(false);
  });

  it("keep a relaxed persistent relation the drag left satisfied", async () => {
    const { editor } = open();
    await settle();
    editor.select({ kind: "entity", id: 15 }, false);
    editor.constrain("horizontal");
    await settle();
    const horizontal = editor.current.data.constraints.find((constraint) => constraint.type === "horizontal")!;
    editor.select({ kind: "entity", id: 15 }, false);
    editor.relaxConstraint(horizontal.id);
    expect(editor.current.relaxedConstraints).toEqual([horizontal.id]);
    await dragTop(editor);
    expect(editor.current.data.constraints.some((constraint) => constraint.id === horizontal.id)).toBe(true);
  });

  it("relax a persistent relation clicked, without the setting", async () => {
    const { editor, drags } = open();
    await settle();
    editor.select({ kind: "entity", id: 11 }, false);
    editor.constrain("vertical");
    await settle();
    const vertical = editor.current.data.constraints.find((constraint) => constraint.type === "vertical")!;
    editor.relaxConstraint(vertical.id);
    await dragTop(editor);
    expect(drags.every((sent) => !ids(sent).includes(vertical.id))).toBe(true);
    expect(editor.current.data.constraints.some((constraint) => constraint.id === vertical.id)).toBe(false);
    expect(editor.current.relaxedConstraints).toEqual([]);
  });

  it("let dimensions give way, and give them the value the drag leaves", async () => {
    const { editor, drags } = open();
    await settle();
    editor.setSettings({ relaxDimensions: true });
    let shown: number[] = [];
    await dragTop(editor, () => (shown = editor.current.relaxedConstraints));
    editor.setSettings({ relaxDimensions: false });
    expect(shown).toEqual(expect.arrayContaining([27, 34]));
    expect(shown).not.toContain(28);
    for (const sent of drags) {
      expect(ids(sent)).not.toContain(27);
      expect(has(sent, "vertical", [11])).toBe(true);
    }
    expect(editor.current.data.constraints.find((constraint) => constraint.id === 27)!.value).toBeCloseTo(Math.hypot(6, 16), 5);
    expect(editor.current.data.constraints.find((constraint) => constraint.id === 28)!.value).toBe(19);
    expect(editor.current.relaxedConstraints).toEqual([]);
  });
});

describe("associative offset and pattern", () => {
  it("reopen their dialog with their values from a copy, and OK changes them", () => {
    const { editor, line } = open();
    editor.select({ kind: "entity", id: line.id }, false);
    editor.setTool("offset", { offsetDistance: "4", offsetAssociative: true });
    expect(editor.applyTool(true)).toBe(true);
    const offsets = () => editor.current.data.constraints.filter((constraint) => constraint.type === "offset");
    expect(offsets()).toHaveLength(1);
    const copy = offsets()[0]!.refs[1]!;
    editor.select({ kind: "entity", id: copy }, false);
    editor.setTool("offset");
    expect(editor.current.options.offsetDistance).toBe("4");
    expect(editor.current.steps).toEqual([]);
    editor.setOptions({ offsetDistance: "9" });
    expect(editor.applyTool(true)).toBe(true);
    expect(offsets().map((constraint) => constraint.value)).toEqual([9]);
    expect(editor.current.data.entities.filter((entity) => entity.type === "line")).toHaveLength(4);
  });

  it("offset several copies on both sides, and edit their distance together", () => {
    const { editor, line } = open();
    editor.select({ kind: "entity", id: line.id }, false);
    editor.setTool("offset", { offsetDistance: "3", offsetAssociative: true, offsetSymmetric: true, offsetCopies: "2" });
    expect(editor.applyTool(true)).toBe(true);
    const values = () => editor.current.data.constraints.filter((constraint) => constraint.type === "offset").map((constraint) => Number(constraint.value)).sort((p, q) => p - q);
    expect(values()).toEqual([-6, -3, 3, 6]);
    expect(editor.current.data.entities.filter((entity) => entity.type === "line")).toHaveLength(7);
    const copy = editor.current.data.constraints.find((constraint) => constraint.type === "offset" && constraint.step === 2)!.refs[1]!;
    editor.select({ kind: "entity", id: copy }, false);
    editor.setTool("offset");
    expect(editor.current.options.offsetDistance).toBe("3");
    editor.setOptions({ offsetDistance: "5" });
    expect(editor.applyTool(true)).toBe(true);
    expect(values()).toEqual([-10, -5, 5, 10]);
  });

  it("pattern by count and span in two directions, the second patterning the first row", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [10, 0]);
    draft.line([100, 0], [100, 10]);
    const lines = draft.data.entities.filter((entity) => entity.type === "line").length;
    const editor = editorOf(draft);
    editor.select({ kind: "entity", id: line.id }, false);
    editor.setTool("pattern", { patternLayout: "linear", patternSpacing: "span", patternCount: "3", patternSpan: "100", patternSecond: true, patternCount2: "2", patternSpan2: "30", patternAssociative: true });
    expect(editor.current.steps.map((step) => step.label)).toEqual(["Select Curve", "Select Linear Object", "Select Linear Object of Direction 2"]);
    expect(editor.current.complete).toBe(false);
    editor.activateStep(2);
    editor.pointer("move", [100, 5], { shift: false, ctrl: false, alt: false });
    editor.pointer("down", [100, 5], { shift: false, ctrl: false, alt: false });
    expect(editor.current.complete).toBe(true);
    expect(editor.applyTool(true)).toBe(true);
    const translated = editor.current.data.constraints.filter((constraint) => constraint.type === "translated");
    expect(translated.map((constraint) => Number(constraint.value)).sort((p, q) => p - q)).toEqual([30, 30, 30, 30, 30, 30, 50, 50, 100, 100]);
    expect(editor.current.data.entities.filter((entity) => entity.type === "line")).toHaveLength(lines + 5);
    expect(new Set(translated.map((constraint) => constraint.copy)).size).toBe(2);
    // The options are remembered for the next Pattern Curve.
    editor.setTool("pattern", { patternSpacing: "pitch", patternSecond: false });
    editor.setTool("select");
  });

  it("go as one relation when their row is deleted, the copies staying", () => {
    const { editor, line } = open();
    editor.select({ kind: "entity", id: line.id }, false);
    editor.setTool("pattern", { patternLayout: "linear", patternCount: "3", patternPitch: "50", patternAssociative: true });
    expect(editor.applyTool(true)).toBe(true);
    const placing = () => editor.current.data.constraints.filter((constraint) => constraint.copy !== undefined);
    expect(placing()).toHaveLength(4);
    editor.select({ kind: "constraint", id: placing()[0]!.id }, false);
    editor.deleteSelection();
    expect(placing()).toHaveLength(0);
    expect(editor.current.data.entities.filter((entity) => entity.type === "line")).toHaveLength(5);
  });
});

describe("sizes inferred while drawing and freedoms with the found relations", () => {
  const settle = async () => {
    for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const none = { shift: false, ctrl: false, alt: false };
  const click = async (editor: SketchEditor, at: [number, number]) => {
    editor.pointer("move", at, none);
    editor.pointer("down", at, none);
    editor.pointer("up", at, none);
    await settle();
  };

  it("gives a line drawn about as long as another its length and stores Equal Length, unless the setting is off", async () => {
    for (const inferEqualLength of [true, false]) {
      const draft = new Draft(openSketch(undefined));
      const existing = draft.line([10, 60], [40, 100]);
      const editor = editorOf(draft);
      await settle();
      editor.setSettings({ inferEqualLength, createPersistent: false });
      editor.setTool("line");
      await click(editor, [100, 20]);
      editor.pointer("move", [100.3, 70.2], none);
      expect(editor.current.equal ?? null).toEqual(inferEqualLength ? { type: "equal", other: existing.id, at: [100, 45] } : null);
      await click(editor, [100.3, 70.2]);
      const { data } = editor.current;
      const line = data.entities.find((entity) => entity.type === "line" && entity.id !== existing.id && !entity.construction)!;
      const [a, b] = [line.p1, line.p2].map((id) => data.entities.find((entity) => entity.id === id)!);
      expect(Math.hypot(b!.x! - a!.x!, b!.y! - a!.y!)).toBeCloseTo(inferEqualLength ? 50 : 50.2, 9);
      expect(data.constraints.some((constraint) => constraint.type === "equal" && constraint.refs.join() === [line.id, existing.id].join())).toBe(inferEqualLength);
      expect(data.constraints.some((constraint) => constraint.type === "vertical")).toBe(false);
    }
    editorOf(new Draft(openSketch(undefined))).setSettings({ inferEqualLength: true });
  });

  it("counts the freedoms left with the found relations beside those of the stored constraints", async () => {
    const draft = new Draft(openSketch(undefined));
    draft.line([10, 10], [40, 10]);
    const counted: number[] = [];
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => ({ sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved: true, dof: 4, failed: [], redundant: [] }),
      solveFound: async (sketch): Promise<SolveResult> => {
        counted.push(sketch.constraints.filter((constraint) => constraint.type === "horizontal").length);
        return { sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved: true, dof: 3, failed: [], redundant: [] };
      },
      unitsPerPixel: () => 0.1,
      changed: () => {},
    };
    const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored: { ...storeSketch(draft.data), plane } as StoredSketch });
    await settle();
    expect(counted.at(-1)).toBe(1);
    expect(editor.current.withFound?.dof).toBe(3);
    editor.setSettings({ finder: { ...editor.current.settings.finder, horizontal: false } });
    await settle();
    expect(editor.current.withFound).toBeNull();
    editor.setSettings({ finder: { ...editor.current.settings.finder, horizontal: true } });
  });
});

describe("selection in the steps of a sketch command", () => {
  const none: Modifiers = { shift: false, ctrl: false, alt: false };
  /** A closed rectangle 20 by 10 away from the axes, and a vertical line apart, the centerline to be. */
  function profile() {
    const draft = new Draft(openSketch(undefined));
    const sides = [draft.line([5, 5], [25, 5]), draft.line([25, 5], [25, 15]), draft.line([25, 15], [5, 15]), draft.line([5, 15], [5, 5])];
    const axis = draft.line([40, 0], [40, 20]);
    return { editor: editorOf(draft), sides: sides.map((side) => side.id), axis: axis.id };
  }
  const picked = (editor: SketchEditor) => editor.current.steps[0]!.count;
  const selectedIds = (editor: SketchEditor) => editor.current.selection.map((item) => item.id).sort((a, b) => a - b);

  it("a click on a step's row makes it the active step", () => {
    const { editor, sides, axis } = profile();
    editor.setTool("mirror", { curveRule: "single" });
    editor.pointer("down", [15, 5], none);
    expect(picked(editor)).toBe(1);
    editor.activateStep(1);
    expect(editor.current.steps.map((step) => step.active)).toEqual([false, true]);
    expect(editor.current.stepFilters).toEqual(["curve"]);
    expect(editor.current.typeFilter).toBe("curve");
    editor.pointer("down", [40, 10], none);
    expect(editor.current.steps[1]!.count).toBe(1);
    editor.activateStep(0);
    expect(editor.current.steps[0]!.active).toBe(true);
    expect(editor.current.typeFilter).toBe("none");
    expect(selectedIds(editor)).toEqual([sides[0]!, axis].sort((a, b) => a - b));
  });

  it("a rectangle dragged from empty space takes the curves wholly inside it", () => {
    const { editor, sides } = profile();
    editor.setTool("mirror", { curveRule: "single" });
    editor.pointer("down", [2, 2], none);
    editor.pointer("move", [10, 8], none);
    editor.pointer("move", [28, 18], none);
    expect(editor.current.box).not.toBeNull();
    editor.pointer("up", [28, 18], none);
    expect(editor.current.box).toBeNull();
    expect(picked(editor)).toBe(4);
    expect(selectedIds(editor)).toEqual([...sides].sort((a, b) => a - b));
  });

  it("Connected Curves takes the closed profile with one pick, Single Curve the curve", () => {
    const { editor } = profile();
    editor.setTool("mirror", { curveRule: "connected" });
    expect(editor.current.takesCurves).toBe(true);
    editor.pointer("down", [15, 5], none);
    expect(picked(editor)).toBe(4);
    editor.pointer("down", [25, 10], none);
    expect(picked(editor)).toBe(0);
    editor.setOptions({ curveRule: "single" });
    editor.pointer("down", [25, 10], none);
    expect(picked(editor)).toBe(1);
  });

  it("Inferred Curve chains in Offset Curve", () => {
    const { editor } = profile();
    editor.setTool("offset", { curveRule: "infer" });
    editor.pointer("down", [15, 5], none);
    expect(picked(editor)).toBe(4);
  });

  it("the Type Filter keeps out what it does not name, and a step's own choice ends with the step", () => {
    const { editor, sides } = profile();
    expect(editor.current.stepFilters).toBeNull();
    editor.setTypeFilter("point");
    editor.pointer("down", [15, 5], none);
    editor.pointer("up", [15, 5], none);
    expect(editor.current.selection).toEqual([]);
    editor.setTypeFilter("curve");
    editor.pointer("down", [15, 5], none);
    editor.pointer("up", [15, 5], none);
    expect(editor.current.selection).toEqual([{ kind: "entity", id: sides[0] }]);
    editor.setTool("select");
    editor.setTypeFilter("point");
    editor.setTool("mirror");
    expect(editor.current.typeFilter).toBe("point");
    editor.setTypeFilter("curve");
    expect(editor.current.typeFilter).toBe("curve");
    editor.setTool("select");
    expect(editor.current.stepFilters).toBeNull();
    expect(editor.current.typeFilter).toBe("point");
  });

  it("MB2 in Mirror Curve opened on a selected curve stays on the centerline step", () => {
    const { editor, sides } = profile();
    editor.pointer("down", [15, 5], none);
    editor.pointer("up", [15, 5], none);
    editor.setTool("mirror");
    editor.middleClick();
    expect(editor.current.tool).toBe("mirror");
    expect(editor.current.cue).toBe("Select the Centerline");
    expect(editor.current.selection).toEqual([{ kind: "entity", id: sides[0] }]);
  });

  it("Cancel of Mirror Curve leaves nothing selected, so the next command starts empty", () => {
    const { editor, sides } = profile();
    editor.pointer("down", [15, 5], none);
    editor.pointer("up", [15, 5], none);
    editor.setTool("mirror");
    expect(editor.current.selection).toEqual([{ kind: "entity", id: sides[0] }]);
    expect(editor.current.cue).toBe("Select the Centerline");
    editor.setTool("select");
    expect(editor.current.selection).toEqual([]);
    editor.setTool("mirror");
    expect(picked(editor)).toBe(0);
  });

  it("Fillet takes a corner by its point under the Curve filter", () => {
    const draft = new Draft(openSketch(undefined));
    const first = draft.line([5, 5], [25, 5]);
    const second = draft.line([25, 5], [25, 15]);
    draft.constrain("coincident", [first.p2!, second.p1!]);
    const editor = editorOf(draft);
    editor.setTool("fillet");
    expect(editor.current.typeFilter).toBe("curve");
    editor.pointer("down", [25, 5], none);
    expect(selectedIds(editor)).toEqual([first.id, second.id].sort((a, b) => a - b));
  });

  it("Fillet with Delete Third Curve takes a third pick and deletes it; Page Down toggles the alternate fillet", async () => {
    const draft = new Draft(openSketch(undefined));
    const left = draft.line([5, 0], [5, 25]);
    const right = draft.line([25, 0], [25, 25]);
    const bottom = draft.line([0, 5], [30, 5]);
    const editor = editorOf(draft);
    editor.setTool("fillet", { filletDeleteThird: true });
    expect(editor.key("PageDown")).toBe(true);
    expect(editor.current.options.filletAlternate).toBe(true);
    editor.key("PageDown");
    expect(editor.current.options.filletAlternate).toBe(false);
    editor.pointer("down", [5, 20], none);
    editor.pointer("down", [25, 20], none);
    expect(editor.current.cue).toBe("Select the third curve: the fillet is tangent to it, and it is deleted");
    editor.pointer("move", [15, 5], none);
    editor.pointer("down", [15, 5], none);
    for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
    const { entities } = editor.current.data;
    expect(entities.some((entity) => entity.id === bottom.id)).toBe(false);
    const arc = entities.find((entity) => entity.type === "arc")!;
    expect(distance(pointAt(entities, arc.center), [15, 15])).toBeLessThan(1e-9);
    expect(entities.some((entity) => entity.id === left.id) && entities.some((entity) => entity.id === right.id)).toBe(true);
    editor.setOptions({ filletDeleteThird: false });
  });
});

describe("curves adopted from outside the sketch", () => {
  it("take new ids, keep what they carry and can be undone", () => {
    const { editor } = open();
    const before = editor.current.data.nextId;
    const reference = { source: { edge: "e1" } };
    const last = editor.adopt([
      { id: 1, type: "point", x: 0, y: 5 },
      { id: 2, type: "point", x: 10, y: 5 },
      { id: 3, type: "line", p1: 1, p2: 2, reference } as never,
    ]);
    expect(last).toBe(before + 2);
    const line = editor.current.data.entities.find((entity) => entity.id === last);
    expect(line).toMatchObject({ type: "line", p1: before, p2: before + 1, reference });
    expect(editor.current.data.nextId).toBe(before + 3);
    expect(editor.itemAt([5, 5])).toEqual({ kind: "entity", id: last });
    editor.undo();
    expect(editor.current.data.entities.some((entity) => entity.id === last)).toBe(false);
    expect(editor.adopt([])).toBeNull();
  });
});

describe("Project Curve in the sketcher", () => {
  it("each command that collects objects asks for its own", () => {
    const { editor } = open();
    editor.setTool("project");
    expect(editor.current.cue).toBe("Select edges or faces of the model, curves of other sketches or datum axes to project");
    editor.setTool("constraint", { constraintKind: "coincident" });
    expect(editor.current.cue).toBe("Select the object to constrain");
    for (const tool of ["mirror", "offset", "pattern"] as const) {
      editor.setTool(tool);
      expect(editor.current.cue).toBe("Select the Curve");
    }
  });

  it("a dimension of a projected curve alone is a reference dimension", async () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [40, 0]);
    Object.assign(draft.entity(line.id)!, { projected: { object: { type: "edge", body: "2", name: "a" }, associative: true } });
    const editor = editorOf(draft);
    editor.select({ kind: "entity", id: line.id }, false);
    await editor.acceptProposal();
    expect(editor.current.data.constraints.some((constraint) => constraint.type === "length")).toBe(false);
    expect(editor.current.data.references).toMatchObject([{ type: "length", refs: [line.id] }]);
    expect(editor.current.message).toBe("Projected curves are held where the model puts them: the dimension is a reference dimension");
  });

  it("the state of the sketch tells the projected curves that lost their object", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [40, 0]);
    Object.assign(draft.entity(line.id)!, { projected: { object: { type: "edge", body: "2", name: "a" }, associative: true } });
    const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => ({ sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved: true, dof: 0, failed: [], redundant: [] }),
      unitsPerPixel: () => 0.1,
      changed: () => {},
    };
    const editor = new SketchEditor(host, { featureId: 3, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored, lost: [line.id] });
    expect(editor.current.lost).toEqual([line.id]);
    expect(constraintStatus(editor.current)).toBe("Sketch is fully constrained; 1 projected curve has lost its object");
  });
});

describe("solved ellipse", () => {
  it("takes the radii and the rotation the engine solves it to", async () => {
    const draft = new Draft(openSketch(undefined));
    const shape = draft.ellipse([0, 0], 20, 10, 0);
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => ({
        sketch: { entities: sketch.entities.map((entity) => (entity.id === shape.id ? { ...entity, radius: 40, minorRadius: 12, rotation: -30 } : entity)), constraints: sketch.constraints },
        solved: true,
        dof: 0,
        failed: [],
        redundant: [],
      }),
      unitsPerPixel: () => 0.1,
      changed: () => {},
    };
    const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
    const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
    for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
    const solved = editor.current.data.entities.find((entity) => entity.id === shape.id)!;
    expect([solved.radius, solved.minorRadius, solved.rotation]).toEqual([40, 12, -30]);
  });

  it("is picked along its curve and not inside it", () => {
    const draft = new Draft(openSketch(undefined));
    const shape = draft.ellipse([50, 50], 20, 10, 0);
    const host: EditorHost = { solve: async (sketch): Promise<SolveResult> => ({ sketch, solved: true, dof: 0, failed: [], redundant: [] }), unitsPerPixel: () => 0.1, changed: () => {} };
    const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
    const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
    expect(editor.itemAt([70.2, 50])).toEqual({ kind: "entity", id: shape.id });
    expect(editor.itemAt([50, 60.3])).toEqual({ kind: "entity", id: shape.id });
    expect(editor.itemAt([55, 52])).toBeNull();

    const splines = () => editor.current.data.entities.filter((entity) => entity.type === "spline").length;
    editor.select({ kind: "entity", id: shape.id }, false);
    editor.setTool("offset", { offsetDistance: "2", offsetCopies: "1", offsetSymmetric: false });
    expect(editor.applyTool(true)).toBe(true);
    expect(splines()).toBe(1);
  });
});

describe("editing existing curves", () => {
  const settle = async () => {
    for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const none = { shift: false, ctrl: false, alt: false };
  const click = async (editor: SketchEditor, at: [number, number]) => {
    editor.pointer("move", at, none);
    editor.pointer("down", at, none);
    editor.pointer("up", at, none);
    await settle();
  };
  /** A line from -20 to 20 along y = 5, crossed by two verticals at x = -10 and x = 10. */
  const crossed = () => {
    const draft = new Draft(openSketch(undefined));
    const horizontal = draft.line([-20, 5], [20, 5]);
    const left = draft.line([-10, -10], [-10, 20]);
    const right = draft.line([10, -10], [10, 20]);
    return { draft, horizontal, left, right };
  };

  it("says which dimension a Quick Trim had to remove", async () => {
    const { draft, horizontal } = crossed();
    draft.dimension("hdistance", [horizontal.p1!, horizontal.p2!], 40);
    const editor = editorOf(draft);
    editor.setTool("trim");
    await click(editor, [-15, 5]);
    expect(editor.current.data.constraints.some((constraint) => constraint.type === "hdistance")).toBe(false);
    expect(editor.current.message).toBe("Quick Trim removed what no longer applies: Dimension 40");
  });

  it("trims every curve a stroke crosses when it is released, in one step of undo, however fast the pointer went", async () => {
    const { draft, horizontal, left, right } = crossed();
    const editor = editorOf(draft);
    editor.setTool("trim");
    const before = editor.current.data;
    editor.pointer("down", [-15, 8], none);
    editor.pointer("move", [-15, 2], none);
    editor.pointer("move", [15, 2], none);
    expect(editor.current.data).toBe(before);
    expect(editor.current.rubber).toContainEqual([[-15, 8], [-15, 2], [15, 2]]);
    editor.pointer("up", [15, 8], none);
    await settle();
    const below = (id: number) => {
      const entity = editor.current.data.entities.find((candidate) => candidate.id === id)!;
      return Math.min(pointAt(editor.current.data.entities, entity.p1)[1], pointAt(editor.current.data.entities, entity.p2)[1]);
    };
    expect(below(left.id)).toBeCloseTo(5);
    expect(below(right.id)).toBeCloseTo(5);
    expect(pointAt(editor.current.data.entities, editor.current.data.entities.find((entity) => entity.id === horizontal.id)!.p1)[0]).toBeCloseTo(-10);
    editor.undo();
    expect(editor.current.data.entities).toEqual(before.entities);
  });

  it("copies curves with the relations and dimensions among them, and pastes them where the click is, in one step of undo", async () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [10, 0]);
    const b = draft.line([10, 0], [10, 6]);
    const outside = draft.line([20, 20], [30, 20]);
    draft.constrain("coincident", [a.p2!, b.p1!]);
    draft.constrain("horizontal", [a.id]);
    draft.constrain("parallel", [a.id, outside.id]);
    const width = draft.dimension("hdistance", [a.p1!, a.p2!], 10);
    draft.data.constraints.find((constraint) => constraint.id === width)!.name = "p7";
    const editor = editorOf(draft);
    editor.select({ kind: "entity", id: a.id }, false);
    editor.select({ kind: "entity", id: b.id }, false);
    editor.copySelection();
    expect(editor.current.message).toBe("2 objects copied: Ctrl+V places the copy");
    const before = editor.current.data;
    editor.paste();
    expect(editor.current.tool).toBe("paste");
    editor.pointer("move", [105, 53], none);
    expect(editor.current.rubber).toContainEqual([[100, 50], [110, 50]]);
    await click(editor, [105, 53]);
    const data = editor.current.data;
    const fresh = data.entities.filter((entity) => entity.type === "line" && entity.id >= before.nextId);
    expect(fresh.map((line) => [pointAt(data.entities, line.p1), pointAt(data.entities, line.p2)])).toEqual([
      [[100, 50], [110, 50]],
      [[110, 50], [110, 56]],
    ]);
    const added = data.constraints.filter((constraint) => constraint.id >= before.nextId);
    expect(added.map((constraint) => constraint.type).sort()).toEqual(["coincident", "hdistance", "horizontal"]);
    expect(added.find((constraint) => constraint.type === "hdistance")).toMatchObject({ value: 10 });
    expect(added.find((constraint) => constraint.type === "hdistance")?.name).toBeUndefined();
    expect(editor.current.tool).toBe("select");
    expect(editor.current.selection.map((item) => item.id)).toEqual(fresh.map((line) => line.id));
    editor.undo();
    expect(editor.current.data.entities).toEqual(before.entities);
  });

  it("moves the selected curves from a point to a point, and says which relation to the curves that stay it removed", async () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [10, 0]);
    const outside = draft.line([20, 20], [30, 20]);
    draft.constrain("parallel", [a.id, outside.id]);
    draft.dimension("hdistance", [a.p1!, a.p2!], 10);
    const editor = editorOf(draft);
    editor.select({ kind: "entity", id: a.id }, false);
    editor.setTool("move");
    expect(editor.current.cue).toBe("Specify From Point");
    await click(editor, [0, 0]);
    editor.pointer("move", [5, 7], none);
    expect(editor.current.rubber).toContainEqual([[5, 7], [15, 7]]);
    await click(editor, [5, 7]);
    const data = editor.current.data;
    const line = data.entities.find((entity) => entity.id === a.id)!;
    expect([pointAt(data.entities, line.p1), pointAt(data.entities, line.p2)]).toEqual([[5, 7], [15, 7]]);
    expect(data.constraints.some((constraint) => constraint.type === "parallel")).toBe(false);
    expect(data.constraints.find((constraint) => constraint.type === "hdistance")?.value).toBe(10);
    expect(editor.current.message).toBe(`Move Curve removed what no longer applies: Parallel: Line ${a.id}, Line ${outside.id}`);
  });

  it("keeps the dimension of a filleted corner and says nothing was lost", async () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [40, 0]);
    const b = draft.line([40, 0], [40, 30]);
    draft.constrain("coincident", [a.p2!, b.p1!]);
    const width = draft.dimension("hdistance", [a.p1!, a.p2!], 40);
    const editor = editorOf(draft);
    editor.setTool("fillet");
    await click(editor, [30, 0]);
    await click(editor, [40, 10]);
    await click(editor, [36, 4]);
    expect(editor.current.data.entities.some((entity) => entity.type === "arc")).toBe(true);
    expect(editor.current.data.constraints.find((constraint) => constraint.id === width)?.value).toBe(40);
    expect(editor.current.message).toBe("");
  });
});

describe("selection rectangle outside commands", () => {
  const none: Modifiers = { shift: false, ctrl: false, alt: false };
  function plate() {
    const draft = new Draft(openSketch(undefined));
    const bottom = draft.line([0, 0], [40, 0]);
    const side = draft.line([40, 0], [40, 30]);
    const length = draft.dimension("length", [bottom.id], 40, [20, -5]);
    const horizontal = draft.constrain("horizontal", [bottom.id]);
    return { editor: editorOf(draft), bottom, side, length, horizontal };
  }
  const drag = (editor: SketchEditor, from: Vec2, to: Vec2) => {
    editor.pointer("down", from, none);
    editor.pointer("move", [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], none);
    editor.pointer("move", to, none);
    const boxed = editor.current.boxed.map((item) => `${item.kind}:${item.id}`).sort();
    editor.pointer("up", to, none);
    return boxed;
  };
  const taken = (editor: SketchEditor) => editor.current.selection.map((item) => `${item.kind}:${item.id}`).sort();

  it("dragged rightwards takes what lies wholly inside, leftwards what it crosses", () => {
    const inside = plate();
    drag(inside.editor, [-2, -8], [30, 2]);
    expect(taken(inside.editor)).toEqual([`constraint:${inside.horizontal}`, `constraint:${inside.length}`].sort());
    const crossing = plate();
    drag(crossing.editor, [30, 2], [-2, -8]);
    expect(taken(crossing.editor)).toEqual([`constraint:${crossing.horizontal}`, `constraint:${crossing.length}`, `entity:${crossing.bottom.id}`].sort());
  });

  it("takes the dimensions and the symbols drawn inside it, and preselects them while it is dragged", () => {
    const { editor, bottom, side, length, horizontal } = plate();
    const boxed = drag(editor, [-5, -10], [45, 35]);
    const all = [`constraint:${horizontal}`, `constraint:${length}`, `entity:${bottom.id}`, `entity:${side.id}`].sort();
    expect(boxed).toEqual(all);
    expect(taken(editor)).toEqual(all);
    expect(editor.current.boxed).toEqual([]);
  });
});

describe("double-click on a curve", () => {
  const none: Modifiers = { shift: false, ctrl: false, alt: false };
  const doubleClick = (editor: SketchEditor, at: Vec2) => {
    for (const type of ["down", "up", "down", "up", "double"] as const) editor.pointer(type, at, none);
  };

  it("opens the value box of its dimension", async () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [40, 0]);
    const length = draft.dimension("length", [line.id], 40, [20, -5]);
    const editor = editorOf(draft);
    doubleClick(editor, [20, 0]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editor.current.editing).toBe(length);
  });

  it("makes the proposed dimension of an undimensioned curve and opens its value box", async () => {
    const { editor, line } = open();
    doubleClick(editor, [18, 0]);
    for (let wait = 0; wait < 20 && editor.current.editing === null; wait += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    const made = editor.current.data.constraints.find((constraint) => constraint.type === "length" && constraint.refs[0] === line.id);
    expect(made).toBeDefined();
    expect(editor.current.editing).toBe(made!.id);
  });
});

describe("Hide in a sketch", () => {
  it("leaves a hidden curve and its dimension out of picking until Show All, and undoes", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 10], [40, 10]);
    const length = draft.dimension("length", [line.id], 40, [20, 5]);
    const editor = editorOf(draft);
    editor.select({ kind: "entity", id: line.id }, false);
    editor.hideSelection();
    expect(editor.current.data.hidden).toEqual([line.id]);
    expect(editor.itemAt([20, 10])).toBeNull();
    expect(storeSketch(editor.current.data).hidden).toEqual([line.id]);
    expect(openSketch({ ...storeSketch(editor.current.data), plane } as StoredSketch).hidden).toEqual([line.id]);
    expect(editor.current.data.constraints.some((constraint) => constraint.id === length)).toBe(true);
    editor.showAll();
    expect(editor.itemAt([20, 10])).toEqual({ kind: "entity", id: line.id });
    editor.undo();
    expect(editor.current.data.hidden).toEqual([line.id]);
  });
});

describe("a value that changes", () => {
  const settle = async () => {
    for (let k = 0; k < 16; k++) await new Promise((resolve) => setTimeout(resolve, 0));
  };

  it("is refused when it conflicts, the box open again and the dimension at fault named", async () => {
    const draft = new Draft(openSketch(undefined));
    const bottom = draft.line([0, 0], [39, 0]);
    const top = draft.line([0, 20], [39, 20]);
    const width = draft.dimension("length", [bottom.id], 39);
    const span = draft.dimension("distance", [bottom.p1!, top.p2!], Math.hypot(39, 20));
    const editor = editorOf(draft);
    const host = (editor as unknown as { host: EditorHost }).host;
    const solve = host.solve;
    host.solve = async (sketch, drag) => {
      const result = await solve(sketch, drag);
      const asked = sketch.constraints.find((constraint) => constraint.id === span);
      return asked?.value === 250 ? { ...result, solved: false, failed: [span, width] } : result;
    };
    await settle();
    editor.setDimensionValue(span, "250");
    await settle();
    const kept = editor.current.data.constraints.find((constraint) => constraint.id === span)!;
    expect(kept.value).toBeCloseTo(Math.hypot(39, 20), 9);
    expect(editor.current.editing).toBe(span);
    expect(editor.current.solved).toBe(true);
    expect(editor.current.message).toBe("The value 250 conflicts with Dimension 39: not applied");
  });

  it("keeps the end of a line nearer the origin where it is", async () => {
    const draft = new Draft(openSketch(undefined));
    draft.line([0, 0], [80, 0]);
    const side = draft.line([80, 50], [80, 0]);
    const height = draft.dimension("length", [side.id], 50);
    draft.dimension("length", [draft.data.entities.find((entity) => entity.type === "line")!.id], 80);
    const sent: SketchConstraint[][] = [];
    const editor = editorOf(draft);
    const host = (editor as unknown as { host: EditorHost }).host;
    const solve = host.solve;
    host.solve = (sketch, drag) => {
      sent.push(sketch.constraints);
      return solve(sketch, drag);
    };
    await settle();
    sent.length = 0;
    editor.setDimensionValue(height, "40");
    await settle();
    const anchors = sent[0]!.filter((constraint) => constraint.type === "fixed" && constraint.id >= 2_100_000_000);
    expect(anchors.map((constraint) => constraint.refs[0])).toEqual([side.p2]);
  });

  it("scales a sketch with no other dimension about its origin, the first time a size is typed", async () => {
    const draft = new Draft(openSketch(undefined));
    const bottom = draft.line([10, 0], [60, 0]);
    const hole = draft.circle([20, 10], 4);
    const width = draft.dimension("length", [bottom.id], 50);
    const editor = editorOf(draft);
    await settle();
    editor.setDimensionValue(width, "100");
    await settle();
    const { entities } = editor.current.data;
    expect(pointAt(entities, bottom.p1)).toEqual([20, 0]);
    expect(pointAt(entities, hole.center)).toEqual([40, 20]);
    expect(entities.find((entity) => entity.id === hole.id)!.radius).toBe(8);
    const second = new Draft(editor.current.data);
    second.dimension("diameter", [hole.id], 16);
    const again = editorOf(second);
    await settle();
    again.setDimensionValue(width, "50");
    await settle();
    expect(pointAt(again.current.data.entities, hole.center)).toEqual([40, 20]);
  });
});
