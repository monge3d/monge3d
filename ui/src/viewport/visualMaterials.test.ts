// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { VisualMaterialRecord } from "../engine/types";
import { bodyAppearance, bodyAspect, DEEMPHASIS, deemphasisedLooks, deemphasisedMeshLook, faceGroups, faceLooks, finishOf, meshLook, occurrenceTone, rasterSurface, SHADED_METALNESS, studioPhysics, type BodyLook } from "./visualMaterials";

const glass: VisualMaterialRecord = { name: "Clear Glass", category: "Glass", color: [1, 0.5, 0], metalness: 0, roughness: 0.02, transmission: 1, ior: 1.52, clearcoat: 0, clearcoatRoughness: 0.1 };

describe("visual materials in the view", () => {
  it("gives a standard material its colour, metalness, roughness and an opacity for transmission", () => {
    expect(finishOf(glass)).toEqual({ colour: [255, 128, 0], metalness: 0, roughness: 0.02, opacity: 0.25, transmission: 1, ior: 1.52, clearcoat: 0, clearcoatRoughness: 0.1 });
    expect(finishOf({ ...glass, transmission: 0 }).opacity).toBe(1);
  });

  it("draws real transmission and clearcoat in Studio only, and only for a material that has one", () => {
    expect(studioPhysics(finishOf(glass), "studio")).toEqual({ transmission: 1, ior: 1.52, clearcoat: 0, clearcoatRoughness: 0.1 });
    expect(studioPhysics(finishOf(glass), "shaded")).toBeNull();
    expect(studioPhysics(finishOf({ ...glass, transmission: 0 }), "studio")).toBeNull();
    expect(studioPhysics(finishOf({ ...glass, transmission: 0, clearcoat: 0.8 }), "studio")?.clearcoat).toBe(0.8);
    expect(studioPhysics(null, "studio")).toBeNull();
  });

  it("shows a body's own material in every shaded style, a physical material's default aspect only in Studio", () => {
    expect(bodyAspect({ material: glass, source: "body" }, "shaded")).toBe(glass);
    expect(bodyAspect({ material: glass, source: "material" }, "shaded")).toBeNull();
    expect(bodyAspect({ material: glass, source: "material" }, "studio")).toBe(glass);
    expect(bodyAspect(undefined, "studio")).toBeNull();
    expect(bodyAspect({ faces: [] }, "studio")).toBeNull();
  });

  it("resolves a body's look in one place: the visual material over the colour of Edit Object Display, over the default", () => {
    const defaults = { body: [200, 200, 200] as const, sheet: [150, 180, 210] as const };
    const red = [255, 0, 0] as const;
    const both = { visual: { material: glass, source: "material" as const }, colour: red };
    expect(bodyAppearance(both, "studio", defaults)).toEqual({ aspect: glass, finish: finishOf(glass), colour: [255, 128, 0] });
    expect(bodyAppearance(both, "shaded", defaults)).toEqual({ aspect: null, finish: null, colour: red });
    expect(bodyAppearance({ ...both, visual: { material: glass, source: "body" } }, "shaded", defaults).colour).toEqual([255, 128, 0]);
    expect(bodyAppearance(both, "studio", defaults, true)).toEqual({ aspect: null, finish: null, colour: red });
    expect(bodyAppearance({}, "studio", defaults).colour).toEqual(defaults.body);
    expect(bodyAppearance({ sheet: true }, "studio", defaults).colour).toEqual(defaults.sheet);
  });

  it("cuts the faces with their own material out of the body's index runs", () => {
    expect(faceGroups(0, 30, [])).toEqual([{ start: 0, count: 30, material: 0 }]);
    expect(faceGroups(0, 30, [{ first: 24, count: 6 }, { first: 6, count: 6 }])).toEqual([
      { start: 0, count: 6, material: 0 },
      { start: 6, count: 6, material: 2 },
      { start: 12, count: 12, material: 0 },
      { start: 24, count: 6, material: 1 },
    ]);
    expect(faceGroups(10, 20, [{ first: 0, count: 6 }])).toEqual([{ start: 10, count: 10, material: 0 }]);
  });

  it("gives each face of an occurrence its body's look, or its own, as the part shows them", () => {
    const steel: VisualMaterialRecord = { ...glass, name: "Brushed Steel", category: "Metals", transmission: 0, metalness: 1 };
    const bodies = [
      { firstFace: 1, faceCount: 3, visual: { material: steel, source: "material" as const, faces: [{ id: 2, name: "F2", material: glass }] } },
      { firstFace: 4, faceCount: 2 },
    ];
    expect([...faceLooks(bodies, "studio")].map(([id, look]) => [id, look.name])).toEqual([[1, "Brushed Steel"], [2, "Clear Glass"], [3, "Brushed Steel"]]);
    // A physical material's default look stays out of the plain styles; a face's own does not.
    expect([...faceLooks(bodies, "shadedEdges")].map(([id, look]) => [id, look.name])).toEqual([[2, "Clear Glass"]]);
  });

  it("cuts a part's mesh into runs by look, merging neighbours of one look", () => {
    const steel: VisualMaterialRecord = { ...glass, name: "Brushed Steel" };
    // Face 3 comes first in the index, faces 1 and 2 follow it.
    const ranges = [1, 6, 6, 2, 12, 6, 3, 0, 6, 4, 18, 6];
    const look = meshLook(ranges, new Map([[1, steel], [2, steel], [4, glass]]));
    expect(look?.materials.map((each) => each.name)).toEqual(["Brushed Steel", "Clear Glass"]);
    expect(look?.groups).toEqual([
      { start: 0, count: 6, material: 0 },
      { start: 6, count: 12, material: 1 },
      { start: 18, count: 6, material: 2 },
    ]);
    expect(meshLook(ranges, new Map([[9, steel]]))).toBeNull();
    expect(meshLook(ranges, new Map())).toBeNull();
    expect(meshLook(ranges, new Map([[1, glass]]))?.key).not.toBe(look?.key);
  });
});

