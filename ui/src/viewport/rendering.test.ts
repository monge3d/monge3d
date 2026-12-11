// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { HDRIS } from "./hdri";
import { backgroundCss, DEFAULT_FLOOR, DEFAULT_STUDIO_SCENE, DEFAULT_VIEW_SETTINGS, eyeDistance, floorNormal, floorReflection, floorOnPlane, groundPlacement, hexToRgb, parseViewSettings, patchFloor, projectView, RENDER_STYLES, readFloor, readStudioScene, rgbToHex, SCENES, scenePreset, styleTraits, unitsPerPixelAtDepth, type FloorSettings } from "./rendering";

describe("rendering styles", () => {
  it("offers six portable styles in order", () => {
    expect(RENDER_STYLES.map(({ label }) => label)).toEqual(["Shaded with Edges", "Shaded", "Wireframe with Dim Edges", "Wireframe with Hidden Edges", "Static Wireframe", "Studio"]);
  });

  it("tells how faces and edges are drawn in each style", () => {
    expect(styleTraits("shadedEdges")).toEqual({ shaded: true, occluding: true, edges: true, dimHidden: false });
    expect(styleTraits("shaded").edges).toBe(false);
    expect(styleTraits("studio")).toEqual(styleTraits("shaded"));
    expect(styleTraits("wireframe")).toEqual({ shaded: false, occluding: true, edges: true, dimHidden: true });
    expect(styleTraits("hiddenWireframe")).toEqual({ shaded: false, occluding: true, edges: true, dimHidden: false });
    // Static Wireframe has no hidden-line processing: nothing hides an edge.
    expect(styleTraits("staticWireframe")).toEqual({ shaded: false, occluding: false, edges: true, dimHidden: false });
  });
});

describe("scene pictures", () => {
  it("show a generated scene by a picture of its look, as a photographed one by its own", () => {
    for (const preset of SCENES) expect(Boolean(preset.thumbnail) !== Boolean(preset.swatch)).toBe(true);
  });
});

describe("background", () => {
  const theme = { top: [181, 183, 185] as const, bottom: [230, 232, 234] as const };

  it("follows the theme until a colour is chosen", () => {
    expect(backgroundCss(DEFAULT_VIEW_SETTINGS.background, theme)).toBe("linear-gradient(to bottom, rgb(181, 183, 185), rgb(230, 232, 234))");
    expect(backgroundCss({ kind: "graduated", top: [0, 0, 80], bottom: null, plain: null }, theme)).toBe("linear-gradient(to bottom, rgb(0, 0, 80), rgb(230, 232, 234))");
    expect(backgroundCss({ kind: "plain", top: null, bottom: null, plain: [255, 255, 255] }, theme)).toBe("rgb(255, 255, 255)");
    expect(backgroundCss({ kind: "plain", top: null, bottom: null, plain: null }, theme)).toBe("rgb(230, 232, 234)");
  });

  it("converts colours to and from the colour picker's form", () => {
    expect(rgbToHex([181, 183, 185])).toBe("#b5b7b9");
    expect(hexToRgb("#B5B7B9")).toEqual([181, 183, 185]);
    expect(hexToRgb("blue")).toBeNull();
  });
});

describe("stored view settings", () => {
  it("falls back to the defaults on nothing or garbage", () => {
    expect(parseViewSettings(null)).toEqual(DEFAULT_VIEW_SETTINGS);
    expect(parseViewSettings("{not json")).toEqual(DEFAULT_VIEW_SETTINGS);
    expect(parseViewSettings("42")).toEqual(DEFAULT_VIEW_SETTINGS);
  });

  it("keeps each valid field and drops each invalid one on its own", () => {
    const read = parseViewSettings(JSON.stringify({ style: "studio", perspective: "yes", background: { kind: "plain", top: [300, 0, 0], bottom: [1, 2, 3], plain: [10, 20, 30.4] } }));
    expect(read).toEqual({ style: "studio", perspective: false, background: { kind: "plain", top: null, bottom: [1, 2, 3], plain: [10, 20, 30] }, studio: DEFAULT_STUDIO_SCENE });
    expect(parseViewSettings(JSON.stringify({ style: "faceAnalysis", perspective: true })).style).toBe("shadedEdges");
  });
});

