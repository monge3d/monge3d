// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnyMeasureRef, ContinuitySample, CurvatureAnalysis, CurvatureSample, EntityNames, Vec3 } from "../engine/types";
import type { CurvatureDrawing } from "../viewport/ViewportScene";
import type { Target } from "./store";
import { WIRE_EDGE } from "./wire";

/** The datum planes of the absolute CSYS by their id in the graphics window, as `DATUM_NAMES` there. */
const DATUM_PLANES = ["XY", "XZ", "YZ"] as const;

export type FaceMeasure = "gaussian" | "mean" | "minimum" | "maximum" | "radius";
export const FACE_MEASURES: [FaceMeasure, string][] = [["gaussian", "Gaussian"], ["mean", "Mean"], ["minimum", "Minimum"], ["maximum", "Maximum"], ["radius", "Radius"]];

export interface CombSettings {
  /** The longest needle as a percentage of a quarter of the length analysed. */
  scale: number;
  /** Needles per edge. */
  density: number;
  /** Needles towards the centre of curvature instead of away from it. */
  reverse: boolean;
  peaks: boolean;
  inflections: boolean;
}

export interface ShadeSettings {
  measure: FaceMeasure;
  colours: number;
  /** The legend from `range[0]` to `range[1]` whatever the values; null spans the values found. */
  range: [number, number] | null;
}

export type LineDirection = "horizontal" | "vertical";

export type LineImage = "black" | "blackWhite" | "colored";

export interface ReflectionSettings {
  /** Stripes across the half turn of reflected directions. */
  lines: number;
  direction: LineDirection;
  /** The part of each stripe that is black, 0 to 1, of black lines only. */
  thickness: number;
  image: LineImage;
}

export type Axis = "x" | "y" | "z";
export type DrawDirection = Axis | "-x" | "-y" | "-z";

export interface DraftSettings {
  direction: DrawDirection;
  /** Reverse All: every normal turned, positive and negative draft exchanged. */
  reverse: boolean;
  /** Degrees, 0 to 90. */
  positive: number;
  /** Couple Limits: the negative limit is minus the positive one. */
  couple: boolean;
  /** Degrees, -90 to 0. */
  negative: number;
}

export interface SectionSettings {
  /** The normal of the parallel planes. */
  direction: Axis;
  spacing: number;
  offset: number;
  comb: boolean;
  /** As the comb of Curve Curvature: percent of a quarter of the length of the longest section. */
  scale: number;
  /** Needles per piece of section. */
  density: number;
  /** Needle Direction Inside: toward the centre of curvature. */
  inside: boolean;
  peaks: boolean;
  inflections: boolean;
}

export type CurvatureCheck = "sectional" | "gaussian" | "mean" | "absolute";
export const CURVATURE_CHECKS: [CurvatureCheck, string][] = [["sectional", "Sectional"], ["gaussian", "Gaussian"], ["mean", "Mean"], ["absolute", "Absolute"]];

export interface ContinuitySettings {
  g0: boolean;
  g1: boolean;
  g2: boolean;
  check: CurvatureCheck;
  /** As the comb of Curve Curvature: at 100 the longest needle of each check is a quarter of the length analysed. */
  scale: number;
  /** Needles per edge. */
  density: number;
  showNeedles: boolean;
  /** A dot where each check is largest. */
  label: boolean;
  /** Each edge drawn green within the tolerances of the checks shown, red beyond. */
  markup: boolean;
  outOfToleranceOnly: boolean;
  /** mm, degrees, and 1/mm (1/mm² for Gaussian). */
  distanceTolerance: number;
  angleTolerance: number;
  curvatureTolerance: number;
}

export type DeviationColours = "blend" | "stepped";
export const DEVIATION_COLOURS: [DeviationColours, string][] = [
  ["blend", "Blend@@colors"],
  ["stepped", "Stepped@@colors"],
];

export interface DeviationSettings {
  /** How many of the references of the object are targets; the rest are what they are compared to. */
  split: number;
  absolute: boolean;
  colours: DeviationColours;
  /** mm, positive; the negative tolerances are their opposites. */
  inner: number;
  outer: number;
}

export type CurvatureKind = "comb" | "shade" | "reflection" | "draft" | "section" | "continuity" | "deviation";
export type Settings =
  | { kind: "continuity"; settings: ContinuitySettings }
  | { kind: "deviation"; settings: DeviationSettings }
  | { kind: "comb"; settings: CombSettings }
  | { kind: "shade"; settings: ShadeSettings }
  | { kind: "reflection"; settings: ReflectionSettings }
  | { kind: "draft"; settings: DraftSettings }
  | { kind: "section"; settings: SectionSettings };

