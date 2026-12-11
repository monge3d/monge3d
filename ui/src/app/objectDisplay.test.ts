// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { commonDisplay, displayChange, fontSegments, inheritedChange, segmentsLength, shownFrom, widthPixels } from "./objectDisplay";

describe("the fields of Edit Object Display for several objects", () => {
  it("show what the objects share and are blank where they differ", () => {
    const common = commonDisplay([
      { colour: [255, 0, 0], font: "dashed", layer: 3 },
      { colour: [255, 0, 0], font: "phantom", translucency: 40, layer: 3 },
    ]);
    expect(common.colour).toEqual([255, 0, 0]);
    expect(common.layer).toBe(3);
    expect(common.font).toBe("mixed");
    expect(common.translucency).toBe("mixed");
    expect(common.width).toBeUndefined();
  });

  it("show the defaults of objects that have none set", () => {
    expect(commonDisplay([{}, {}])).toEqual({ colour: undefined, translucency: undefined, font: undefined, width: undefined, layer: undefined });
    expect(commonDisplay([{ colour: [255, 0, 0] }, {}]).colour).toBe("mixed");
  });

  it("read the engine's settings, colours from 0 to 1, defaults dropped", () => {
    expect(shownFrom({ color: [1, 0, 0.5], font: "solid", width: 0.18, translucency: 0 }, 7)).toEqual({ colour: [255, 0, 128], layer: 7 });
    expect(shownFrom({ font: "dashed", width: 0.5 })).toEqual({ font: "dashed", width: 0.5 });
  });
});

describe("Inherit", () => {
  it("gives every setting of the object picked, and takes away those it does not have", () => {
    expect(inheritedChange({ colour: [255, 0, 0] })).toEqual({ color: [1, 0, 0], translucency: null, font: null, width: null });
    expect(inheritedChange({ font: "centerline", width: 0.35, translucency: 30 })).toEqual({ color: null, translucency: 30, font: "centerline", width: 0.35 });
  });

  it("changes only the field changed otherwise", () => {
    expect(displayChange({ width: 0.18 })).toEqual({ width: null });
    expect(displayChange({ font: "dotted" })).toEqual({ font: "dotted" });
  });
});

describe("line fonts and widths", () => {
  const line = new Float32Array([0, 0, 0, 30, 0, 0, 30, 0, 0, 60, 0, 0]);

  it("leave a solid line whole", () => {
    expect(fontSegments(line, "solid")).toBe(line);
    expect(fontSegments(line, undefined)).toBe(line);
  });

  it("cut dashes in model millimetres, the pattern running on across segments", () => {
    // A unit of 2 mm: dashes of 6 mm and gaps of 4 mm, six of each on 60 mm.
    const dashed = fontSegments(line, "dashed", 2);
    expect(segmentsLength(dashed)).toBeCloseTo(36, 4);
    expect(Array.from(dashed.subarray(0, 6))).toEqual([0, 0, 0, 6, 0, 0]);
    const dotted = fontSegments(line, "dotted", 2);
    expect(segmentsLength(dotted)).toBeLessThan(segmentsLength(dashed) / 2);
    expect(segmentsLength(fontSegments(line, "longDashed", 2))).toBeGreaterThan(segmentsLength(dashed));
  });

  it("draw Normal at the width of the object and grow with the millimetres", () => {
    expect(widthPixels(undefined, 1.6)).toBe(1.6);
    expect(widthPixels(0.18, 1.6)).toBeCloseTo(1.6);
    expect(widthPixels(0.13, 1.6)).toBeLessThan(1.6);
    expect(widthPixels(2, 1.6)).toBeGreaterThan(widthPixels(0.5, 1.6));
  });
});