describe("metals outside Studio", () => {
  const steel = finishOf({ name: "Polished Steel", category: "Metal", color: [0.56, 0.57, 0.58], metalness: 1, roughness: 0.1, transmission: 0, ior: 1.5, clearcoat: 0, clearcoatRoughness: 0.1 });
  const plastic = finishOf({ name: "Glossy Plastic", category: "Plastic", color: [0.8, 0.1, 0.1], metalness: 0, roughness: 0.2, transmission: 0, ior: 1.5, clearcoat: 0, clearcoatRoughness: 0.1 });

  it("keeps the metalness and roughness of a metal in Studio", () => {
    expect(rasterSurface(steel, "studio")).toMatchObject({ metalness: 1, roughness: 0.1 });
  });

  it("caps a metal's metalness and widens its highlight in the shaded styles, its colour kept", () => {
    for (const style of ["shaded", "shadedEdges"] as const) {
      const surface = rasterSurface(steel, style);
      expect(surface.metalness).toBe(SHADED_METALNESS);
      expect(surface.roughness).toBeGreaterThan(0.1);
    }
    expect(steel.colour).toEqual([143, 145, 148]);
  });

  it("leaves a dielectric as it is, and a face without a material to the style", () => {
    expect(rasterSurface(plastic, "shaded")).toMatchObject({ metalness: 0, roughness: 0.2 });
    expect(rasterSurface(null, "shaded").metalness).toBeLessThan(SHADED_METALNESS);
  });
});

describe("de-emphasis outside the work part", () => {
  const body: [number, number, number] = [180, 180, 180];
  const grey: [number, number, number] = [196, 199, 202];
  const red: VisualMaterialRecord = { name: "Imported FF0000", category: "", color: [1, 0, 0], metalness: 0, roughness: 0.5, transmission: 0, ior: 1.5, clearcoat: 0, clearcoatRoughness: 0.1 };
  const imported: BodyLook[] = [{ firstFace: 1, faceCount: 2, visual: { source: "body", material: red } }];
  const ranges = [1, 0, 6, 2, 6, 6, 3, 12, 6];

  it("dims an occurrence with looks as it dims one with an override colour or none, its looks kept", () => {
    const sources = [{ looks: imported }, { colour: [0, 0, 255] as [number, number, number] }, {}];
    for (const source of sources) {
      const shown = occurrenceTone(source, true, body, grey);
      const dimmed = occurrenceTone({ ...source, dimmed: true }, true, body, grey);
      expect(dimmed.withLooks).toBe(shown.withLooks);
      expect(dimmed.plain).not.toEqual(shown.plain);
    }
    expect(occurrenceTone({ looks: imported, dimmed: true }, true, body, grey).withLooks).toBe(true);
    expect(occurrenceTone({ colour: [0, 0, 255], dimmed: true }, true, body, grey).plain).toEqual([157, 159, 213]);
  });

  it("gives every colour back unchanged once the occurrence is in the work part again", () => {
    expect(occurrenceTone({ looks: imported, dimmed: false }, true, body, grey)).toEqual({ plain: body, withLooks: true });
    expect(occurrenceTone({ colour: [0, 0, 255] }, true, body, grey).plain).toEqual([0, 0, 255]);
    expect(occurrenceTone({ looks: imported }, false, body, grey).withLooks).toBe(false);
  });

  it("blends each look toward the grey and keeps its name and finish", () => {
    const faces = faceLooks(imported, "shadedEdges");
    const dull = deemphasisedLooks(faces, grey);
    const expected = [0, 1, 2].map((i) => red.color[i]! + (grey[i]! / 255 - red.color[i]!) * DEEMPHASIS);
    expect(dull.get(1)).toEqual({ ...red, color: expected });
    expect(dull.get(2)).toBe(dull.get(1));
    expect(faces.get(1)).toBe(red);
  });

  it("draws a dimmed occurrence with looks in a batch of its own, the faces without a look in the blended body colour", () => {
    const faces = faceLooks(imported, "shadedEdges");
    const shown = meshLook(ranges, faces)!;
    const base = occurrenceTone({ looks: imported, dimmed: true }, true, body, grey).plain;
    const dimmed = deemphasisedMeshLook(ranges, faces, grey, base)!;
    expect(dimmed.base).toEqual(base);
    expect(dimmed.groups).toEqual(shown.groups);
    expect(dimmed.materials.map((material) => material.name)).toEqual(["Imported FF0000"]);
    expect(dimmed.key).not.toBe(shown.key);
    expect(shown.base).toBeUndefined();
    expect(deemphasisedMeshLook(ranges, new Map(), grey, base)).toBeNull();
  });
});
