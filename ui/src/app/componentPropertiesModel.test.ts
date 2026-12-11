// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { AssemblyComponent, Expression } from "../engine/types";
import { colourHex, deformShown, deformStored, componentNameProblem, deformExpressions, deformText, deformValues, componentLooks, displayOverrideOf, hexColour, occurrenceFaceDisplay, propertiesChanges, propertiesDialogOf, reloadedDialog, withDeformValue } from "./componentPropertiesModel";

const node = (id: number, name: string, extra: Partial<AssemblyComponent> = {}): AssemblyComponent => ({
  id,
  path: [id],
  part: `p${id}`,
  partName: name,
  name,
  doc: id + 10,
  loaded: true,
  transform: { origin: [0, 0, 0], x: [1, 0, 0], z: [0, 0, 1] } as unknown as AssemblyComponent["transform"],
  matrix: [],
  referenceSet: "model",
  suppressed: false,
  visible: true,
  bodies: 1,
  children: [],
  ...extra,
});

describe("componentNameProblem", () => {
  const siblings = [node(1, "brick"), node(2, "brick"), node(3, "cube")];

  it("refuses an empty name and one another component has, whatever its case", () => {
    expect(componentNameProblem("  ", siblings[0]!, siblings)).toBe("Enter a component name");
    expect(componentNameProblem("CUBE", siblings[0]!, siblings)).toBe("Another component of this assembly is called cube: choose another name");
  });

  it("accepts the name kept, even when another component shares it, in another case too, and a new one", () => {
    expect(componentNameProblem("brick", siblings[0]!, siblings)).toBeNull();
    expect(componentNameProblem("Brick", siblings[0]!, siblings)).toBeNull();
    expect(componentNameProblem(" left brick ", siblings[0]!, siblings)).toBeNull();
  });
});

describe("componentNameProblem with a pattern", () => {
  it("ignores the names the instances share with their seed", () => {
    const siblings = [node(1, "bolt"), node(2, "bolt", { pattern: 1 }), node(3, "nut")];
    expect(componentNameProblem("bolt", siblings[2]!, siblings)).toBe("Another component of this assembly is called bolt: choose another name");
    expect(componentNameProblem("bolt", siblings[2]!, siblings.slice(1))).toBeNull();
  });
});

describe("reloadedDialog", () => {
  it("takes the stored values of the fields not edited, and keeps those typed", () => {
    const red = node(1, "brick", { color: [1, 0, 0] });
    const applied = propertiesDialogOf(red);
    // Undo took the colour away: the colour, not edited since, follows; Apply would send nothing.
    const undone = node(1, "brick");
    const reloaded = reloadedDialog(applied, undone);
    expect(reloaded.colour).toBeNull();
    expect(propertiesChanges(reloaded, undone)).toEqual({});
    // A name typed meanwhile stays.
    const typing = { ...applied, name: "left" };
    expect(reloadedDialog(typing, undone)).toMatchObject({ name: "left", colour: null });
    expect(reloadedDialog(applied, red)).toBe(applied);
  });
});