describe("studio scene", () => {
  it("keeps each valid field of the stored scene", () => {
    expect(readStudioScene({ environment: 1.5, groundShadow: false, background: "environment", map: "sky", rotation: 45 })).toEqual({ environment: 1.5, groundShadow: false, background: "environment", map: "sky", rotation: 45 });
    expect(readStudioScene({ map: "venice_sunset", rotation: 360 })).toEqual({ ...DEFAULT_STUDIO_SCENE, map: "venice_sunset" });
    expect(readStudioScene({ map: "beach" }).map).toBe("room");
    expect(readStudioScene({ environment: 7, groundShadow: "no", background: "dome" })).toEqual(DEFAULT_STUDIO_SCENE);
    expect(readStudioScene(null)).toEqual(DEFAULT_STUDIO_SCENE);
    expect(parseViewSettings(JSON.stringify({ studio: { environment: 0.5 } })).studio).toEqual({ ...DEFAULT_STUDIO_SCENE, environment: 0.5 });
  });

  it("lays the ground just under the lowest point, centred under the box", () => {
    const placed = groundPlacement({ x: 0, y: 0, z: 10 }, { x: 40, y: 20, z: 30 });
    expect(placed.centre[0]).toBe(20);
    expect(placed.centre[1]).toBe(10);
    expect(placed.centre[2]).toBeLessThan(10);
    expect(placed.centre[2]).toBeGreaterThan(9.9);
    expect(placed.side).toBeCloseTo(40 + 0.6 * 40);
    // The shadow looks up past the top of the box, so that every caster is seen.
    expect(placed.depth).toBeGreaterThan(20);
    expect(placed.normal).toEqual([0, 0, 1]);
  });

  it("lays the floor under the lowest point along the axis of each ground plane, or at a fixed offset", () => {
    const [min, max] = [{ x: -5, y: 2, z: 10 }, { x: 35, y: 22, z: 30 }];
    const cases = [
      { plane: "xy", axis: 2, low: 10, across: 40 },
      { plane: "xz", axis: 1, low: 2, across: 40 },
      { plane: "yz", axis: 0, low: -5, across: 20 },
    ] as const;
    for (const { plane, axis, low, across } of cases) {
      const placed = groundPlacement(min, max, { plane, normal: null, offset: null });
      expect(placed.normal[axis]).toBe(1);
      expect(placed.normal.reduce((sum, k) => sum + k, 0)).toBe(1);
      expect(placed.centre[axis]).toBeLessThan(low);
      expect(placed.centre[axis]).toBeGreaterThan(low - 0.1);
      const mid = [15, 12, 20];
      for (const k of [0, 1, 2]) if (k !== axis) expect(placed.centre[k]).toBe(mid[k]);
      expect(placed.side).toBeCloseTo(across + 0.6 * 40);
      expect(groundPlacement(min, max, { plane, normal: null, offset: -50 }).centre[axis]).toBe(-50);
    }
  });

  it("lays the floor under the box along a picked normal, the box's centre over it", () => {
    const [min, max] = [{ x: 0, y: 0, z: 0 }, { x: 10, y: 10, z: 10 }];
    const tilted = Math.SQRT1_2;
    const placed = groundPlacement(min, max, { plane: "vector", normal: [tilted, 0, tilted], offset: null });
    expect(placed.normal[0]).toBeCloseTo(tilted);
    expect(placed.normal[2]).toBeCloseTo(tilted);
    // The lowest corner along (1, 0, 1)/sqrt 2 is the origin: the floor passes just under it.
    const level = placed.centre.reduce((sum, k, i) => sum + k * placed.normal[i]!, 0);
    expect(level).toBeLessThan(0);
    expect(level).toBeGreaterThan(-0.1);
    // The centre of the box lies straight above the floor's centre.
    const back = placed.centre.map((k, i) => k + (Math.hypot(5, 5) - level) * placed.normal[i]!);
    expect(back[0]).toBeCloseTo(5);
    expect(back[1]).toBeCloseTo(5);
    expect(back[2]).toBeCloseTo(5);
    expect(placed.depth).toBeGreaterThan(Math.hypot(10, 10));
  });
});

