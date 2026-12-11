// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { MaterialRecord, VisualMaterialRecord } from "../engine/types";
import { type AppearanceEngine, appearanceMethods, colorOf, colorText } from "./appearance";

const STEEL: MaterialRecord = { name: "Steel S235JR", category: "Steel", density: 7850, youngsModulus: 210e9, poissonRatio: 0.3, thermalExpansion: 1.2e-5, color: [0.6, 0.6, 0.6] };
const BRUSHED: VisualMaterialRecord = { name: "Brushed Steel", category: "Metals", color: [0.56, 0.57, 0.58], metalness: 1, roughness: 0.42, transmission: 0, ior: 1.5, clearcoat: 0, clearcoatRoughness: 0 };

function fake(own: MaterialRecord[] = []) {
  const calls: unknown[][] = [];
  const log = (name: string) => async (...args: unknown[]) => void calls.push([name, ...args.slice(1)]);
  const engine = {
    entityNames: async () => ({ bodies: [{ name: "body1", feature: 1 }], faces: ["box:1:zmax", "box:1:zmin"], edges: ["box:1:e1"], vertices: [] }),
    documentState: async () => ({
      features: [{ id: 1 }, { id: 2 }],
      bodies: [{ name: "body1", material: { name: "Steel S235JR", source: "part", density: 7850, densitySource: "material" } }, { name: "body2" }],
      materials: { local: own, part: null },
      visualMaterials: [],
    }),
    assemblyState: async () => ({ components: [{ id: 3, name: "vis-1", partName: "vis", path: [3], children: [{ id: 1, name: "tige", partName: "tige", path: [3, 1], children: [] }] }] }),
    materialLibrary: async () => [STEEL],
    visualMaterialLibrary: async () => [BRUSHED],
    setObjectDisplay: log("setObjectDisplay"),
    setOccurrencesDisplay: log("setOccurrencesDisplay"),
    assignVisualMaterial: log("assignVisualMaterial"),
    saveMaterial: log("saveMaterial"),
    removeMaterial: log("removeMaterial"),
    setBodyAttributes: log("setBodyAttributes"),
  } as unknown as AppearanceEngine;
  return { api: appearanceMethods(engine, () => 7), calls };
}

describe("the colours of a journal", () => {
  it("are a name of the palette, in any case, or #rrggbb, read back by name when the palette has it", () => {
    expect(colorOf("red")).toEqual([214 / 255, 84 / 255, 84 / 255]);
    expect(colorOf("Light Grey")).toEqual([200 / 255, 200 / 255, 200 / 255]);
    expect(colorOf("#3366CC")).toEqual([0x33 / 255, 0x66 / 255, 0xcc / 255]);
    expect(colorOf("Default")).toBeNull();
    expect(colorOf(null)).toBeNull();
    expect(colorText(colorOf("Red")!)).toBe("Red");
    expect(colorText([0.2, 0.4, 0.8])).toBe("#3366cc");
  });

  it("refuse anything else, saying what to give", () => {
    for (const wrong of [[1, 0, 0], "crimson", "#f00", 3]) expect(() => colorOf(wrong)).toThrow(/^a color is a name of the palette \(Default, Red, .*\), "#rrggbb", or null for the default; not /);
  });
});

