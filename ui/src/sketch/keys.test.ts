// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { PlaneRef, SketchConstraint, SolveResult } from "../engine/types";
import { CONSTRAINT_KINDS } from "./constraints";
import { SketchEditor, type EditorHost } from "./editor";
import { CONSTRAINT_KEYS, constraintKeyAction, constraintShortcut, RESERVED_KEYS, sketchKeyAction, TOOL_KEYS, toolShortcut } from "./keys";
import { Draft, openSketch, storeSketch, type StoredSketch } from "./model";

const plane = { type: "datum", name: "XY" } as PlaneRef;

function sketch() {
  const draft = new Draft(openSketch(undefined));
  const slanted = draft.line([10, 10], [30, 20]);
  const other = draft.line([10, 40], [35, 52]);
  const circle = draft.circle([60, 60], 5);
  const free = draft.point([80, 15]);
  const sent: SketchConstraint[][] = [];
  const host: EditorHost = {
    solve: async (data): Promise<SolveResult> => {
      sent.push(data.constraints);
      return { sketch: { entities: data.entities, constraints: data.constraints }, solved: true, dof: 0, failed: [], redundant: [] };
    },
    unitsPerPixel: () => 0.1,
    changed: () => {},
  };
  const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
  const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
  return { editor, data: draft.data, slanted, other, circle, free, sent };
}

const settle = async () => {
  for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const none = { shift: false, ctrl: false, alt: false };
const has = (constraints: SketchConstraint[], type: string, refs: number[]) => constraints.some((constraint) => constraint.type === type && constraint.refs.join() === refs.join());

describe("sketch keys", () => {
  it("are single plain letters, none given twice or taken from a reserved command", () => {
    const tools = Object.keys(TOOL_KEYS);
    const constraints = Object.keys(CONSTRAINT_KEYS);
    for (const key of [...tools, ...constraints]) expect(key).toMatch(/^[a-z]$/);
    expect(constraints.filter((key) => tools.includes(key) || RESERVED_KEYS.has(key))).toEqual([]);
    const kinds = Object.values(CONSTRAINT_KEYS).flat();
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const kind of kinds) expect(CONSTRAINT_KINDS).toContain(kind);
  });

  it("include the letters of the curve, dimension and constraint commands", () => {
    expect(["profile", "line", "arc", "circle", "rectangle", "polygon", "spline", "fillet", "trim", "extend", "dimension", "constraint"].map((tool) => toolShortcut(tool as never))).toEqual(["Z", "L", "A", "O", "R", "P", "S", "F", "T", "E", "D", "C"]);
    expect([constraintShortcut("horizontal"), constraintShortcut("vertical"), constraintShortcut("horizontalAlignment"), constraintShortcut("collinear")]).toEqual(["H", "V", "H", undefined]);
  });

  it("start a command from a plain letter only, not shifted nor auto-repeated", () => {
    const press = (key: string, extra: Partial<KeyboardEvent> = {}) => sketchKeyAction({ key, shiftKey: false, repeat: false, ...extra });
    expect(press("x")).toEqual({ constraint: ["fixed"] });
    expect(press("L")).toEqual({ tool: "line" });
    expect(press("x", { shiftKey: true })).toBeNull();
    expect(press("l", { repeat: true })).toBeNull();
    expect(press("s")).toEqual({ tool: "spline" });
  });

  it("apply the first kind the selection suits, otherwise start the command with the first kind", () => {
    const { data, slanted, other, circle, free } = sketch();
    expect(constraintKeyAction(data, [slanted.id], CONSTRAINT_KEYS.h!)).toEqual({ kind: "horizontal", apply: true });
    expect(constraintKeyAction(data, [slanted.p1!, free], CONSTRAINT_KEYS.h!)).toEqual({ kind: "horizontalAlignment", apply: true });
    expect(constraintKeyAction(data, [free, slanted.id], CONSTRAINT_KEYS.i!)).toEqual({ kind: "pointOnCurve", apply: true });
    expect(constraintKeyAction(data, [slanted.id, other.id], CONSTRAINT_KEYS.q!)).toEqual({ kind: "equalLength", apply: true });
    expect(constraintKeyAction(data, [circle.id], CONSTRAINT_KEYS.h!)).toEqual({ kind: "horizontal", apply: false });
    expect(constraintKeyAction(data, [], CONSTRAINT_KEYS.k!)).toEqual({ kind: "parallel", apply: false });
  });

  it("constrain the selection in the editor, as the shortcut toolbar does", async () => {
    const { editor, slanted, other, sent } = sketch();
    editor.select({ kind: "entity", id: slanted.id }, false);
    editor.constrainByKey(CONSTRAINT_KEYS.h!);
    await settle();
    expect(has(editor.current.data.constraints, "horizontal", [slanted.id])).toBe(true);
    expect(editor.current.tool).toBe("select");
    editor.select({ kind: "entity", id: other.id }, false);
    editor.constrainByKey(CONSTRAINT_KEYS.k!);
    await settle();
    expect(editor.current.data.constraints.map((constraint) => `${constraint.type}:${constraint.refs.join()}`), editor.current.message).toContain(`parallel:${slanted.id},${other.id}`);
    expect(sent.length).toBeGreaterThan(0);
  });

  it("start the command waiting for picks when the selection does not suit", () => {
    const { editor, circle } = sketch();
    editor.select({ kind: "entity", id: circle.id }, false);
    editor.constrainByKey(CONSTRAINT_KEYS.v!);
    expect(editor.current.tool).toBe("constraint");
    expect(editor.current.options.constraintKind).toBe("vertical");
    expect(editor.current.data.constraints.some((constraint) => constraint.type === "vertical")).toBe(false);
  });

  it("keep the picks made in Geometric Constraints when another kind is keyed", () => {
    const { editor, slanted, circle } = sketch();
    editor.setTool("constraint", { constraintKind: "parallel" });
    editor.pointer("move", [20, 15], none);
    editor.pointer("down", [20, 15], none);
    editor.pointer("up", [20, 15], none);
    expect(editor.current.selection).toEqual([{ kind: "entity", id: slanted.id }]);
    editor.constrainByKey(CONSTRAINT_KEYS.i!);
    expect(editor.current.tool).toBe("constraint");
    expect(editor.current.options.constraintKind).toBe("coincident");
    expect(editor.current.data.constraints.some((constraint) => constraint.type === "coincident")).toBe(false);
    expect(editor.current.selection).toEqual([{ kind: "entity", id: slanted.id }]);
    expect(circle.id).toBeGreaterThan(0);
  });

  it("apply the keyed kind at once when the picks made in Geometric Constraints suit it", async () => {
    const { editor, slanted } = sketch();
    editor.setTool("constraint", { constraintKind: "parallel" });
    editor.pointer("move", [20, 15], none);
    editor.pointer("down", [20, 15], none);
    editor.pointer("up", [20, 15], none);
    editor.constrainByKey(CONSTRAINT_KEYS.h!);
    await settle();
    expect(has(editor.current.data.constraints, "horizontal", [slanted.id])).toBe(true);
    expect(editor.current.tool).toBe("constraint");
  });

  it("report a drag in progress until the pointer is released", () => {
    const { editor, free } = sketch();
    expect(editor.dragging).toBe(false);
    editor.pointer("down", [80, 15], none);
    editor.pointer("move", [90, 25], none);
    expect(editor.dragging).toBe(true);
    editor.pointer("up", [90, 25], none);
    expect(editor.dragging).toBe(false);
    expect(free).toBeGreaterThan(0);
  });
});