describe("propertiesChanges", () => {
  it("sends nothing when nothing changed, and only what changed otherwise", () => {
    const stored = node(1, "brick", { color: [1, 0.5, 0], translucency: 40, referenceOnly: true });
    const dialog = propertiesDialogOf(stored);
    expect(dialog).toMatchObject({ colour: "#ff8000", translucency: 40, referenceOnly: true, suppressed: false, tab: "general" });
    expect(propertiesChanges(dialog, stored)).toEqual({});
    expect(propertiesChanges({ ...dialog, name: " left ", suppressed: true }, stored)).toEqual({ name: "left", suppressed: true });
  });

  it("takes the overrides away with null and turns the colour into fractions", () => {
    const plain = node(1, "brick");
    const dialog = { ...propertiesDialogOf(plain), colour: "#0000ff", translucency: 30, referenceOnly: true };
    expect(propertiesChanges(dialog, plain)).toEqual({ color: [0, 0, 1], translucency: 30, referenceOnly: true });
    const coloured = node(1, "brick", { color: [0, 0, 1], translucency: 30 });
    expect(propertiesChanges({ ...propertiesDialogOf(coloured), colour: null, translucency: 0 }, coloured)).toEqual({ color: null, translucency: null });
  });

  it("takes the colours of its faces away with the rest of the override", () => {
    const faced = node(1, "brick", { faceDisplay: { "Face 1": { color: [1, 0, 0] } } });
    const dialog = propertiesDialogOf(faced);
    expect(dialog.faceOverride).toBe(true);
    expect(propertiesChanges(dialog, faced)).toEqual({});
    expect(propertiesChanges({ ...dialog, faceOverride: false }, faced)).toEqual({ faceDisplay: null });
    expect(propertiesChanges({ ...propertiesDialogOf(node(1, "brick")), faceOverride: false }, node(1, "brick"))).toEqual({});
    const looked = node(1, "brick", { visualMaterial: { name: "Copper", category: "Metals", color: [0.9, 0.6, 0.5], metalness: 1, roughness: 0.25, transmission: 0, ior: 1.5, clearcoat: 0, clearcoatRoughness: 0.1 } });
    expect(propertiesDialogOf(looked).faceOverride).toBe(true);
    expect(propertiesChanges({ ...propertiesDialogOf(looked), faceOverride: false }, looked)).toEqual({ visualMaterial: null });
  });

  it("sends Non-Sectioned when it changes, and only then", () => {
    const shaft = node(2, "shaft", { nonSectioned: true });
    const dialog = propertiesDialogOf(shaft);
    expect(dialog.nonSectioned).toBe(true);
    expect(propertiesChanges(dialog, shaft)).toEqual({});
    expect(propertiesChanges({ ...dialog, nonSectioned: false }, shaft)).toEqual({ nonSectioned: false });
    expect(propertiesChanges({ ...propertiesDialogOf(node(1, "brick")), nonSectioned: true }, node(1, "brick"))).toEqual({ nonSectioned: true });
  });

  it("converts colours both ways", () => {
    expect(colourHex([0, 1, 0.2])).toBe("#00ff33");
    expect(hexColour("#00FF33")).toEqual([0, 1, 0.2]);
    expect(hexColour("red")).toBeNull();
  });
});

describe("displayOverrideOf", () => {
  it("takes each override from the component nearest the top of the path", () => {
    const inner = node(5, "pin", { color: [0, 0, 1], translucency: 50, path: [2, 5] });
    const tree = [node(1, "base"), node(2, "sub", { color: [1, 0, 0], children: [inner] })];
    expect(displayOverrideOf(tree, [1])).toEqual({});
    expect(displayOverrideOf(tree, [2, 5])).toEqual({ colour: [255, 0, 0], translucency: 50 });
    expect(displayOverrideOf(tree, [9])).toEqual({});
    const plainParent = [node(2, "sub", { children: [node(5, "pin", { color: [0, 1, 0], path: [2, 5] })] })];
    expect(displayOverrideOf(plainParent, [2, 5])).toEqual({ colour: [0, 255, 0] });
    expect(displayOverrideOf(plainParent, [2])).toEqual({});
  });

  it("puts what the displayed assembly keeps by path first, the deepest winning, over its subassemblies", () => {
    const deep = node(7, "pin", { color: [0, 1, 0], width: 0.5, path: [2, 5, 7], occurrenceDisplay: { color: [1, 1, 1] } });
    const inner = node(5, "sub2", { translucency: 50, font: "dotted", path: [2, 5], occurrenceDisplay: { color: [0, 0, 1], translucency: 20 }, children: [deep] });
    const tree = [node(2, "sub", { color: [1, 0, 0], font: "dashed", children: [inner] })];
    expect(displayOverrideOf(tree, [2])).toEqual({ colour: [255, 0, 0], font: "dashed" });
    expect(displayOverrideOf(tree, [2, 5])).toEqual({ colour: [0, 0, 255], translucency: 20, font: "dashed" });
    expect(displayOverrideOf(tree, [2, 5, 7])).toEqual({ colour: [255, 255, 255], translucency: 20, font: "dashed", width: 0.5 });
  });

  it("takes the visual material of a component like its colour, and draws every face of the part in it", () => {
    const glass = { name: "Blue Glass", category: "Glass", color: [0.2, 0.4, 0.9] as [number, number, number], metalness: 0, roughness: 0.5, transmission: 0.8, ior: 1.5, clearcoat: 0, clearcoatRoughness: 0.1 };
    const steel = { ...glass, name: "Steel", transmission: 0 };
    const inner = node(5, "pin", { visualMaterial: steel, path: [2, 5], occurrenceDisplay: { visualMaterial: glass } });
    const tree = [node(2, "sub", { children: [inner] })];
    expect(displayOverrideOf(tree, [2, 5]).visualMaterial).toEqual(glass);
    expect(displayOverrideOf(tree, [2])).toEqual({});
    expect(componentLooks(new Uint32Array([1, 0, 6, 3, 6, 6, 2, 12, 6]), glass)).toEqual([{ firstFace: 1, faceCount: 3, visual: { material: glass, source: "body" } }]);
    expect(componentLooks(new Uint32Array([]), glass)).toEqual([]);
  });
});

