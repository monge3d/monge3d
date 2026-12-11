// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { basepointKey, basepointOf, imageFrame, imageSize, lockedSize, opacityOf, pixelOn, processPixels, referenceScaling } from "./rasterImageModel";

describe("raster image sizes", () => {
  it("reads the pixel under a point of a drawn image, from its top left corner", () => {
    // 200 by 100 mm, turned a quarter turn on the XY plane: its width runs along Y.
    const { frame, size } = imageFrame([[0, 0, 0], [0, 200, 0], [-100, 200, 0], [-100, 0, 0]]);
    expect(size).toEqual([200, 100]);
    expect(frame.y.map((value) => value + 0)).toEqual([-1, 0, 0]);
    expect(frame.normal.map((value) => value + 0)).toEqual([0, 0, 1]);
    expect(pixelOn(size, [400, 200], [50, 25])).toEqual([100, 150]);
    expect(pixelOn(size, [400, 200], [0, 100])).toEqual([0, 0]);
    expect(pixelOn(size, [400, 200], [201, 50])).toBeNull();
  });


  it("keeps the aspect of the picture when one side is typed", () => {
    expect(lockedSize("width", 100, [200, 100])).toEqual([100, 50]);
    expect(lockedSize("height", 30, [200, 100])).toEqual([60, 30]);
  });

  it("takes one millimetre a pixel for Image Size", () => {
    expect(imageSize([640, 480])).toEqual([640, 480]);
  });

  it("names the nine basepoints by their fractions and back", () => {
    expect(basepointOf("topRight")).toEqual([1, 1]);
    expect(basepointOf("unknown")).toEqual([0.5, 0.5]);
    expect(basepointKey([0, 0.5])).toBe("middleLeft");
    expect(basepointKey([0.25, 0.5])).toBeNull();
  });

  it("scales by two reference points: the first one anchors, the distance gives the scale", () => {
    // Points 100 px apart on a 400 x 200 image land 25 mm apart: 0.25 mm a pixel.
    const scaled = referenceScaling([400, 200], [[100, 50], [200, 50]], [[10, 20], [35, 20]]);
    expect(scaled.size).toEqual([100, 50]);
    expect(scaled.basepoint).toEqual([0.25, 0.75]);
    expect(scaled.insertion).toEqual([10, 20]);
    expect(() => referenceScaling([400, 200], [[1, 1], [1, 1]], [[0, 0], [5, 0]])).toThrow(/apart/);
  });
});

describe("raster image pixels", () => {
  const pixels = () => new Uint8ClampedArray([255, 255, 255, 128, 10, 200, 30, 255]);

  it("drops or keeps the transparency of the image, or clears one colour", () => {
    const none = pixels();
    processPixels(none, { colorMode: "rgb", transparency: "none", pixelColor: [0, 0, 0], tolerance: 0 });
    expect(none[3]).toBe(255);
    const kept = pixels();
    processPixels(kept, { colorMode: "rgb", transparency: "fromImage", pixelColor: [0, 0, 0], tolerance: 0 });
    expect(kept[3]).toBe(128);
    const cleared = pixels();
    processPixels(cleared, { colorMode: "rgb", transparency: "pixelColor", pixelColor: [250, 250, 250], tolerance: 5 });
    expect([cleared[3], cleared[7]]).toEqual([0, 255]);
  });

  it("turns colours to grey or to black and white", () => {
    const grey = pixels();
    processPixels(grey, { colorMode: "greyscale", transparency: "fromImage", pixelColor: [0, 0, 0], tolerance: 0 });
    expect([grey[4], grey[5], grey[6]]).toEqual([124, 124, 124]);
    const mono = pixels();
    processPixels(mono, { colorMode: "monochrome", transparency: "fromImage", pixelColor: [0, 0, 0], tolerance: 0 });
    expect([mono[0], mono[4]]).toEqual([255, 0]);
  });

  it("draws Overall Translucency as opacity", () => {
    expect(opacityOf(0)).toBe(1);
    expect(opacityOf(50)).toBe(0.5);
    expect(opacityOf(150)).toBe(0);
  });
});
