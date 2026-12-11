// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { DEFAULT_IMAGE, IMAGE_LIMIT, imageFileName, imageSize, lengthInPixels, readImageOptions, SHEET_SIZES, supersample } from "./imageExport";

const window = { width: 1000, height: 600 };

describe("image export", () => {
  it("sizes the image from the window, twice, four times, or a width, always in the shape of the window", () => {
    expect(imageSize(window, { size: "window", width: 1 })).toEqual({ width: 1000, height: 600 });
    expect(imageSize(window, { size: "x2", width: 1 })).toEqual({ width: 2000, height: 1200 });
    expect(imageSize(window, { size: "x4", width: 1 })).toEqual({ width: 4000, height: 2400 });
    expect(imageSize(window, { size: "custom", width: 1500 })).toEqual({ width: 1500, height: 900 });
  });

  it("keeps the image inside what the graphics card draws", () => {
    expect(imageSize(window, { size: "custom", width: 20000 }, 8192)).toEqual({ width: 8192, height: 4915 });
    const tall = imageSize({ width: 500, height: 1000 }, { size: "custom", width: 9000 }, 4096);
    expect(tall.height).toBeLessThanOrEqual(4096);
    const huge = imageSize(window, { size: "custom", width: IMAGE_LIMIT });
    expect(huge.width * huge.height).toBeLessThanOrEqual(100_000_000);
    expect(imageSize({ width: 0, height: 0 }, { size: "window", width: 1 }).width).toBeGreaterThan(0);
  });

  it("renders twice as large behind a smooth image only when that fits", () => {
    expect(supersample({ width: 1000, height: 600 }, true)).toBe(2);
    expect(supersample({ width: 1000, height: 600 }, false)).toBe(1);
    expect(supersample({ width: 9000, height: 5000 }, true)).toBe(1);
    expect(supersample({ width: 4000, height: 2400 }, true, 4096)).toBe(1);
  });

  it("names the file after the part with the extension of its type", () => {
    expect(imageFileName("part1", "png", "x")).toBe("part1.png");
    expect(imageFileName("part1.PNG", "jpeg", "x")).toBe("part1.jpg");
    expect(imageFileName("  ", "png", "model1")).toBe("model1.png");
  });

  it("reads the options typed: a width is a whole number of pixels, JPEG has no transparency", () => {
    expect(readImageOptions({ ...DEFAULT_IMAGE, size: "custom" }, "2400")).toMatchObject({ width: 2400 });
    expect(readImageOptions({ ...DEFAULT_IMAGE, size: "custom" }, "12.5")).toHaveProperty("error");
    expect(readImageOptions({ ...DEFAULT_IMAGE, size: "custom" }, "99999")).toHaveProperty("error");
    expect(readImageOptions({ ...DEFAULT_IMAGE, size: "window" }, "junk")).toMatchObject({ size: "window" });
    expect(readImageOptions({ ...DEFAULT_IMAGE, format: "jpeg", background: "transparent" }, "")).toMatchObject({ background: "white" });
    expect(readImageOptions({ ...DEFAULT_IMAGE, background: "transparent" }, "")).toMatchObject({ background: "transparent" });
  });

  it("reads the samples of a ray traced image, a whole number from 1 to the limit, and none for a rasterised one", () => {
    expect(readImageOptions({ ...DEFAULT_IMAGE, samples: 64 }, "", "", "16")).toMatchObject({ samples: 16 });
    expect(readImageOptions({ ...DEFAULT_IMAGE, samples: 64 }, "", "", "0")).toHaveProperty("error");
    expect(readImageOptions({ ...DEFAULT_IMAGE, samples: 64 }, "", "", "2.5")).toHaveProperty("error");
    expect(readImageOptions({ ...DEFAULT_IMAGE, samples: 64 }, "", "", "99999")).toHaveProperty("error");
    expect(readImageOptions(DEFAULT_IMAGE, "", "", "junk")).not.toHaveProperty("samples");
  });

  it("takes a frame of its own shape, a width and a height, shrunk as a whole to the limits", () => {
    const window = { width: 1000, height: 600 };
    expect(imageSize(window, { size: "frame", width: 3000, height: 3000 })).toEqual({ width: 3000, height: 3000 });
    expect(imageSize(window, { size: "frame", width: 4000, height: 1000 }, 2000)).toEqual({ width: 2000, height: 500 });
    expect(readImageOptions({ ...DEFAULT_IMAGE, size: "frame" }, "3000", "2000")).toMatchObject({ width: 3000, height: 2000 });
    expect(readImageOptions({ ...DEFAULT_IMAGE, size: "frame" }, "3000", "")).toHaveProperty("error");
    expect(readImageOptions({ ...DEFAULT_IMAGE, size: "frame" }, "8", "2000")).toHaveProperty("error");
  });
});

describe("a high resolution image sized in a length", () => {
  it("turns millimetres and inches into pixels at the dots per inch chosen", () => {
    expect(lengthInPixels("297", "mm", 150)).toBe(1754);
    expect(lengthInPixels("11", "inches", 400)).toBe(4400);
    expect(lengthInPixels("1280", "pixels", 400)).toBe(1280);
    expect(lengthInPixels("-3", "mm", 72)).toBeNull();
    expect(lengthInPixels("", "inches", 72)).toBeNull();
  });

  it("offers ISO A4 and ANSI A at their sizes in millimetres, landscape", () => {
    expect(SHEET_SIZES.find(([name]) => name === "A4")?.slice(1)).toEqual([297, 210]);
    expect(SHEET_SIZES.find(([name]) => name === "ANSI A")?.slice(1)).toEqual([279.4, 215.9]);
    for (const [, width, height] of SHEET_SIZES) expect(width).toBeGreaterThan(height);
  });
});