describe("occurrenceFaceDisplay", () => {
  it("takes the faces of that occurrence only, what the displayed assembly keeps by path over the subassembly's", () => {
    const pin = node(5, "pin", { path: [2, 5], faceDisplay: { a: { color: [0, 1, 0] }, b: { translucency: 30 } }, occurrenceDisplay: { faceDisplay: { a: { color: [1, 0, 0] } } } });
    const tree = [node(1, "base", { faceDisplay: { f: { color: [0, 0, 1] } } }), node(2, "sub", { faceDisplay: { a: { color: [1, 1, 1] } }, children: [pin] })];
    expect(occurrenceFaceDisplay(tree, [1])).toEqual({ f: { color: [0, 0, 1] } });
    expect(occurrenceFaceDisplay(tree, [2, 5])).toEqual({ a: { color: [1, 0, 0] }, b: { translucency: 30 } });
    expect(occurrenceFaceDisplay(tree, [2])).toEqual({ a: { color: [1, 1, 1] } });
    expect(occurrenceFaceDisplay(tree, [2, 9])).toEqual({});
  });
});

describe("deformation", () => {
  const expression = (name: string, formula: string, owner = 0, parameter = ""): Expression => ({
    name,
    formula,
    unit: "length",
    value: Number(formula),
    error: "",
    usedBy: { expressions: [], features: [] },
    ...(owner ? (parameter ? { owner, parameter } : { owner, dimension: 1 }) : {}),
  });

  it("lists the expressions of the part, then those of its features, then those of its sketches, each in the order of the part", () => {
    const listed = deformExpressions([expression("width", "10"), expression("p_sketch", "4", 2), expression("p0", "5", 3, "end.value"), expression("len", "30")]);
    expect(listed.map((each) => [each.name, each.source])).toEqual([
      ["width", "part"],
      ["len", "part"],
      ["p0", "feature"],
      ["p_sketch", "sketch"],
    ]);
  });

  it("shows and stores the lengths of a part in inches in inches", () => {
    expect(deformShown("25.4", "length", "in")).toBe("1");
    expect(deformShown("(2)[in]", "length", "in")).toBe("2");
    expect(deformShown("", "length", "in")).toBe("");
    expect(deformShown("25.4", "length", "mm")).toBe("25.4");
    expect(deformShown("30", "angle", "in")).toBe("30");
    expect(deformStored("2", "length", "in")).toBe("(2)[in]");
    expect(deformStored("", "length", "in")).toBe("");
    expect(deformStored("3", "angle", "in")).toBe("3");
    expect(deformStored("3", "length", "mm")).toBe("3");
  });

  it("keeps the values sorted by name, an empty field giving the value back to the part", () => {
    let text = deformText(undefined);
    text = withDeformValue(text, "width", "span ");
    text = withDeformValue(text, "len", "40");
    expect(deformValues(text)).toEqual([{ name: "len", formula: "40" }, { name: "width", formula: "span " }]);
    expect(text).toBe(deformText([{ name: "width", formula: "span " }, { name: "len", formula: "40" }]));
    expect(deformValues(withDeformValue(text, "width", ""))).toEqual([{ name: "len", formula: "40" }]);
  });

  it("sends the values trimmed when they differ from those stored, and null when none is left", () => {
    const plain = node(1, "plate");
    const typed = { ...propertiesDialogOf(plain, "deform"), deform: deformText([{ name: "len", formula: " 40 " }, { name: "h", formula: "  " }]) };
    expect(propertiesChanges(typed, plain)).toEqual({ deform: [{ name: "len", formula: "40" }] });
    const deformed = node(1, "plate", { deform: [{ name: "len", formula: "40" }] });
    expect(propertiesChanges(propertiesDialogOf(deformed), deformed)).toEqual({});
    expect(propertiesChanges({ ...propertiesDialogOf(deformed), deform: "[]" }, deformed)).toEqual({ deform: null });
  });

  it("follows an undo of the values unless they were typed over", () => {
    const deformed = node(1, "plate", { deform: [{ name: "len", formula: "40" }] });
    const dialog = propertiesDialogOf(deformed, "deform");
    expect(reloadedDialog(dialog, node(1, "plate")).deform).toBe("[]");
    const typed = { ...dialog, deform: withDeformValue(dialog.deform, "len", "55") };
    expect(reloadedDialog(typed, node(1, "plate")).deform).toBe(typed.deform);
  });
});