describe("floor of the part", () => {
  it("reads the floor saved with the part, each field on its own, and the default for a part without one", () => {
    expect(readFloor(null)).toEqual(DEFAULT_FLOOR);
    expect(readFloor(undefined)).toEqual(DEFAULT_FLOOR);
    const mirror = { on: false, plane: "face", normal: [0, -1, 0], offset: 2.5, material: "mirror", roughness: 0.1, color: [10, 20, 30] };
    expect(readFloor(mirror)).toEqual({ ...mirror, ref: null });
    const ref = { type: "face", name: "Block(1):Face(3)" };
    expect(readFloor({ ...mirror, ref }).ref).toEqual(ref);
    expect(readFloor({ ...mirror, plane: "vector", ref }).ref).toBeNull();
    expect(readFloor({ ...mirror, ref: "Face(3)" }).ref).toBeNull();
    expect(readFloor({ plane: "vector", normal: [0, 0, 0] }).plane).toBe("xy");
    expect(readFloor({ plane: "xz", normal: [1, 0, 0] })).toEqual({ ...DEFAULT_FLOOR, plane: "xz" });
    expect(readFloor({ on: "yes", material: "marble", roughness: 2, color: [300, 0, 0], offset: "low" })).toEqual(DEFAULT_FLOOR);
  });

  it("takes the up of each ground plane, and a picked normal made unit", () => {
    expect(floorNormal(DEFAULT_FLOOR)).toEqual([0, 0, 1]);
    expect(floorNormal({ plane: "xz", normal: null })).toEqual([0, 1, 0]);
    expect(floorNormal({ plane: "yz", normal: null })).toEqual([1, 0, 0]);
    expect(floorNormal({ plane: "vector", normal: [0, 0, -4] })).toEqual([0, 0, -1]);
  });

  it("stands the part on a picked face, and lies in a datum plane along its normal", () => {
    // The bottom face of a block from z = 5: its normal points down, out of the material.
    expect(floorOnPlane({ origin: [3, 4, 5], normal: [0, 0, -1] }, true)).toEqual({ plane: "face", normal: [0, 0, 1], offset: 5 });
    expect(floorOnPlane({ origin: [0, 7, 0], normal: [0, 2, 0] }, false)).toEqual({ plane: "face", normal: [0, 1, 0], offset: 7 });
    const placed = groundPlacement({ x: 0, y: 0, z: 5 }, { x: 10, y: 10, z: 15 }, floorOnPlane({ origin: [0, 0, 5], normal: [0, 0, -1] }, true));
    expect(placed.centre).toEqual([5, 5, 5]);
  });

  it("keeps the face only while plane, offset and normal come from it, and builds a second change on the first", () => {
    const face = { ...DEFAULT_FLOOR, plane: "face" as const, normal: [0, -1, 0] as [number, number, number], offset: -60, material: "mirror" as const, ref: { type: "face", name: "box:1:ymax" } as unknown as FloorSettings["ref"] };
    expect(patchFloor(face, { material: "matte" })?.ref).toEqual(face.ref);
    expect(patchFloor(face, { offset: 5 })?.ref).toBeNull();
    expect(patchFloor(DEFAULT_FLOOR, { plane: "vector" })).toBeNull();
    const flat = patchFloor(face, { plane: "xy" })!;
    expect(flat).toMatchObject({ plane: "xy", normal: null, ref: null, material: "mirror" });
    const caught = patchFloor(flat, { material: "shadowCatcher" })!;
    expect(floorNormal(caught)).toEqual([0, 0, 1]);
    expect(caught.material).toBe("shadowCatcher");
  });
});

describe("floor reflection in Studio", () => {
  it("reflects the part on a mirror or glossy floor only", () => {
    expect(floorReflection(DEFAULT_FLOOR)).toBeNull();
    expect(floorReflection({ ...DEFAULT_FLOOR, material: "matte" })).toBeNull();
    expect(floorReflection({ ...DEFAULT_FLOOR, material: "mirror", on: false })).toBeNull();
    expect(floorReflection({ ...DEFAULT_FLOOR, material: "mirror", roughness: 0 })).toEqual({ strength: 1, tinted: true, blur: 0 });
  });

  it("gives a glossy floor a weaker, untinted reflection, blurred as it roughens", () => {
    const smooth = floorReflection({ ...DEFAULT_FLOOR, material: "glossy", roughness: 0 })!;
    const rough = floorReflection({ ...DEFAULT_FLOOR, material: "glossy", roughness: 0.8 })!;
    expect(smooth.tinted).toBe(false);
    expect(smooth.strength).toBeLessThan(1);
    expect(rough.strength).toBeLessThan(smooth.strength);
    expect(rough.blur).toBeGreaterThan(smooth.blur);
  });
});

