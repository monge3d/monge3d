// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The sizes, anchors and pixel settings of a raster image, apart from the dialog and the graphics window.

export type Vec2 = [number, number];

/** The basepoints offered, as fractions of the width and the height from the lower left corner. */
export const BASEPOINTS: [string, string, Vec2][] = [
  ["bottomLeft", "Bottom Left", [0, 0]],
  ["bottomCenter", "Bottom Center", [0.5, 0]],
  ["bottomRight", "Bottom Right", [1, 0]],
  ["middleLeft", "Middle Left", [0, 0.5]],
  ["center", "Center", [0.5, 0.5]],
  ["middleRight", "Middle Right", [1, 0.5]],
  ["topLeft", "Top Left", [0, 1]],
  ["topCenter", "Top Center", [0.5, 1]],
  ["topRight", "Top Right", [1, 1]],
];

export const basepointOf = (key: string): Vec2 => BASEPOINTS.find(([name]) => name === key)?.[2] ?? [0.5, 0.5];

/** The named basepoint at a fraction, or null for one of the user's. */
export function basepointKey(at: Vec2): string | null {
  return BASEPOINTS.find(([, , fraction]) => Math.abs(fraction[0] - at[0]) < 1e-9 && Math.abs(fraction[1] - at[1]) < 1e-9)?.[0] ?? null;
}

/** Image Size: one pixel is one millimetre, as no format the browser decodes says reliably how large a pixel is. */
export const imageSize = (pixels: Vec2): Vec2 => [pixels[0], pixels[1]];

/** With Lock Aspect Ratio, the other side once one is typed. */
export function lockedSize(changed: "width" | "height", value: number, pixels: Vec2): Vec2 {
  const ratio = pixels[1] / pixels[0];
  return changed === "width" ? [value, value * ratio] : [value / ratio, value];
}

/**
 * Reference Scaling with the aspect locked: the first point of the image goes onto the first point of
 * the model, which becomes basepoint and insertion point, and the image is scaled so that its second
 * point falls at the distance of the second point of the model; its reference direction is kept.
 * Image points are in pixels from the top left corner, as image editors give them; model points in
 * millimetres of the plane.
 */
export function referenceScaling(pixels: Vec2, image: [Vec2, Vec2], model: [Vec2, Vec2]): { size: Vec2; basepoint: Vec2; insertion: Vec2 } {
  const onImage = Math.hypot(image[1][0] - image[0][0], image[1][1] - image[0][1]);
  const onModel = Math.hypot(model[1][0] - model[0][0], model[1][1] - model[0][1]);
  if (!(onImage > 0) || !(onModel > 0)) throw new Error("The two reference points must be apart, on the image and on the model");
  const scale = onModel / onImage;
  return {
    size: [pixels[0] * scale, pixels[1] * scale],
    basepoint: [image[0][0] / pixels[0], 1 - image[0][1] / pixels[1]],
    insertion: model[0],
  };
}

type Vec3 = [number, number, number];

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => a.map((value) => value / norm(a)) as Vec3;
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The frame of a drawn image, at its lower left corner, x along its width and y along its height, and its size. */
export function imageFrame(corners: readonly [Vec3, Vec3, Vec3, Vec3]): { frame: { origin: Vec3; x: Vec3; y: Vec3; normal: Vec3 }; size: Vec2 } {
  const across = minus(corners[1], corners[0]);
  const up = minus(corners[3], corners[0]);
  const x = unit(across);
  const normal = unit(cross(across, up));
  return { frame: { origin: corners[0], x, y: cross(normal, x), normal }, size: [norm(across), norm(up)] };
}

/** The pixel from the top left corner under a point of the image's frame, or null off the picture. */
export function pixelOn(size: Vec2, pixels: Vec2, at: Vec2): Vec2 | null {
  const u = at[0] / size[0];
  const v = at[1] / size[1];
  if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return null;
  const round = (value: number) => Math.round(value * 100) / 100;
  return [round(u * pixels[0]), round((1 - v) * pixels[1])];
}

export type ColorMode = "rgb" | "greyscale" | "monochrome";
export type Transparency = "none" | "fromImage" | "pixelColor";

export interface PixelSettings {
  colorMode: ColorMode;
  transparency: Transparency;
  /** The colour made transparent by Pixel Color, and how far from it a pixel may be (0 to 255 on each channel). */
  pixelColor: [number, number, number];
  tolerance: number;
}

export const DEFAULT_PIXELS: PixelSettings = { colorMode: "rgb", transparency: "fromImage", pixelColor: [255, 255, 255], tolerance: 0 };

/** Brightness at or under this share of white is black in Monochrome. */
const MONOCHROME_THRESHOLD = 0.8;

/** Applies the colour mode and the transparency to RGBA pixels, in place. */
export function processPixels(data: Uint8ClampedArray, settings: PixelSettings): void {
  for (let k = 0; k < data.length; k += 4) {
    const [r, g, b] = [data[k]!, data[k + 1]!, data[k + 2]!];
    if (settings.transparency === "none") data[k + 3] = 255;
    else if (settings.transparency === "pixelColor") {
      const [tr, tg, tb] = settings.pixelColor;
      if (Math.abs(r - tr) <= settings.tolerance && Math.abs(g - tg) <= settings.tolerance && Math.abs(b - tb) <= settings.tolerance) data[k + 3] = 0;
    }
    if (settings.colorMode === "rgb") continue;
    const grey = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    const value = settings.colorMode === "monochrome" ? (grey <= MONOCHROME_THRESHOLD * 255 ? 0 : 255) : grey;
    data[k] = value;
    data[k + 1] = value;
    data[k + 2] = value;
  }
}

/** Overall Translucency, 0 to 100, as the opacity the quad is drawn with. */
export const opacityOf = (translucency: number): number => Math.min(1, Math.max(0, 1 - translucency / 100));
