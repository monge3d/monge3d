// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { flatPatternBounds, flatPatternOf } from "../app/flatPattern";
import type { FlatPatternInfo, SheetMetalPreferences } from "../engine/types";

/** A flat pattern as a journal reads it, in millimetres of its own frame: x and y on the upward face. */
export interface JournalFlatPattern {
  /** The id of the `sheetFlatPattern` feature. */
  feature: number;
  view: string;
  /** The blank: the size of the exterior along the x and the y of the pattern. */
  width: number;
  height: number;
  /** In their order of unfolding: "1 UP 90° R2" is sequence, direction, angle and inside radius. */
  bends: { label: string; direction: "up" | "down"; angle: number; radius: number }[];
  interiorCutouts: number;
  /** The length of the exterior and of the interior cutouts together. */
  totalCutLength: number;
}

/** The curves `exportFlatPattern` writes besides the exterior. */
export type FlatPatternExportKind = "bendUpCentre" | "bendDownCentre" | "bendTangent" | "interiorCutout";

export const FLAT_PATTERN_KINDS: readonly FlatPatternExportKind[] = ["bendUpCentre", "bendDownCentre", "bendTangent", "interiorCutout"];

const PREFERENCES: readonly (keyof SheetMetalPreferences)[] = ["thickness", "radius", "reliefDepth", "reliefWidth", "neutralFactor"];
const ROUNDED = 1e-6;

/** Sheet metal preferences a journal gives, checked as the engine checks them, with the reason of a refusal. */
export function sheetMetalPreferencesOf(value: unknown): Partial<SheetMetalPreferences> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`the sheet metal preferences are an object of some of ${PREFERENCES.join(", ")}`);
  const given = value as Record<string, unknown>;
  const unknown = Object.keys(given).filter((key) => !(PREFERENCES as readonly string[]).includes(key));
  if (unknown.length > 0) throw new Error(`no sheet metal preference ${unknown.join(", ")}; they are ${PREFERENCES.join(", ")}`);
  if (Object.keys(given).length === 0) throw new Error(`give at least one of ${PREFERENCES.join(", ")}`);
  for (const [key, each] of Object.entries(given)) {
    if (typeof each !== "number" || !Number.isFinite(each)) throw new Error(`${key} is a number in mm (neutralFactor without unit), not a formula: ${JSON.stringify(each)}`);
    if ((key === "thickness" || key === "radius" || key === "reliefWidth") && each <= 0) throw new Error(`${key} is above 0`);
    if (key === "reliefDepth" && each < 0) throw new Error("reliefDepth is not negative");
    if (key === "neutralFactor" && (each < 0 || each > 1)) throw new Error("neutralFactor lies from 0 (the inner face) to 1 (the outer face); 0.33 by default, 0.5 at mid thickness");
  }
  return given as Partial<SheetMetalPreferences>;
}

const rounded = (value: number) => Math.round(value / ROUNDED) * ROUNDED;

/** The size of the blank of a flat pattern: the box of its exterior in its frame. */
export function blankSize(info: Pick<FlatPatternInfo, "curves">): [number, number] {
  const { min, max } = flatPatternBounds({ curves: info.curves.filter((each) => each.kind === "exterior") });
  return [rounded(max[0] - min[0]), rounded(max[1] - min[1])];
}

interface FeatureLike {
  id: number;
  type: string;
  suppressed: boolean;
  error: string;
  info: unknown;
}

/** The flat pattern `wanted` names, else the last one of the part; refused, with what to do, when there is none or it failed. */
export function flatPatternSummary(features: readonly FeatureLike[], wanted?: number): JournalFlatPattern {
  const patterns = features.filter((each) => each.type === "sheetFlatPattern" && !each.suppressed);
  const feature = wanted === undefined ? patterns.at(-1) : patterns.find((each) => each.id === wanted);
  if (!feature) {
    if (wanted !== undefined) throw new Error(`feature ${wanted} is not a flat pattern; the flat patterns are ${patterns.map((each) => each.id).join(", ") || "none"}`);
    throw new Error('the part has no flat pattern: part.addFeature("sheetFlatPattern", {}) adds one, which follows the part');
  }
  const info = flatPatternOf(feature);
  if (!info) throw new Error(`the flat pattern ${feature.id} failed: ${feature.error || "it has no curves"}`);
  const [width, height] = blankSize(info);
  return {
    feature: feature.id,
    view: info.view,
    width,
    height,
    bends: info.bends.map(({ label, direction, angle, radius }) => ({ label, direction, angle, radius })),
    interiorCutouts: info.interiorCutouts,
    totalCutLength: rounded(info.totalCutLength),
  };
}

/** The kinds of curve a journal asks `exportFlatPattern` for, every one by default. */
export function flatPatternKindsOf(value: unknown): FlatPatternExportKind[] {
  if (value === undefined) return [...FLAT_PATTERN_KINDS];
  if (!Array.isArray(value) || value.some((each) => !(FLAT_PATTERN_KINDS as readonly unknown[]).includes(each)))
    throw new Error(`kinds is a list of ${FLAT_PATTERN_KINDS.join(", ")}; the exterior is always written`);
  return value as FlatPatternExportKind[];
}
