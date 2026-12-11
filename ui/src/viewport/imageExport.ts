// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readTraceQuality, type RenderQuality } from "../render/rayTraceScene";

export type ImageFormat = "png" | "jpeg";
/** `custom` is a width, the height following the window; `frame` is a width and a height, the view taking that shape. */
export type ImageSize = "window" | "x2" | "x4" | "custom" | "frame";
export type ImageBackground = "current" | "white" | "transparent";

export interface ImageOptions {
  format: ImageFormat;
  size: ImageSize;
  /** Pixels across, for a custom size: the height follows the shape of the graphics window. */
  width: number;
  /** Pixels down, for a `frame` size. */
  height?: number;
  background: ImageBackground;
  smooth: boolean;
  /** Datums and coordinate systems. */
  datums: boolean;
  /** Ray traced for this many samples at most, in Studio; rasterised when absent. */
  samples?: number;
  quality?: RenderQuality;
  noise?: number;
  ratio?: number;
}

export const DEFAULT_IMAGE: ImageOptions = { format: "png", size: "window", width: 1920, background: "current", smooth: true, datums: true };

export const IMAGE_LIMIT = 16384;
export const IMAGE_PIXELS = 100_000_000;

export const IMAGE_TYPES: Record<ImageFormat, { extension: string; mime: string }> = {
  png: { extension: "png", mime: "image/png" },
  jpeg: { extension: "jpg", mime: "image/jpeg" },
};

/** The size of the image in pixels, kept inside `limit` on a side and `IMAGE_PIXELS` in all, in the shape of the window or of the frame typed. */
export function imageSize(window: { width: number; height: number }, options: Pick<ImageOptions, "size" | "width" | "height">, limit = IMAGE_LIMIT): { width: number; height: number } {
  const framed = options.size === "frame" && options.height !== undefined && options.height > 0;
  const shape = framed ? options.height! / Math.max(options.width, 1) : window.height / Math.max(window.width, 1);
  const wanted = options.size === "window" ? window.width : options.size === "x2" ? 2 * window.width : options.size === "x4" ? 4 * window.width : options.width;
  let width = Math.max(1, Math.round(Number.isFinite(wanted) ? wanted : window.width));
  width = Math.min(width, limit, Math.floor(limit / Math.max(shape, 1)), Math.floor(Math.sqrt(IMAGE_PIXELS / Math.max(shape, 1e-6))));
  return { width: Math.max(width, 1), height: Math.max(Math.round(width * shape), 1) };
}

/** Rendering factor behind a smooth image: twice the size, when that fits what the graphics card allows. */
export function supersample(size: { width: number; height: number }, smooth: boolean, limit = IMAGE_LIMIT): 1 | 2 {
  return smooth && 2 * Math.max(size.width, size.height) <= limit && 4 * size.width * size.height <= IMAGE_PIXELS ? 2 : 1;
}

export function imageFileName(name: string, format: ImageFormat, fallback: string): string {
  const clean = name.trim().replace(/\.(png|jpe?g)$/i, "") || fallback;
  return `${clean}.${IMAGE_TYPES[format].extension}`;
}

/** The options as typed in the dialog, or what is wrong with them; JPEG has no transparency, so white stands in. */
export function readImageOptions(options: ImageOptions, widthText: string, heightText = "", samplesText: string | { samples: string; noise?: string; ratio?: string } = ""): ImageOptions | { error: string } {
  const traced = readTraceQuality(options, typeof samplesText === "string" ? { samples: samplesText } : samplesText);
  if ("error" in traced) return traced;
  options = traced;
  const typed = Number(widthText.trim());
  const fits = (value: number) => Number.isInteger(value) && value >= 16 && value <= IMAGE_LIMIT;
  const background = options.format === "jpeg" && options.background === "transparent" ? "white" : options.background;
  if (options.size === "frame") {
    const height = Number(heightText.trim());
    if (!fits(typed) || !fits(height)) return { error: `Width and height must be whole numbers of pixels from 16 to ${IMAGE_LIMIT}` };
    return { ...options, width: typed, height, background };
  }
  if (options.size === "custom" && !fits(typed)) return { error: `Width must be a whole number of pixels from 16 to ${IMAGE_LIMIT}` };
  return { ...options, width: options.size === "custom" ? typed : options.width, background };
}

export type ImageUnits = "pixels" | "mm" | "inches";
export const IMAGE_DPI = [72, 150, 400] as const;

/** Sheet sizes of ISO 216 and ANSI Y14.1, in millimetres, landscape. */
export const SHEET_SIZES: [string, number, number][] = [
  ["A4", 297, 210],
  ["A3", 420, 297],
  ["A2", 594, 420],
  ["A1", 841, 594],
  ["A0", 1189, 841],
  ["ANSI A", 279.4, 215.9],
  ["ANSI B", 431.8, 279.4],
  ["ANSI C", 558.8, 431.8],
  ["ANSI D", 863.6, 558.8],
];

/** A length typed in `units` as whole pixels at `dpi`; pixels as typed. Null when it does not read as a length above zero. */
export function lengthInPixels(text: string, units: ImageUnits, dpi: number): number | null {
  const value = Number(text.trim());
  if (text.trim() === "" || !Number.isFinite(value) || value <= 0) return null;
  if (units === "pixels") return value;
  return Math.round(((units === "mm" ? value / 25.4 : value) * dpi));
}
