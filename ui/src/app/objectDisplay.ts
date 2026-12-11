// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LineFont, ObjectDisplaySettings, Vec3 } from "../engine/types";
import type { Rgb } from "../theme";

/** The line fonts Edit Object Display offers, in its order. */
export const LINE_FONTS: [LineFont, string][] = [
  ["solid", "Solid"],
  ["dashed", "Dashed"],
  ["phantom", "Phantom"],
  ["centerline", "Centerline"],
  ["dotted", "Dotted"],
  ["longDashed", "Long Dashed"],
  ["dottedDashed", "Dotted Dashed"],
];

/** The line widths in millimetres; Thin, Normal and Thick are the first three. The engine takes only these. */
export const LINE_WIDTHS = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2] as const;
export const NORMAL_WIDTH = 0.18;

/** The colours of the dialog's palette, by name; the first, Default, takes the colour away. */
export const DISPLAY_PALETTE: readonly (readonly [string, Rgb])[] = [
  ["Default", [179, 200, 206]],
  ["Red", [214, 84, 84]],
  ["Orange", [226, 150, 60]],
  ["Yellow", [222, 200, 70]],
  ["Green", [96, 180, 96]],
  ["Cyan", [70, 170, 190]],
  ["Blue", [90, 130, 220]],
  ["Purple", [160, 110, 200]],
  ["Light Gray", [200, 200, 200]],
  ["Dark Gray", [110, 116, 124]],
];

export function widthLabel(width: number): string {
  const named = width === 0.13 ? " (Thin)" : width === 0.18 ? " (Normal)" : width === 0.25 ? " (Thick)" : "";
  return `${width.toFixed(2)} mm${named}`;
}

/**
 * The pixels a width is drawn with, `normal` those of the object at Normal. Not proportional to the
 * millimetres: 2 mm would be eleven times Normal, wider than any curve can be read on screen.
 */
export function widthPixels(width: number | undefined, normal: number): number {
  return width === undefined ? normal : normal * (0.4 + (0.6 * width) / NORMAL_WIDTH);
}

/** Drawn and gap lengths in turn, the drawn ones first, in units of `fontUnit`. */
const PATTERNS: Record<Exclude<LineFont, "solid">, number[]> = {
  dashed: [3, 2],
  longDashed: [7, 2],
  dotted: [0.4, 1.2],
  centerline: [6, 1, 1, 1],
  phantom: [6, 1, 1, 1, 1, 1],
  dottedDashed: [4, 1, 0.4, 1],
};

/**
 * The unit of the dashes of a curve of `length` millimetres: dashes are cut in model millimetres, as the
 * chain lines of a flat pattern are, so that they read at the size of the part rather than of the screen.
 */
export function fontUnit(length: number): number {
  return Math.min(2.4, Math.max(0.2, length / 25));
}

/** The length of a set of segments, pairs of points. */
export function segmentsLength(segments: ArrayLike<number>): number {
  let length = 0;
  for (let i = 0; i + 5 < segments.length; i += 6) length += Math.hypot(segments[i + 3]! - segments[i]!, segments[i + 4]! - segments[i + 1]!, segments[i + 5]! - segments[i + 2]!);
  return length;
}

/** The drawn parts of segments (pairs of points) in a line font; the pattern runs on from one segment to the next. */
export function fontSegments(segments: Float32Array, font: LineFont | undefined, unit = fontUnit(segmentsLength(segments))): Float32Array {
  if (!font || font === "solid") return segments;
  const lengths = PATTERNS[font].map((each) => each * unit);
  const out: number[] = [];
  let phase = 0;
  let left = lengths[0]!;
  for (let i = 0; i + 5 < segments.length; i += 6) {
    const a = [segments[i]!, segments[i + 1]!, segments[i + 2]!];
    const b = [segments[i + 3]!, segments[i + 4]!, segments[i + 5]!];
    const along = (t: number) => a.map((value, k) => value + (b[k]! - value) * t);
    const length = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
    let at = 0;
    while (at < length) {
      const step = Math.min(left, length - at);
      if (phase % 2 === 0 && step > 0) out.push(...along(at / length), ...along((at + step) / length));
      at += step;
      left -= step;
      if (left <= 1e-12) {
        phase = (phase + 1) % lengths.length;
        left = lengths[phase]!;
      }
    }
  }
  return new Float32Array(out);
}

/** How an object is drawn by Edit Object Display, colours from 0 to 255; a setting left out is the default. */
export interface ShownDisplay {
  colour?: Rgb;
  translucency?: number;
  font?: LineFont;
  width?: number;
  layer?: number;
}

/** What the fields of the dialog show for several objects: a value they share, or `mixed` (blank) when they differ. */
export type CommonDisplay = { [K in keyof ShownDisplay]-?: ShownDisplay[K] | "mixed" };

export function commonDisplay(objects: readonly ShownDisplay[]): CommonDisplay {
  const keys = ["colour", "translucency", "font", "width", "layer"] as const;
  const out = {} as Record<(typeof keys)[number], unknown>;
  for (const key of keys) {
    const texts = new Set(objects.map((object) => JSON.stringify(object[key] ?? null)));
    out[key] = texts.size > 1 ? "mixed" : objects[0]?.[key];
  }
  return out as CommonDisplay;
}

/** The settings an engine object keeps, as the dialog shows them. */
export function shownFrom(settings: ObjectDisplaySettings | undefined, layer?: number): ShownDisplay {
  return {
    ...(settings?.color ? { colour: settings.color.map((value) => Math.round(value * 255)) as unknown as Rgb } : {}),
    ...(settings?.translucency ? { translucency: settings.translucency } : {}),
    ...(settings?.font && settings.font !== "solid" ? { font: settings.font } : {}),
    ...(settings?.width !== undefined && settings.width !== NORMAL_WIDTH ? { width: settings.width } : {}),
    ...(layer !== undefined ? { layer } : {}),
  };
}

/** A change of `display.set`, a null taking a setting back to its default. */
export type DisplayChange = { [K in keyof ObjectDisplaySettings]?: ObjectDisplaySettings[K] | null };

/** The change a field of the dialog makes: a default value is kept as none. */
export function displayChange(patch: Pick<ShownDisplay, "colour" | "translucency" | "font" | "width">): DisplayChange {
  const change: DisplayChange = {};
  if ("colour" in patch) change.color = patch.colour ? (patch.colour.map((value) => value / 255) as unknown as Vec3) : null;
  if ("translucency" in patch) change.translucency = patch.translucency ? patch.translucency : null;
  if ("font" in patch) change.font = patch.font && patch.font !== "solid" ? patch.font : null;
  if ("width" in patch) change.width = patch.width !== undefined && patch.width !== NORMAL_WIDTH ? patch.width : null;
  return change;
}

/** Inherit: the change that gives the objects every display setting of `source`, those it does not have going back to their default. */
export function inheritedChange(source: ShownDisplay): DisplayChange {
  return displayChange({ colour: source.colour, translucency: source.translucency, font: source.font, width: source.width });
}