describe("projection", () => {
  it("shows in perspective the same extent as in parallel on the plane through the view centre", () => {
    const half = 50;
    const distance = eyeDistance(half, 30);
    expect(distance).toBeCloseTo(50 / Math.tan(Math.PI / 12));
    const unitsPerPixel = (2 * half) / 400;
    expect(projectView({ x: 50, y: 0, z: 0 }, unitsPerPixel, 600, 400, distance)).toEqual(projectView({ x: 50, y: 0, z: 0 }, unitsPerPixel, 600, 400, null));
  });

  it("draws nearer points larger in perspective and keeps the centre fixed", () => {
    const distance = 100;
    const [near] = projectView({ x: 10, y: 0, z: 50 }, 1, 200, 200, distance);
    const [far] = projectView({ x: 10, y: 0, z: -50 }, 1, 200, 200, distance);
    expect(near).toBeCloseTo(100 + 20);
    expect(far).toBeCloseTo(100 + 10 * (100 / 150));
    expect(projectView({ x: 0, y: 0, z: 30 }, 1, 200, 200, distance)).toEqual([100, 100]);
    expect(projectView({ x: 0, y: 10, z: 0 }, 0.5, 200, 200, null)).toEqual([100, 80]);
  });
});

describe("scene palette", () => {
  it("offers named scenes by category, the default one first, and tells which one the scene is", () => {
    expect(SCENES.slice(0, 10).map(({ category, name }) => `${category}/${name}`)).toEqual(["Studio/Grey Studio", "Studio/Softbox", "Studio/Dark Softbox", "Studio/Cyclorama", "Studio/Shadow Catcher", "Indoor/Room", "Indoor/Warehouse", "Outdoor/Daylight", "Outdoor/Overcast", "Outdoor/Sunset"]);
    expect(SCENES.slice(10).map(({ scene }) => scene.map)).toEqual(HDRIS.map(({ id }) => id));
    expect(SCENES.slice(10).every(({ thumbnail }) => thumbnail?.startsWith("/hdri/"))).toBe(true);
    expect(new Set(SCENES.map(({ scene }) => JSON.stringify(scene))).size).toBe(SCENES.length);
    expect(new Set(SCENES.map(({ name }) => name)).size).toBe(SCENES.length);
    expect(scenePreset(DEFAULT_STUDIO_SCENE)?.name).toBe("Grey Studio");
    for (const preset of SCENES) expect(readStudioScene(preset.scene)).toEqual({ ...preset.scene, rotation: 0 });
    expect(scenePreset({ ...DEFAULT_STUDIO_SCENE, rotation: 90 })?.name).toBe("Grey Studio");
    expect(scenePreset({ ...DEFAULT_STUDIO_SCENE, groundShadow: false })).toBeNull();
  });
});

describe("size on screen of what is drawn at a constant pixel size", () => {
  const unitsPerPixel = 0.5;
  const eye = eyeDistance(100);

  it("covers the same pixels at two distances in perspective", () => {
    const length = (depth: number) => 80 * unitsPerPixelAtDepth(unitsPerPixel, eye, depth);
    for (const depth of [eye * 0.5, eye * 3]) {
      const onScreen = length(depth) / ((unitsPerPixel * depth) / eye);
      expect(onScreen).toBeCloseTo(80, 9);
    }
    expect(length(eye * 3)).toBeCloseTo(3 * length(eye), 9);
  });

  it("is that of the centre plane at the eye distance, and unchanged in parallel projection", () => {
    expect(unitsPerPixelAtDepth(unitsPerPixel, eye, eye)).toBeCloseTo(unitsPerPixel, 12);
    expect(unitsPerPixelAtDepth(unitsPerPixel, null, 5)).toBe(unitsPerPixel);
    expect(unitsPerPixelAtDepth(unitsPerPixel, null, 5000)).toBe(unitsPerPixel);
  });

  it("stays positive for a point at or behind the eye", () => {
    expect(unitsPerPixelAtDepth(unitsPerPixel, eye, -10)).toBeGreaterThan(0);
  });
});