export const DEFAULT_COMB: CombSettings = { scale: 100, density: 40, reverse: false, peaks: true, inflections: true };
export const DEFAULT_SHADE: ShadeSettings = { measure: "gaussian", colours: 12, range: null };
export const DEFAULT_REFLECTION: ReflectionSettings = { lines: 16, direction: "horizontal", thickness: 0.5, image: "black" };
export const LINE_THICKNESSES: [string, string][] = [["0.25", "Thin"], ["0.5", "Medium"], ["0.75", "Thick"]];
export const LINE_IMAGES: [LineImage, string][] = [["black", "Black Lines"], ["blackWhite", "Black and White Lines"], ["colored", "Colored Lines"]];
export const DEFAULT_DRAFT: DraftSettings = { direction: "z", reverse: false, positive: 5, couple: true, negative: -5 };
export const DEFAULT_SECTION: SectionSettings = { direction: "x", spacing: 5, offset: 0, comb: true, scale: 100, density: 40, inside: false, peaks: false, inflections: false };
export const DEFAULT_CONTINUITY: ContinuitySettings = {
  g0: true,
  g1: true,
  g2: false,
  check: "sectional",
  scale: 100,
  density: 40,
  showNeedles: true,
  label: true,
  markup: false,
  outOfToleranceOnly: false,
  distanceTolerance: 0.01,
  angleTolerance: 0.5,
  curvatureTolerance: 0.001,
};
export const DEFAULT_DEVIATION: DeviationSettings = { split: 0, absolute: false, colours: "blend", inner: 0.1, outer: 0.5 };
export const DRAW_DIRECTIONS: [DrawDirection, string][] = [["x", "XC"], ["y", "YC"], ["z", "ZC"], ["-x", "-XC"], ["-y", "-YC"], ["-z", "-ZC"]];
export const AXES: [Axis, string][] = [["x", "XC"], ["y", "YC"], ["z", "ZC"]];
/** Outside positive, inside positive, inside negative, outside negative: green, yellow, blue, red. */
export const DRAFT_COLOURS: Vec3[] = [
  [0.15, 0.7, 0.25],
  [0.95, 0.85, 0.15],
  [0.15, 0.4, 0.95],
  [0.9, 0.15, 0.1],
];

const finite = (value: unknown, fallback: number, low: number, high: number): number => (typeof value === "number" && Number.isFinite(value) && value >= low && value <= high ? value : fallback);

