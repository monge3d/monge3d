// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { PlaneRef, SolveResult, Vec2 } from "../engine/types";
import { formatDimension, proposedValue } from "./dimensions";
import { SketchEditor, type EditorHost } from "./editor";
import { distance, pointAt } from "./geometry";
import { Draft, openSketch, storeSketch, type StoredSketch } from "./model";

const plane = { type: "datum", name: "XY" } as PlaneRef;
const none = { shift: false, ctrl: false, alt: false };

function editorOf(draft = new Draft(openSketch(undefined))) {
  const host: EditorHost = {
    solve: async (sketch): Promise<SolveResult> => ({ sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved: true, dof: 0, failed: [], redundant: [] }),
    unitsPerPixel: () => 0.1,
    changed: () => {},
  };
  const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
  return new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
}

const settle = async () => {
  for (let k = 0; k < 8; k++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const click = (editor: SketchEditor, at: Vec2) => {
  editor.pointer("move", at, none);
  editor.pointer("down", at, none);
  editor.pointer("up", at, none);
};
const type = (editor: SketchEditor, text: string) => {
  for (const key of text) editor.key(key === "\t" ? "Tab" : key);
};
const lines = (editor: SketchEditor) => editor.current.data.entities.filter((entity) => entity.type === "line" && entity.id !== editor.current.data.csys.x && entity.id !== editor.current.data.csys.y);
const circles = (editor: SketchEditor) => editor.current.data.entities.filter((entity) => entity.type === "circle");
const fields = (editor: SketchEditor) => editor.current.input?.fields.map((field) => `${field.label} ${field.text}`) ?? [];

describe("values typed while drawing", () => {
  it("reads a formula: 50/2 gives a diameter of 25", () => {
    const editor = editorOf();
    editor.setTool("circle");
    editor.pointer("move", [5, 5], none);
    type(editor, "-40\t30");
    editor.key("Enter");
    type(editor, "50/2");
    expect(fields(editor)).toEqual(["Diameter 50/2"]);
    editor.key("Enter");
    expect(circles(editor)).toHaveLength(1);
    expect(editor.current.data.constraints.find((constraint) => constraint.type === "diameter")?.value).toBe(25);
    expect(pointAt(editor.current.data.entities, circles(editor)[0]!.center)).toEqual([-40, 30]);
  });

  it("reads a named dimension and a unit once a box is taken", () => {
    const draft = new Draft(openSketch(undefined));
    const side = draft.line([0, -20], [8, -20]);
    draft.constrain("length", [side.id],{ value: 8, name: "p1" });
    const editor = editorOf(draft);
    editor.setTool("circle");
    editor.pointer("move", [40, 40], none);
    expect(editor.key("p")).toBe(false);
    type(editor, "40\t40");
    editor.key("Enter");
    type(editor, "\tp1*2");
    expect(fields(editor)).toEqual(["Diameter p1*2"]);
    editor.key("Enter");
    expect(editor.current.data.constraints.find((constraint) => constraint.type === "diameter")?.value).toBe(16);
    editor.pointer("move", [80, 40], none);
    type(editor, "80\t40\t10mm");
    expect(fields(editor)).toEqual(["XC 80", "YC 40", "Diameter 10mm"]);
    editor.key("Enter");
    expect(editor.current.data.constraints.filter((constraint) => constraint.type === "diameter").map((constraint) => constraint.value)).toEqual([16, 10]);
  });

  it("gives letters back to the command keys after a fillet, keeping its radius", () => {
    const draft = new Draft(openSketch(undefined));
    draft.line([10, 10], [40, 10]);
    draft.line([10, 10], [10, 40]);
    const editor = editorOf(draft);
    editor.setTool("fillet");
    type(editor, "3");
    editor.pointer("down", [25, 10], none);
    editor.pointer("down", [10, 25], none);
    expect(editor.key("l")).toBe(false);
    expect(fields(editor)).toEqual(["Radius 3"]);
  });

  it("reads sums and differences", () => {
    const editor = editorOf();
    editor.setTool("line");
    click(editor, [0, 0.5]);
    type(editor, "10+5\t30-30");
    editor.key("Enter");
    expect(editor.current.data.constraints.find((constraint) => constraint.type === "length")?.value).toBe(15);
  });

  it("refuses a value it cannot read, and says so", () => {
    const editor = editorOf();
    editor.setTool("circle");
    editor.pointer("move", [5, 5], none);
    type(editor, "4*/");
    expect(editor.key("Enter")).toBe(true);
    expect(editor.current.message).toMatch(/cannot be read/);
    expect(editor.current.data.entities.filter((entity) => entity.type === "circle")).toHaveLength(0);
  });

  it("gives a negative length its direction, and a positive dimension", () => {
    const editor = editorOf();
    editor.setTool("line");
    click(editor, [10, 10]);
    type(editor, "-20\t0");
    editor.key("Enter");
    const line = lines(editor).at(-1)!;
    expect(pointAt(editor.current.data.entities, line.p2)).toEqual([-10, 10]);
    expect(editor.current.data.constraints.find((constraint) => constraint.type === "length")?.value).toBe(20);
  });

  it("shows live values with a fixed number of decimals", () => {
    const editor = editorOf();
    editor.setTool("line");
    editor.pointer("move", [100, 7.5], none);
    expect(fields(editor)).toEqual(["XC 100.000", "YC 7.500"]);
  });

  it("keeps the boxes at the pointer, not at the end the typed values give", () => {
    const editor = editorOf();
    editor.setTool("line");
    click(editor, [0, 10]);
    editor.pointer("move", [5, 10], none);
    type(editor, "500");
    expect(editor.current.input?.at).toEqual([5, 10]);
  });
});

describe("the chain of Profile", () => {
  it("starts on the point its typed coordinates fall on, and closes on it", () => {
    const editor = editorOf();
    editor.setTool("profile");
    editor.pointer("move", [7, 7], none);
    type(editor, "0\t0");
    editor.key("Enter");
    click(editor, [30, 0.05]);
    click(editor, [30, 20]);
    click(editor, [0, 0]);
    expect(lines(editor)).toHaveLength(3);
    expect(editor.current.cue).toMatch(/first point/);
  });

  it("goes back to the end of the previous curve on Undo, the chain kept", async () => {
    const editor = editorOf();
    editor.setTool("profile");
    click(editor, [10, 10]);
    click(editor, [30, 10]);
    await settle();
    click(editor, [30, 30]);
    await settle();
    editor.undo();
    expect(lines(editor)).toHaveLength(1);
    expect(editor.current.cue).not.toMatch(/first point/);
    click(editor, [10, 40]);
    const line = lines(editor).at(-1)!;
    expect(pointAt(editor.current.data.entities, line.p1)).toEqual([30, 10]);
    editor.undo();
    editor.undo();
    expect(lines(editor)).toHaveLength(0);
    click(editor, [10, 50]);
    expect(pointAt(editor.current.data.entities, lines(editor)[0]!.p1)).toEqual([10, 10]);
  });

  it("ends on Break Chain, the command kept", () => {
    const editor = editorOf();
    editor.setTool("profile");
    click(editor, [10, 10]);
    click(editor, [30, 10]);
    editor.breakChain();
    expect(editor.current.tool).toBe("profile");
    expect(editor.current.cue).toMatch(/first point/);
  });

  it("makes an arc of a typed radius and sweep angle", () => {
    const editor = editorOf();
    editor.setTool("profile");
    click(editor, [0, 20]);
    click(editor, [20, 20]);
    editor.toggleProfileMode();
    editor.pointer("move", [24, 20.5], none);
    editor.pointer("move", [24, 24], none);
    expect(editor.current.input?.fields.map((field) => field.label)).toEqual(["Radius", "Sweep Angle"]);
    expect(editor.current.symbol?.leaving).toEqual([1, 0]);
    type(editor, "5\t90");
    editor.key("Enter");
    const arc = editor.current.data.entities.find((entity) => entity.type === "arc")!;
    const ends = [pointAt(editor.current.data.entities, arc.p1), pointAt(editor.current.data.entities, arc.p2)];
    expect(ends.some((end) => distance(end, [25, 25]) < 1e-9)).toBe(true);
    expect(pointAt(editor.current.data.entities, arc.center)).toEqual([20, 25]);
  });
});

describe("the arc of Profile chosen away from the end of the chain", () => {
  it("leaves in no direction until the cursor has been in the symbol", () => {
    const editor = editorOf();
    editor.setTool("profile");
    click(editor, [0, 20]);
    click(editor, [20, 20]);
    editor.pointer("move", [0, 40], none);
    editor.toggleProfileMode();
    editor.pointer("move", [0, 41], none);
    expect(editor.current.symbol?.leaving).toBeNull();
    editor.pointer("move", [20, 20], none);
    editor.pointer("move", [20, 25], none);
    const leaving = editor.current.symbol?.leaving;
    expect([Math.abs(leaving![0]), leaving![1]]).toEqual([0, 1]);
  });
});

describe("the diameter a circle keeps", () => {
  it("shows in a box, asks again on the centre of a circle, and is released by Escape", () => {
    const editor = editorOf();
    editor.setTool("circle");
    click(editor, [50, 50]);
    type(editor, "12");
    editor.key("Enter");
    expect(circles(editor)).toHaveLength(1);
    editor.pointer("move", [80, 50], none);
    expect(fields(editor)).toEqual(["XC 80.000", "YC 50.000", "Diameter 12.000"]);
    expect(editor.current.rubber).toHaveLength(1);
    click(editor, [50, 50]);
    expect(circles(editor)).toHaveLength(1);
    expect(fields(editor).map((field) => field.split(" ")[0])).toEqual(["Diameter"]);
    editor.escape();
    click(editor, [80, 50]);
    expect(circles(editor)).toHaveLength(2);
    editor.escape();
    expect(fields(editor).map((field) => field.split(" ")[0])).toEqual(["XC", "YC"]);
    expect(editor.current.tool).toBe("circle");
  });
});

describe("the precision of a dimension", () => {
  it("shows a typed value as typed, a measured one to three decimals, a proposal as a click makes it", () => {
    expect(formatDimension({ id: 1, type: "length", refs: [2], value: 10.0004 }, 10.0004, "value")).toBe("10.0004");
    expect(formatDimension({ id: 1, type: "length", refs: [2] }, 27.391304, "value")).toBe("27.391");
    expect(proposedValue("length", 23.478)).toBe(23.5);
    expect(proposedValue("length", 25.41, "in")).toBe(25.4);
  });
});

describe("the proposed dimension of one line", () => {
  it("becomes its horizontal or vertical extent when its text is dragged above or beside it", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [30, 30]);
    const editor = editorOf(draft);
    editor.select({ kind: "entity", id: line.id }, false);
    const id = editor.current.proposed!.id;
    expect(editor.current.proposed).toMatchObject({ type: "length" });
    editor.moveLabel(id, [15, -10]);
    expect(editor.current.proposed).toMatchObject({ type: "hdistance", refs: [line.p1, line.p2], label: [15, -10] });
    editor.moveLabel(id, [-10, 15]);
    expect(editor.current.proposed).toMatchObject({ type: "vdistance", refs: [line.p1, line.p2] });
    editor.moveLabel(id, [5, 25]);
    expect(editor.current.proposed).toMatchObject({ type: "length", refs: [line.id] });
  });
});

describe("dimensions placed by the dimension command", () => {
  function withLine() {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([10, 5], [47.4, 5]);
    return { editor: editorOf(draft), line };
  }

  it("take the rounded value a proposed one takes", async () => {
    const { editor } = withLine();
    editor.setTool("dimension");
    click(editor, [20, 5]);
    click(editor, [20, -10]);
    await settle();
    const made = editor.current.data.constraints.find((constraint) => constraint.type === "hdistance" || constraint.type === "length");
    expect(made?.value).toBe(37);
    expect(editor.current.editing).toBe(made?.id);
  });

  it("are placed by a click on an axis once an object is picked", async () => {
    const { editor } = withLine();
    editor.setTool("dimension");
    click(editor, [20, 5]);
    click(editor, [0, -10]);
    await settle();
    expect(editor.current.data.constraints.some((constraint) => constraint.type === "angle")).toBe(false);
    expect(editor.current.data.constraints.some((constraint) => constraint.type === "hdistance" || constraint.type === "length" || constraint.type === "distance")).toBe(true);
  });
});
