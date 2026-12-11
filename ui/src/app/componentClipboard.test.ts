// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { ComponentClipboard } from "../engine/client";
import { clipboardKey, clipboardLabel, clipboardTargets, copiedStatus, pastedStatus, pasteOutcome, pasteRefusal, type ClipboardKeyState } from "./componentClipboard";
import type { Target } from "./store";

const one: ComponentClipboard = { assembly: "a", components: [{ source: 2, name: "brick", partName: "brick" }], constraints: [{}, {}] };
const two: ComponentClipboard = { assembly: "a", components: [{ source: 2, name: "", partName: "brick" }, { source: 3 }], constraints: [] };

const component = (id: number, path: number[] = [id]): Target => ({ kind: "component", id, path });

describe("the clipboard of components", () => {
  it("names what it holds", () => {
    expect(clipboardLabel(one)).toBe("brick");
    expect(clipboardLabel({ ...two, components: [two.components[0]!] })).toBe("brick");
    expect(clipboardLabel({ ...two, components: [two.components[1]!] })).toBe("Component 3");
    expect(clipboardLabel(two)).toBe("2 components");
  });

  it("takes the selected first-level components, or the one a menu was opened on when it is not among them", () => {
    const selection = [component(2), component(3), component(5, [4, 5]), { kind: "feature", id: 9 } as Target];
    expect(clipboardTargets(selection)).toEqual([2, 3]);
    expect(clipboardTargets(selection, 3)).toEqual([2, 3]);
    expect(clipboardTargets(selection, 7)).toEqual([7]);
    expect(clipboardTargets([], 7)).toEqual([7]);
    expect(clipboardTargets([])).toEqual([]);
  });

  it("says what Copy, Cut and Paste did", () => {
    expect(copiedStatus(one, null)).toBe("brick copied with 2 constraints: Paste (Ctrl+V) puts a copy where it stands");
    expect(copiedStatus(two, { constraints: 0, components: 2 })).toBe("2 components cut: Paste (Ctrl+V) puts them back where they stood");
    expect(copiedStatus(one, { constraints: 2, components: 3 })).toBe("brick cut with 2 constraints, 2 pattern instances deleted with it: Paste (Ctrl+V) puts it back where it stood");
    expect(pastedStatus("brick", null, { constraints: [{}], dropped: [] })).toBe("brick pasted with 1 constraint, where it stood: Move places it");
    expect(pastedStatus("brick", "shelf", { constraints: [], dropped: [4, 5] })).toBe("brick pasted into shelf, where it stood; 2 constraints to what was not copied left out: Move places it");
  });
});

describe("the keys of the clipboard", () => {
  const idle: ClipboardKeyState = { busy: false, drawing: false, components: true, bodies: false, held: true, textSelected: false };

  it("copy, cut and paste components in an assembly", () => {
    expect(clipboardKey("c", idle)).toBe("copy");
    expect(clipboardKey("x", idle)).toBe("cut");
    expect(clipboardKey("v", idle)).toBe("paste");
    expect(clipboardKey("a", idle)).toBeNull();
  });

  it("leave the keys to a sketch, a command, a dialog of the assembly or Measure", () => {
    for (const letter of ["c", "x", "v"]) expect(clipboardKey(letter, { ...idle, busy: true })).toBeNull();
  });

  it("do nothing in a drawing", () => {
    for (const letter of ["c", "x", "v"]) expect(clipboardKey(letter, { ...idle, drawing: true })).toBeNull();
  });

  it("need components selected to copy or cut, and something copied to paste", () => {
    expect(clipboardKey("c", { ...idle, components: false })).toBeNull();
    expect(clipboardKey("x", { ...idle, components: false })).toBeNull();
    expect(clipboardKey("v", { ...idle, components: false })).toBe("paste");
    expect(clipboardKey("v", { ...idle, held: false })).toBeNull();
  });

  it("copy bodies of the part selected, which cannot be cut", () => {
    expect(clipboardKey("c", { ...idle, components: false, bodies: true })).toBe("copy");
    expect(clipboardKey("x", { ...idle, components: false, bodies: true })).toBeNull();
    expect(clipboardKey("c", { ...idle, components: false, bodies: true, textSelected: true })).toBeNull();
  });

  it("let Ctrl+C copy text selected on the page", () => {
    expect(clipboardKey("c", { ...idle, textSelected: true })).toBeNull();
    expect(clipboardKey("x", { ...idle, textSelected: true })).toBe("cut");
  });
});

describe("a paste", () => {
  it("goes into an assembly, or a part once Assemblies is started, as Add Component does", () => {
    expect(pasteRefusal({ drawing: false, components: true, assemblies: true })).toBeNull();
    expect(pasteRefusal({ drawing: false, components: false, assemblies: true })).toBeNull();
    expect(pasteRefusal({ drawing: false, components: false, assemblies: false })).toMatch(/start Assemblies/);
    expect(pasteRefusal({ drawing: true, components: true, assemblies: true })).toMatch(/drawing/);
  });

  it("is undone in the subassembly it went into, and selects the copies there", () => {
    const into = pasteOutcome(1, { components: [{ id: 4 }, { id: 5 }], assembly: 7 }, [3]);
    expect(into.stepped).toBe(7);
    expect(into.selection).toEqual([component(4, [3, 4]), component(5, [3, 5])]);
    const here = pasteOutcome(1, { components: [{ id: 4 }] }, null);
    expect(here.stepped).toBe(1);
    expect(here.selection).toEqual([component(4)]);
  });
});