/** Settings read back from the part, each value out of place taking its default. */
export function settingsOf(kind: CurvatureKind, stored: Record<string, unknown>): Settings {
  if (kind === "continuity") {
    const flag = (key: keyof ContinuitySettings) => (typeof stored[key] === "boolean" ? (stored[key] as boolean) : (DEFAULT_CONTINUITY[key] as boolean));
    return {
      kind,
      settings: {
        g0: flag("g0"),
        g1: flag("g1"),
        g2: flag("g2"),
        check: CURVATURE_CHECKS.find(([value]) => value === stored.check)?.[0] ?? DEFAULT_CONTINUITY.check,
        scale: finite(stored.scale, DEFAULT_CONTINUITY.scale, 1, 10000),
        density: Math.round(finite(stored.density, DEFAULT_CONTINUITY.density, 2, 5000)),
        showNeedles: flag("showNeedles"),
        label: flag("label"),
        markup: flag("markup"),
        outOfToleranceOnly: flag("outOfToleranceOnly"),
        distanceTolerance: finite(stored.distanceTolerance, DEFAULT_CONTINUITY.distanceTolerance, 0, 1e6),
        angleTolerance: finite(stored.angleTolerance, DEFAULT_CONTINUITY.angleTolerance, 0, 180),
        curvatureTolerance: finite(stored.curvatureTolerance, DEFAULT_CONTINUITY.curvatureTolerance, 0, 1e6),
      },
    };
  }
  if (kind === "deviation") {
    const inner = finite(stored.inner, DEFAULT_DEVIATION.inner, 0, 1e6);
    return {
      kind,
      settings: {
        split: Math.round(finite(stored.split, DEFAULT_DEVIATION.split, 0, 1e6)),
        absolute: typeof stored.absolute === "boolean" ? stored.absolute : DEFAULT_DEVIATION.absolute,
        colours: stored.colours === "stepped" ? "stepped" : "blend",
        inner,
        outer: Math.max(inner, finite(stored.outer, DEFAULT_DEVIATION.outer, 0, 1e6)),
      },
    };
  }
  if (kind === "comb") {
    const flag = (key: keyof CombSettings) => (typeof stored[key] === "boolean" ? (stored[key] as boolean) : (DEFAULT_COMB[key] as boolean));
    return {
      kind,
      settings: { scale: finite(stored.scale, DEFAULT_COMB.scale, 1, 10000), density: Math.round(finite(stored.density, DEFAULT_COMB.density, 2, 5000)), reverse: flag("reverse"), peaks: flag("peaks"), inflections: flag("inflections") },
    };
  }
  if (kind === "shade") {
    const measure = FACE_MEASURES.find(([value]) => value === stored.measure)?.[0] ?? DEFAULT_SHADE.measure;
    const range = Array.isArray(stored.range) && stored.range.length === 2 && stored.range.every((value) => typeof value === "number" && Number.isFinite(value)) && stored.range[0] < stored.range[1] ? (stored.range as [number, number]) : null;
    return { kind, settings: { measure, colours: Math.round(finite(stored.colours, DEFAULT_SHADE.colours, 2, 24)), range } };
  }
  const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
  if (kind === "draft") {
    return {
      kind,
      settings: {
        direction: DRAW_DIRECTIONS.find(([value]) => value === stored.direction)?.[0] ?? DEFAULT_DRAFT.direction,
        reverse: bool(stored.reverse, DEFAULT_DRAFT.reverse),
        positive: finite(stored.positive, DEFAULT_DRAFT.positive, 0, 90),
        couple: bool(stored.couple, DEFAULT_DRAFT.couple),
        negative: finite(stored.negative, DEFAULT_DRAFT.negative, -90, 0),
      },
    };
  }
  if (kind === "section") {
    return {
      kind,
      settings: {
        direction: AXES.find(([value]) => value === stored.direction)?.[0] ?? DEFAULT_SECTION.direction,
        spacing: finite(stored.spacing, DEFAULT_SECTION.spacing, 1e-3, 1e6),
        offset: finite(stored.offset, DEFAULT_SECTION.offset, -1e6, 1e6),
        comb: bool(stored.comb, DEFAULT_SECTION.comb),
        scale: finite(stored.scale, DEFAULT_SECTION.scale, 1, 10000),
        density: Math.round(finite(stored.density, DEFAULT_SECTION.density, 10, 400)),
        inside: bool(stored.inside, DEFAULT_SECTION.inside),
        peaks: bool(stored.peaks, DEFAULT_SECTION.peaks),
        inflections: bool(stored.inflections, DEFAULT_SECTION.inflections),
      },
    };
  }
  return {
    kind,
    settings: {
      lines: Math.round(finite(stored.lines, DEFAULT_REFLECTION.lines, 2, 64)),
      direction: stored.direction === "vertical" ? "vertical" : "horizontal",
      thickness: finite(stored.thickness, DEFAULT_REFLECTION.thickness, 0.05, 0.95),
      image: LINE_IMAGES.find(([value]) => value === stored.image)?.[0] ?? DEFAULT_REFLECTION.image,
    },
  };
}

export function defaultSettings(kind: CurvatureKind): Settings {
  switch (kind) {
    case "comb":
      return { kind, settings: { ...DEFAULT_COMB } };
    case "shade":
      return { kind, settings: { ...DEFAULT_SHADE } };
    case "draft":
      return { kind, settings: { ...DEFAULT_DRAFT } };
    case "section":
      return { kind, settings: { ...DEFAULT_SECTION } };
    case "continuity":
      return { kind, settings: { ...DEFAULT_CONTINUITY } };
    case "deviation":
      return { kind, settings: { ...DEFAULT_DEVIATION } };
    default:
      return { kind, settings: { ...DEFAULT_REFLECTION } };
  }
}

/** The name of the next analysis object of that label, after the highest number any object has. */
export function nextName(label: string, names: string[]): string {
  const highest = names.reduce((top, name) => Math.max(top, Number(/ (\d+)$/.exec(name)?.[1] ?? 0)), 0);
  return `${label} ${highest + 1}`;
}

export function analysisLabel(analysis: Settings): string {
  if (analysis.kind === "comb") return "Curve Curvature";
  if (analysis.kind === "reflection") return "Reflection";
  if (analysis.kind === "draft") return "Draft Analysis";
  if (analysis.kind === "section") return "Section Analysis";
  if (analysis.kind === "continuity") return "Surface Continuity";
  if (analysis.kind === "deviation") return "Deviation Gauge";
  return `Face Curvature (${FACE_MEASURES.find(([value]) => value === analysis.settings.measure)![1]})`;
}