describe("key handler", () => {
  class FakeInput extends EventTarget {
    readonly tagName = "INPUT";
  }
  let app: typeof import("../app/controller");
  let store: typeof import("../app/store").store;
  beforeAll(async () => {
    const noop = () => {};
    vi.stubGlobal("window", { addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }), location: { search: "", href: "" }, innerWidth: 1000, innerHeight: 800 });
    vi.stubGlobal("HTMLInputElement", FakeInput);
    vi.stubGlobal("HTMLTextAreaElement", class {});
    vi.stubGlobal("HTMLSelectElement", class {});
    app = await import("../app/controller");
    store = (await import("../app/store")).store;
    store.set({ doc: 1 });
  });
  afterAll(() => vi.unstubAllGlobals());
  const press = (key: string, extra: Partial<KeyboardEvent> & { target?: unknown } = {}) =>
    app.key({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, target: null, ...extra } as unknown as KeyboardEvent);

  it("ignores a letter typed in a text field", () => {
    store.set({ command: null, recentCommands: [] });
    expect(press("x", { target: new FakeInput() })).toBe(false);
    expect(store.get().recentCommands).toEqual([]);
  });

  it("gives Ctrl+H to the section, not to Horizontal", () => {
    store.set({ sectionOpen: false, document: { ...store.get().document, hasSolid: true } as ReturnType<typeof store.get>["document"] });
    expect(press("h", { ctrlKey: true })).toBe(true);
    expect(store.get().sectionOpen).toBe(true);
  });

  it("starts Extrude on X outside a sketch", () => {
    store.set({ command: null, recentCommands: [] });
    expect(press("x")).toBe(true);
    expect(store.get().recentCommands[0]).toBe("extrude");
  });
});