describe("setDisplay", () => {
  it("sends bodies, faces, edges by name and features to Edit Object Display, components to their display override, in one call each", async () => {
    const { api, calls } = fake();
    await api.setDisplay(["body1", "box:1:zmax", { edge: "box:1:e1" }, { feature: 2 }, { component: 3 }, { component: [3, 1], faces: ["f"] }], { color: "Red", translucency: 0 });
    const red = colorOf("Red");
    expect(calls).toEqual([
      ["setObjectDisplay", [{ body: "body1" }, { face: "box:1:zmax" }, { edge: "box:1:e1" }, { feature: 2 }], { color: red, translucency: null }],
      ["setOccurrencesDisplay", [{ path: [3], color: red, translucency: null }, { path: [3, 1], faces: ["f"], color: red, translucency: null }]],
    ]);
  });

  it("takes a feature that made bodies for its bodies", async () => {
    const { api, calls } = fake();
    await api.setDisplay({ feature: 1 }, { translucency: 50 });
    expect(calls).toEqual([["setObjectDisplay", [{ body: "body1" }], { translucency: 50 }]]);
  });

  it("refuses what the part does not hold, listing what it does", async () => {
    const { api } = fake();
    await expect(api.setDisplay("bodyX", { color: "Red" })).rejects.toThrow("no body, face or edge bodyX; bodies: body1");
    await expect(api.setDisplay({ component: 9 }, { color: "Red" })).rejects.toThrow('the current part has no component 9; components: 3 "vis-1"');
    await expect(api.setDisplay({ feature: 9 }, { color: "Red" })).rejects.toThrow("the part has no feature 9");
    await expect(api.setDisplay("body1", { colour: "Red" } as never)).rejects.toThrow("a display has no colour; it takes color, translucency, font and width");
    await expect(api.setDisplay("body1", { translucency: 150 })).rejects.toThrow("a translucency is a number from 0 (opaque) to 100");
    await expect(api.setDisplay("box:1:zmax", { width: 0.5 })).rejects.toThrow("a face takes color and translucency only");
    await expect(api.setDisplay("body1", { width: 0.4 })).rejects.toThrow("a line width is 0.13, 0.18");
  });
});

describe("the visual materials", () => {
  it("are given by name to bodies and faces with their record when the part lacks it, to components whole", async () => {
    const { api, calls } = fake();
    await api.setVisualMaterial(["body1", { component: 3 }], "brushed steel");
    expect(calls).toEqual([
      ["assignVisualMaterial", { bodies: ["body1"] }, "Brushed Steel", BRUSHED],
      ["setOccurrencesDisplay", [{ path: [3], visualMaterial: BRUSHED }]],
    ]);
    await expect(api.setVisualMaterial("body1", "Gold")).rejects.toThrow("no visual material Gold; nearest: Brushed Steel; part.visualMaterials() lists them");
  });
});

describe("the physical materials", () => {
  it("save a copy of a library material with the fields given, and refuse to edit or delete the library's", async () => {
    const { api, calls } = fake();
    await api.saveMaterial({ name: "Light steel", from: "Steel S235JR", density: 7000 });
    expect(calls).toEqual([["saveMaterial", { ...STEEL, name: "Light steel", density: 7000 }, undefined]]);
    await expect(api.saveMaterial({ name: "Steel S235JR", density: 1 })).rejects.toThrow("Steel S235JR is a material of the library: give another name");
    await expect(api.saveMaterial({ name: "X", density: 1000 })).rejects.toThrow("a new material gives youngsModulus, poissonRatio, thermalExpansion, or takes them from a material");
    await expect(api.saveMaterial({ name: "X" }, "Steel S235JR")).rejects.toThrow("Steel S235JR is of the library and stays as it is");
    await expect(api.removeMaterial("Steel S235JR")).rejects.toThrow("Steel S235JR is of the library");
  });

  it("replace and delete a material of the part's own", async () => {
    const own = { ...STEEL, name: "Mine" };
    const { api, calls } = fake([own]);
    await api.saveMaterial({ name: "Mine 2", poissonRatio: 0.28 }, "mine");
    await api.removeMaterial("MINE");
    expect(calls).toEqual([
      ["saveMaterial", { ...own, name: "Mine 2", poissonRatio: 0.28 }, "Mine"],
      ["removeMaterial", "Mine"],
    ]);
  });

  it("set the density of a body without a material, in kg/m3, and refuse one that weighs by its material", async () => {
    const { api, calls } = fake();
    await api.setDensity("body2", 2700);
    expect(calls).toEqual([["setBodyAttributes", "body2", { density: 2700e-9 }]]);
    await expect(api.setDensity("body1", 2700)).rejects.toThrow("body1 weighs by its material Steel S235JR (7850 kg/m3)");
    await expect(api.setDensity("body2", -1)).rejects.toThrow("a density is a number above 0 in kg/m3");
  });
});