// --- what is measured and drawn, without the engine -----------------------------------------

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** The far end of each needle: the curvature times `factor`, away from the centre of curvature unless reversed. */
export function needleTips(samples: CurvatureSample[], factor: number, reverse: boolean): Vec3[] {
  const sign = reverse ? factor : -factor;
  return samples.map(({ point, normal, curvature }) => [point[0] + sign * curvature * normal[0], point[1] + sign * curvature * normal[1], point[2] + sign * curvature * normal[2]]);
}

/** What turns a curvature into the length of its needle, so that the longest is `scale` percent of a quarter of the length analysed. */
export function combFactor(edges: CurvatureSample[][], scale: number): number {
  let run = 0;
  let highest = 0;
  for (const samples of edges) {
    for (let index = 0; index < samples.length; index++) {
      highest = Math.max(highest, samples[index]!.curvature);
      if (index > 0) run += length(sub(samples[index]!.point, samples[index - 1]!.point));
    }
  }
  return highest > 0 ? (0.25 * run * (scale / 100)) / highest : 0;
}

/** The needles and the line through their tips, as pairs of points. */
export function combLines(edges: CurvatureSample[][], settings: CombSettings): number[] {
  const factor = combFactor(edges, settings.scale);
  const lines: number[] = [];
  for (const samples of edges) {
    const tips = needleTips(samples, factor, settings.reverse);
    samples.forEach((sample, index) => {
      if (sample.curvature > 0) lines.push(...sample.point, ...tips[index]!);
      if (index > 0) lines.push(...tips[index - 1]!, ...tips[index]!);
    });
  }
  return lines;
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * Where the curve changes the side it bends to: between two bent samples whose binormals, the
 * tangent crossed with the direction to the centre, are opposed. The binormal of an arc keeps its
 * side however coarse the samples, where the direction to the centre alone would turn over. Adjacent
 * samples place the point where the curvature, signed, would pass through zero; a straight run between
 * them, at its middle.
 */
export function inflections(samples: CurvatureSample[]): Vec3[] {
  const highest = samples.reduce((top, sample) => Math.max(top, sample.curvature), 0);
  const bent = (sample: CurvatureSample) => sample.curvature > highest * 1e-6 && length(sample.normal) > 0.5;
  const found: Vec3[] = [];
  let last = -1;
  let side: Vec3 | null = null;
  samples.forEach((sample, index) => {
    if (!bent(sample)) return;
    const tangent = sub(samples[Math.min(samples.length - 1, index + 1)]!.point, samples[Math.max(0, index - 1)]!.point);
    const binormal = cross(tangent, sample.normal);
    if (length(binormal) < 1e-12) return;
    if (side && dot(side, binormal) < 0) {
      const before = samples[last]!;
      found.push(index === last + 1 ? lerp(before.point, sample.point, before.curvature / (before.curvature + sample.curvature)) : lerp(samples[last + 1]!.point, samples[index - 1]!.point, 0.5));
    }
    last = index;
    side = binormal;
  });
  return found;
}

export interface Extreme {
  value: number;
  at: Vec3;
}

/** The smallest and the largest curvature along the edges, with where they are. */
export function combExtremes(edges: CurvatureSample[][]): { minimum: Extreme; maximum: Extreme } | null {
  let minimum: Extreme | null = null;
  let maximum: Extreme | null = null;
  for (const sample of edges.flat()) {
    if (!minimum || sample.curvature < minimum.value) minimum = { value: sample.curvature, at: sample.point };
    if (!maximum || sample.curvature > maximum.value) maximum = { value: sample.curvature, at: sample.point };
  }
  return minimum && maximum ? { minimum, maximum } : null;
}

type FaceResult = Extract<CurvatureAnalysis, { kind: "face" }>;

/** The value shown at each node; the radius is that of the sharper principal curvature, infinite where flat. */
export function faceValues(face: FaceResult, measure: FaceMeasure): number[] {
  if (measure !== "radius") return face[measure];
  return face.minimum.map((low, index) => {
    const sharper = Math.max(Math.abs(low), Math.abs(face.maximum[index]!));
    return sharper > 1e-12 ? 1 / sharper : Infinity;
  });
}

/** From the lowest finite value to the highest, of every face, or the range fixed; a range of one value is widened so that it has a middle. */
export function valueRange(values: number[][]): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (const value of values.flat()) {
    if (!Number.isFinite(value)) continue;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  if (low > high) return [0, 1];
  if (high - low < 1e-9 * Math.max(1, Math.abs(high))) return [low - Math.max(1e-6, Math.abs(low) * 0.1), high + Math.max(1e-6, Math.abs(high) * 0.1)];
  return [low, high];
}

/** Blue for the lowest band, through cyan, green and yellow, to red for the highest. */
export function bandColour(band: number, bands: number): Vec3 {
  const t = bands > 1 ? band / (bands - 1) : 0.5;
  const ramp: Vec3[] = [
    [0.1, 0.25, 0.95],
    [0.1, 0.8, 0.95],
    [0.15, 0.8, 0.25],
    [0.95, 0.9, 0.15],
    [0.9, 0.15, 0.1],
  ];
  const at = t * (ramp.length - 1);
  const index = Math.min(ramp.length - 2, Math.floor(at));
  const f = at - index;
  const [a, b] = [ramp[index]!, ramp[index + 1]!];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** The band of a value; values beyond the range, an infinite radius among them, take the band at that end. */
export function bandOf(value: number, range: [number, number], bands: number): number {
  if (Number.isNaN(value)) return 0;
  const t = (value - range[0]) / (range[1] - range[0]);
  return Math.max(0, Math.min(bands - 1, Math.floor(t * bands)));
}

/** The limits of the bands, lowest first: one more than there are bands. */
export function legendLimits(range: [number, number], bands: number): number[] {
  return Array.from({ length: bands + 1 }, (_, index) => range[0] + ((range[1] - range[0]) * index) / bands);
}

function faces(results: CurvatureAnalysis[]): FaceResult[] {
  return results.filter((result): result is FaceResult => result.kind === "face");
}

function edges(results: CurvatureAnalysis[]): CurvatureSample[][] {
  return results.flatMap((result) => (result.kind === "edge" ? [result.samples] : []));
}

/** Every piece of every section of a Section Analysis. */
export function sectionPieces(results: CurvatureAnalysis[]): CurvatureSample[][] {
  return results.flatMap((result) => (result.kind === "sections" ? result.sections : []));
}

export const AXIS_VECTORS: Record<Axis, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

export function drawVector(direction: DrawDirection): Vec3 {
  const axis = AXIS_VECTORS[direction.replace("-", "") as Axis];
  return direction.startsWith("-") ? [-axis[0], -axis[1], -axis[2]] : axis;
}

/** The negative limit in force: minus the positive one while the limits are coupled. */
export const negativeLimit = (settings: DraftSettings): number => (settings.couple ? -settings.positive : settings.negative);

/**
 * The band of a draft angle, in degrees, the angle the face makes with the draw direction, positive where its
 * normal leans along it: 0 outside the positive limit, 1 inside it (0 included), 2 inside the negative limit,
 * 3 outside it.
 */
export function draftBand(angle: number, settings: DraftSettings): number {
  if (angle >= 0) return angle > settings.positive ? 0 : 1;
  return angle < negativeLimit(settings) ? 3 : 2;
}

/** The draft angle at each node from its outward normal. */
export function draftAngles(normals: number[], settings: DraftSettings): number[] {
  const along = drawVector(settings.direction);
  const sign = settings.reverse ? -1 : 1;
  const angles: number[] = [];
  for (let node = 0; node + 2 < normals.length; node += 3) {
    const cosine = sign * (normals[node]! * along[0] + normals[node + 1]! * along[1] + normals[node + 2]! * along[2]);
    // A wall square to the draw direction reads 0 exactly, not a hair either side of it.
    angles.push(Math.abs(cosine) < 1e-9 ? 0 : (Math.asin(Math.max(-1, Math.min(1, cosine))) * 180) / Math.PI);
  }
  return angles;
}

/** The range and bands of a face analysis, as its legend shows them. */
export function shadeLegend(results: CurvatureAnalysis[], settings: ShadeSettings): { range: [number, number]; limits: number[] } {
  const range = settings.range ?? valueRange(faces(results).map((face) => faceValues(face, settings.measure)));
  return { range, limits: legendLimits(range, settings.colours) };
}

// --- surface continuity ---------------------------------------------------------------------

export type Continuity = "g0" | "g1" | "g2";
export const CONTINUITY_COLOURS: Record<Continuity, Vec3> = { g0: [0.9, 0.15, 0.1], g1: [0.15, 0.45, 0.95], g2: [0.85, 0.3, 0.85] };
const IN_TOLERANCE: Vec3 = [0.15, 0.7, 0.25];

/** What a check reads at a sample: the gap, the angle, or the jump in the curvature chosen. */
export function continuityValue(sample: ContinuitySample, check: Continuity, curvature: CurvatureCheck): number {
  if (check === "g0") return sample.gap;
  if (check === "g1") return sample.angle;
  const [first, second] = sample[curvature];
  return Math.abs(first - second);
}

export const checksOf = (settings: ContinuitySettings): Continuity[] => (["g0", "g1", "g2"] as const).filter((check) => settings[check]);

export const toleranceOf = (settings: ContinuitySettings, check: Continuity): number =>
  check === "g0" ? settings.distanceTolerance : check === "g1" ? settings.angleTolerance : settings.curvatureTolerance;

export interface ContinuityRow {
  edge: string;
  /** Per check shown: the largest value along the edge and where. */
  maxima: Partial<Record<Continuity, Extreme>>;
  /** Every check shown is within its tolerance along the whole edge. */
  within: boolean;
}

export function continuityEdges(results: CurvatureAnalysis[]): { edge: string; samples: ContinuitySample[] }[] {
  return results.flatMap((result) => (result.kind === "continuity" ? result.edges : []));
}

export function continuityRows(results: CurvatureAnalysis[], settings: ContinuitySettings): ContinuityRow[] {
  return continuityEdges(results).map(({ edge, samples }) => {
    const maxima: Partial<Record<Continuity, Extreme>> = {};
    for (const check of checksOf(settings)) {
      for (const sample of samples) {
        const value = continuityValue(sample, check, settings.check);
        if (!maxima[check] || value > maxima[check]!.value) maxima[check] = { value, at: sample.point };
      }
    }
    const within = checksOf(settings).every((check) => (maxima[check]?.value ?? 0) <= toleranceOf(settings, check));
    return { edge, maxima, within };
  });
}

/** The needles of each check along the mean normal of the faces and the line through their tips, each check scaled on its own largest value. */
export function continuityLines(results: CurvatureAnalysis[], settings: ContinuitySettings): Partial<Record<Continuity, number[]>> {
  const edges = continuityEdges(results);
  const rows = continuityRows(results, settings);
  let run = 0;
  for (const { samples } of edges) for (let index = 1; index < samples.length; index++) run += length(sub(samples[index]!.point, samples[index - 1]!.point));
  const found: Partial<Record<Continuity, number[]>> = {};
  for (const check of checksOf(settings)) {
    const highest = rows.reduce((top, row) => Math.max(top, row.maxima[check]?.value ?? 0), 0);
    const factor = highest > 0 ? (0.25 * run * (settings.scale / 100)) / highest : 0;
    const lines: number[] = [];
    edges.forEach(({ samples }, edge) => {
      if (settings.outOfToleranceOnly && rows[edge]!.within) return;
      let last: Vec3 | null = null;
      for (const sample of samples) {
        const size = continuityValue(sample, check, settings.check) * factor;
        const tip: Vec3 = [sample.point[0] + size * sample.normal[0], sample.point[1] + size * sample.normal[1], sample.point[2] + size * sample.normal[2]];
        if (size > 0) lines.push(...sample.point, ...tip);
        if (last) lines.push(...last, ...tip);
        last = tip;
      }
    });
    found[check] = lines;
  }
  return found;
}

// --- deviation gauge ------------------------------------------------------------------------

type DeviationResult = Extract<CurvatureAnalysis, { kind: "deviation" }>;

export function deviations(results: CurvatureAnalysis[]): DeviationResult[] {
  return results.filter((result): result is DeviationResult => result.kind === "deviation");
}

export interface DeviationSummary {
  minimum: Extreme;
  maximum: Extreme;
  /** Over the nodes of the meshes. */
  mean: number;
  nodes: number;
  /** Nodes within the inner tolerance, between it and the outer one, beyond the outer one. */
  inner: number;
  outer: number;
  beyond: number;
}

const shown = (value: number, settings: DeviationSettings): number => (settings.absolute ? Math.abs(value) : value);

export function deviationSummary(results: CurvatureAnalysis[], settings: DeviationSettings): DeviationSummary | null {
  let summary: DeviationSummary | null = null;
  let total = 0;
  for (const result of deviations(results)) {
    result.distances.forEach((raw, node) => {
      const value = shown(raw, settings);
      const at: Vec3 = [result.positions[3 * node]!, result.positions[3 * node + 1]!, result.positions[3 * node + 2]!];
      const into: DeviationSummary = (summary ??= { minimum: { value, at }, maximum: { value, at }, mean: 0, nodes: 0, inner: 0, outer: 0, beyond: 0 });
      if (value < into.minimum.value) into.minimum = { value, at };
      if (value > into.maximum.value) into.maximum = { value, at };
      total += value;
      into.nodes++;
      const size = Math.abs(value);
      if (size <= settings.inner) into.inner++;
      else if (size <= settings.outer) into.outer++;
      else into.beyond++;
    });
  }
  const done = summary as DeviationSummary | null;
  if (done) done.mean = total / done.nodes;
  return done;
}

const GREEN: Vec3 = [0.15, 0.75, 0.25];
/** Positive and negative: inside the inner tolerance, between it and the outer one, beyond the outer one. */
export const STEPPED_COLOURS: { positive: Vec3[]; negative: Vec3[] } = {
  positive: [GREEN, [0.95, 0.85, 0.15], [0.9, 0.15, 0.1]],
  negative: [
    [0.05, 0.45, 0.15],
    [0.1, 0.8, 0.9],
    [0.15, 0.3, 0.95],
  ],
};

/** Blend: from green at 0 to red at the largest positive value and to blue at the largest negative one; Stepped: the colour of its tolerance band. */
export function deviationColour(value: number, settings: DeviationSettings, largest: number): Vec3 {
  const side = value < 0 ? STEPPED_COLOURS.negative : STEPPED_COLOURS.positive;
  const size = Math.abs(value);
  if (settings.colours === "stepped") return side[size <= settings.inner ? 0 : size <= settings.outer ? 1 : 2]!;
  const t = largest > 0 ? Math.min(1, size / largest) : 0;
  return t < 0.5 ? lerp(GREEN, side[1]!, t * 2) : lerp(side[1]!, side[2]!, t * 2 - 1);
}

/** The largest size of deviation; one below a nanometre, the noise of a face measured against itself, reads 0. */
export function deviationLargest(results: CurvatureAnalysis[], settings: DeviationSettings): number {
  const largest = deviations(results).reduce((top, result) => result.distances.reduce((most, value) => Math.max(most, Math.abs(shown(value, settings))), top), 0);
  return largest < 1e-6 ? 0 : largest;
}

export function drawingOf(analysis: Settings, results: CurvatureAnalysis[], into: CurvatureDrawing): void {
  if (analysis.kind === "continuity") {
    const settings = analysis.settings;
    const rows = continuityRows(results, settings);
    if (settings.showNeedles) {
      const lines = continuityLines(results, settings);
      for (const check of checksOf(settings)) (into.coloured ??= []).push({ lines: lines[check] ?? [], colour: CONTINUITY_COLOURS[check] });
    }
    if (settings.label) for (const row of rows) for (const check of checksOf(settings)) if (row.maxima[check]) into.points.push(...row.maxima[check]!.at);
    if (settings.markup) {
      continuityEdges(results).forEach(({ samples }, edge) => {
        const lines: number[] = [];
        samples.forEach((sample, index) => index > 0 && lines.push(...samples[index - 1]!.point, ...sample.point));
        (into.coloured ??= []).push({ lines, colour: rows[edge]!.within ? IN_TOLERANCE : CONTINUITY_COLOURS.g0 });
      });
    }
    return;
  }
  if (analysis.kind === "deviation") {
    const largest = deviationLargest(results, analysis.settings);
    for (const result of deviations(results)) {
      const colours = result.distances.flatMap((value) => deviationColour(shown(value, analysis.settings), analysis.settings, largest));
      into.meshes.push({ positions: new Float32Array(result.positions), indices: new Uint32Array(result.triangles), colours: new Float32Array(colours) });
    }
    return;
  }
  if (analysis.kind === "comb") {
    const found = edges(results);
    into.lines.push(...combLines(found, analysis.settings));
    const extremes = analysis.settings.peaks ? combExtremes(found) : null;
    if (extremes) into.points.push(...extremes.minimum.at, ...extremes.maximum.at);
    if (analysis.settings.inflections) for (const samples of found) for (const point of inflections(samples)) into.inflections.push(...point);
    return;
  }
  if (analysis.kind === "reflection") {
    for (const face of faces(results)) into.reflections.push({ positions: new Float32Array(face.positions), indices: new Uint32Array(face.triangles), settings: analysis.settings });
    return;
  }
  if (analysis.kind === "draft") {
    for (const face of faces(results)) {
      const colours = draftAngles(face.normals, analysis.settings).flatMap((angle) => DRAFT_COLOURS[draftBand(angle, analysis.settings)]!);
      into.meshes.push({ positions: new Float32Array(face.positions), indices: new Uint32Array(face.triangles), colours: new Float32Array(colours) });
    }
    return;
  }
  if (analysis.kind === "section") {
    const pieces = sectionPieces(results);
    for (const samples of pieces) samples.forEach((sample, index) => index > 0 && into.lines.push(...samples[index - 1]!.point, ...sample.point));
    const settings = analysis.settings;
    if (settings.comb) into.lines.push(...combLines(pieces, { scale: settings.scale, density: settings.density, reverse: settings.inside, peaks: settings.peaks, inflections: settings.inflections }));
    const extremes = settings.comb && settings.peaks ? combExtremes(pieces) : null;
    if (extremes) into.points.push(...extremes.minimum.at, ...extremes.maximum.at);
    if (settings.comb && settings.inflections) for (const samples of pieces) for (const point of inflections(samples)) into.inflections.push(...point);
    return;
  }
  const { range } = shadeLegend(results, analysis.settings);
  for (const face of faces(results)) {
    const values = faceValues(face, analysis.settings.measure);
    const colours = values.flatMap((value) => bandColour(bandOf(value, range, analysis.settings.colours), analysis.settings.colours));
    into.meshes.push({ positions: new Float32Array(face.positions), indices: new Uint32Array(face.triangles), colours: new Float32Array(colours) });
  }
}

/** Selected edges, curves and faces as the engine takes them, by name where the part names them so that they follow its changes. */
export function refsOf(selection: Target[], kind: CurvatureKind | "reference", names: EntityNames | null, firstWireEdge: number | null): AnyMeasureRef[] {
  if (kind === "continuity" || kind === "reference") {
    // Edges of bodies, and faces whose shared edges are measured; a reference also takes curves and datum planes.
    const edges = refsOf(
      selection.filter((target) => target.kind === "edge" && (kind === "reference" || target.id < WIRE_EDGE)),
      "comb",
      names,
      firstWireEdge,
    );
    const faces = refsOf(selection, "shade", names, firstWireEdge);
    const others =
      kind === "reference"
        ? selection.flatMap((target): AnyMeasureRef[] =>
            target.kind === "curve" ? [{ type: "curve", id: target.id }] : target.kind === "datum" && target.id <= DATUM_PLANES.length ? [{ type: "datum", name: DATUM_PLANES[target.id - 1]! }] : [],
          )
        : [];
    return [...edges, ...faces, ...others];
  }
  const refs: AnyMeasureRef[] = [];
  for (const target of selection) {
    if (kind !== "comb" && target.kind === "face") {
      const name = names?.faces[target.id - 1];
      refs.push(name ? { type: "face", name, body: bodyOf(names!, "face", target.id) } : { type: "face", id: target.id });
    } else if (kind === "comb" && target.kind === "edge" && target.id >= WIRE_EDGE) {
      if (firstWireEdge !== null) refs.push({ type: "edge", id: target.id - WIRE_EDGE + firstWireEdge });
    } else if (kind === "comb" && target.kind === "edge") {
      const name = names?.edges[target.id - 1];
      refs.push(name ? { type: "edge", name, body: bodyOf(names!, "edge", target.id) } : { type: "edge", id: target.id });
    } else if (kind !== "comb" && names && (target.kind === "feature" || target.kind === "body")) {
      // A body, or the feature that made it, designates every face of it, as the Feature selection priority picks it.
      const bodies = names.bodies.filter((range, index) => (target.kind === "feature" ? range.feature === target.id : index === target.id - 1));
      for (const body of bodies) {
        for (let id = body.firstFace; id < body.firstFace + body.faceCount; id++) refs.push({ type: "face", name: names.faces[id - 1]!, body: body.name });
      }
    } else if (kind === "comb" && (target.kind === "curve" || (target.kind === "feature" && !names?.bodies.some((range) => range.feature === target.id)))) {
      refs.push({ type: "curve", id: target.id });
    }
  }
  return refs;
}

function bodyOf(names: EntityNames, kind: "face" | "edge", id: number): string | undefined {
  const body = names.bodies.find((range) => (kind === "face" ? id >= range.firstFace && id < range.firstFace + range.faceCount : id >= range.firstEdge && id < range.firstEdge + range.edgeCount));
  return body?.name;
}

