// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { FlatPatternCurve, FlatPatternInfo, Vec2 } from "../engine/types";
import type { Rgb } from "../theme";

export type FlatPatternKind = FlatPatternCurve["kind"];

/** How a kind of flat pattern curve is drawn in the graphics window: `colour` null keeps the colour of curves. */
export interface FlatPatternStyle {
  colour: Rgb | null;
  chain: boolean;
  thin: boolean;
}

/** The flat pattern display: centre lines chained, red up and blue down, tangent lines thin magenta, interior cutouts cyan. */
export const FLAT_PATTERN_STYLES: Record<FlatPatternKind, FlatPatternStyle> = {
  exterior: { colour: null, chain: false, thin: false },
  interiorCutout: { colour: [0, 190, 210], chain: false, thin: false },
  bendUpCentre: { colour: [225, 45, 45], chain: true, thin: true },
  bendDownCentre: { colour: [60, 110, 240], chain: true, thin: true },
  bendTangent: { colour: [215, 60, 215], chain: false, thin: true },
};

interface FeatureLike {
  id: number;
  type: string;
  suppressed: boolean;
  error: string;
  info: unknown;
}

/** The flat pattern a feature made, when it is a flat pattern that was built. */
export function flatPatternOf(feature: FeatureLike): FlatPatternInfo | null {
  if (feature.type !== "sheetFlatPattern" || feature.suppressed || feature.error !== "") return null;
  const info = (feature.info as { flatPattern?: FlatPatternInfo } | undefined)?.flatPattern;
  return info ?? null;
}

/** The flat patterns of a part, each a model view FLAT-PATTERN#n, in the order of the history. */
export function flatPatterns(features: readonly FeatureLike[]): (FlatPatternInfo & { feature: number })[] {
  return features.flatMap((feature) => {
    const info = flatPatternOf(feature);
    return info ? [{ ...info, feature: feature.id }] : [];
  });
}

/** The kind of the curve a flat pattern names `edge`: `exterior:...`, `interior<n>:...`, `bend<k>:centre`, `bend<k>:tangent1`. */
export function flatPatternKind(edge: string, info: Pick<FlatPatternInfo, "bends">): FlatPatternKind | null {
  if (edge.startsWith("exterior:")) return "exterior";
  if (/^interior\d+:/.test(edge)) return "interiorCutout";
  const bend = /^bend(\d+):(centre|tangent[12])/.exec(edge);
  if (!bend) return null;
  if (bend[2] !== "centre") return "bendTangent";
  const direction = info.bends.find((each) => each.sequence === Number(bend[1]))?.direction;
  return direction === "down" ? "bendDownCentre" : "bendUpCentre";
}

/** The box of a flat pattern in its own frame, in millimetres: an arc by its ends and the axis extremes it passes. */
export function flatPatternBounds(info: Pick<FlatPatternInfo, "curves">): { min: Vec2; max: Vec2 } {
  const min: Vec2 = [Infinity, Infinity];
  const max: Vec2 = [-Infinity, -Infinity];
  const take = (x: number, y: number) => {
    min[0] = Math.min(min[0], x);
    min[1] = Math.min(min[1], y);
    max[0] = Math.max(max[0], x);
    max[1] = Math.max(max[1], y);
  };
  for (const curve of info.curves) {
    if (curve.type === "arc") {
      const [cx, cy] = curve.center;
      const at = (degrees: number) => take(cx + curve.radius * Math.cos((degrees * Math.PI) / 180), cy + curve.radius * Math.sin((degrees * Math.PI) / 180));
      const sweep = curve.endAngle - curve.startAngle;
      const full = sweep >= 360 - 1e-9;
      if (!full) {
        at(curve.startAngle);
        at(curve.endAngle);
      }
      // Arcs turn counterclockwise from `startAngle`: an axis extreme counts when the arc passes it.
      for (const extreme of [0, 90, 180, 270]) {
        if (full || ((((extreme - curve.startAngle) % 360) + 360) % 360) <= sweep + 1e-9) at(extreme);
      }
    } else {
      for (const [x, y] of curve.points) take(x, y);
    }
  }
  return min[0] <= max[0] ? { min, max } : { min: [0, 0], max: [0, 0] };
}

/**
 * A polyline in space cut into the dashes of a chain line, as segment pairs: a long dash, a gap, a dot, a gap, the
 * cycle `cycle` long, starting and ending on a long dash where the length allows.
 */
export function chainSegments(polyline: Float32Array, cycle: number): Float32Array {
  // Long dash, gap, dot, gap: the even ones are drawn.
  const lengths = [0.7 * cycle, 0.1 * cycle, 0.05 * cycle, 0.15 * cycle];
  const coordinate = (k: number): number => polyline[k] ?? 0;
  const out: number[] = [];
  let phase = 0;
  let left = lengths[0] ?? cycle;
  for (let i = 0; i + 5 < polyline.length; i += 3) {
    const a = [coordinate(i), coordinate(i + 1), coordinate(i + 2)];
    const b = [coordinate(i + 3), coordinate(i + 4), coordinate(i + 5)];
    const along = (t: number) => a.map((value, k) => value + ((b[k] ?? value) - value) * t);
    const length = Math.hypot(...b.map((value, k) => value - (a[k] ?? value)));
    let at = 0;
    while (at < length) {
      const step = Math.min(left, length - at);
      if (phase % 2 === 0 && step > 0) out.push(...along(at / length), ...along((at + step) / length));
      at += step;
      left -= step;
      if (left <= 1e-12) {
        phase = (phase + 1) % lengths.length;
        left = lengths[phase] ?? cycle;
      }
    }
  }
  return new Float32Array(out);
}
