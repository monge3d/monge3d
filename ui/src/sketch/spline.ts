// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchConstraint, SketchEntity, Vec2 } from "../engine/types";
import { pointAt } from "./geometry";

// The engine builds the profile of a spline with the same construction (`sketch::splineShape`):
// the two must stay the same, or what is drawn would differ from what is extruded.

/** A spline of a sketch as a B-spline: clamped unless periodic. */
export interface SplineShape {
  degree: number;
  periodic: boolean;
  poles: Vec2[];
  knots: number[];
  multiplicities: number[];
}

const minus = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const norm = (a: Vec2) => Math.hypot(a[0], a[1]);

export function solveDense(a: number[][], b: Vec2[]): Vec2[] | null {
  const n = b.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row;
    if (Math.abs(a[pivot]![col]!) < 1e-300) return null;
    [a[pivot], a[col]] = [a[col]!, a[pivot]!];
    [b[pivot], b[col]] = [b[col]!, b[pivot]!];
    for (let row = col + 1; row < n; row++) {
      const factor = a[row]![col]! / a[col]![col]!;
      if (factor === 0) continue;
      for (let k = col; k < n; k++) a[row]![k]! -= factor * a[col]![k]!;
      b[row] = [b[row]![0] - factor * b[col]![0], b[row]![1] - factor * b[col]![1]];
    }
  }
  const x: Vec2[] = new Array(n);
  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row]!;
    for (let k = row + 1; k < n; k++) sum = [sum[0] - a[row]![k]! * x[k]![0], sum[1] - a[row]![k]! * x[k]![1]];
    x[row] = [sum[0] / a[row]![row]!, sum[1] / a[row]![row]!];
  }
  return x;
}

/** The C2 cubic through the points, parameterised by chord length, natural at an end given no tangent. */
export function throughPoints(at: Vec2[], closed: boolean, start?: Vec2, end?: Vec2): SplineShape | null {
  const n = at.length;
  if (n < (closed ? 3 : 2)) return null;
  const segments = closed ? n : n - 1;
  const h = Array.from({ length: segments }, (_, i) => norm(minus(at[(i + 1) % n]!, at[i]!)));
  if (h.some((length) => length < 1e-9)) return null;
  const a = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const b: Vec2[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const first = !closed && i === 0;
    const last = !closed && i === n - 1;
    if ((first && start) || (last && end)) {
      a[i]![i] = 1;
      b[i] = first ? start! : end!;
    } else if (first) {
      a[i]![0] = 2;
      a[i]![1] = 1;
      const d = minus(at[1]!, at[0]!);
      b[i] = [(3 * d[0]) / h[0]!, (3 * d[1]) / h[0]!];
    } else if (last) {
      a[i]![n - 2] = 1;
      a[i]![n - 1] = 2;
      const d = minus(at[n - 1]!, at[n - 2]!);
      b[i] = [(3 * d[0]) / h[n - 2]!, (3 * d[1]) / h[n - 2]!];
    } else {
      const before = (i + n - 1) % n;
      const after = (i + 1) % n;
      const [hb, ha] = [h[before]!, h[i]!];
      a[i]![before]! += ha;
      a[i]![i]! += 2 * (hb + ha);
      a[i]![after]! += hb;
      const db = minus(at[i]!, at[before]!);
      const da = minus(at[after]!, at[i]!);
      b[i] = [3 * ((ha * db[0]) / hb + (hb * da[0]) / ha), 3 * ((ha * db[1]) / hb + (hb * da[1]) / ha)];
    }
  }
  const d = solveDense(a, b);
  if (!d) return null;
  const shape: SplineShape = { degree: 3, periodic: false, poles: [at[0]!], knots: [0], multiplicities: [4] };
  let u = 0;
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % n;
    const third = h[i]! / 3;
    shape.poles.push([at[i]![0] + d[i]![0] * third, at[i]![1] + d[i]![1] * third], [at[j]![0] - d[j]![0] * third, at[j]![1] - d[j]![1] * third], at[j]!);
    u += h[i]!;
    shape.knots.push(u);
    shape.multiplicities.push(i + 1 === segments ? 4 : 3);
  }
  return shape;
}

function byKnots(at: Vec2[], degree: number, knots: number[]): SplineShape | null {
  if (degree < 1 || at.length <= degree || knots.length !== at.length + degree + 1) return null;
  const distinct = [...new Set(knots)];
  return { degree, periodic: false, poles: at, knots: distinct, multiplicities: distinct.map((knot) => knots.filter((k) => k === knot).length) };
}

export function byPoles(at: Vec2[], closed: boolean, degree: number): SplineShape | null {
  const n = at.length;
  if (n < (closed ? 3 : 2)) return null;
  const p = Math.min(Math.max(degree, 1), n - 1);
  if (closed) return { degree: p, periodic: true, poles: at, knots: Array.from({ length: n + 1 }, (_, k) => k), multiplicities: new Array<number>(n + 1).fill(1) };
  const spans = n - p;
  return {
    degree: p,
    periodic: false,
    poles: at,
    knots: Array.from({ length: spans + 1 }, (_, k) => k),
    multiplicities: Array.from({ length: spans + 1 }, (_, k) => (k === 0 || k === spans ? p + 1 : 1)),
  };
}

/** The unit direction of the curve an end is tangent to, at the end: along a line from its first point, counter-clockwise around a round. */
export function curveDirection(entities: SketchEntity[], curve: SketchEntity | undefined, end: Vec2): Vec2 | undefined {
  let along: Vec2;
  if (curve?.type === "line") along = minus(pointAt(entities, curve.p2), pointAt(entities, curve.p1));
  else if (curve?.type === "circle" || curve?.type === "arc") {
    const spoke = minus(end, pointAt(entities, curve.center));
    along = [-spoke[1], spoke[0]];
  } else return undefined;
  const length = norm(along);
  return length < 1e-12 ? undefined : [along[0] / length, along[1] / length];
}

/**
 * The sense a new end tangency keeps: 1 when the curve's own direction at the end points towards
 * the next point of the spline. It is stored, since read again at every solve it would flip as
 * soon as that point crossed the normal of the curve.
 */
export function tangentSense(entities: SketchEntity[], spline: SketchEntity, curve: SketchEntity, atStart: boolean): 1 | -1 {
  const at = (spline.points ?? []).map((id) => pointAt(entities, id));
  if (at.length < 2) return 1;
  const [end, towards] = atStart ? [at[0]!, at[1]!] : [at.at(-1)!, at.at(-2)!];
  const along = curveDirection(entities, curve, end);
  const chord = minus(towards, end);
  return along && along[0] * chord[0] + along[1] * chord[1] < 0 ? -1 : 1;
}

/**
 * The curve of a spline entity. The axes of the sketch are lines of `entities` here, so a
 * tangency to one is read like any other.
 */
export function splineShape(entities: SketchEntity[], spline: SketchEntity, constraints: SketchConstraint[] = []): SplineShape | null {
  const at = (spline.points ?? []).map((id) => pointAt(entities, id));
  if (spline.poles && spline.knots) return byKnots(at, spline.degree ?? 3, spline.knots);
  if (spline.poles) return byPoles(at, Boolean(spline.closed), spline.degree ?? 3);
  let start: Vec2 | undefined;
  let end: Vec2 | undefined;
  for (const constraint of constraints) {
    if (constraint.type !== "splineTangent" || constraint.refs[0] !== spline.id || at.length < 2 || spline.closed) continue;
    const atStart = constraint.ends === "start";
    const curve = entities.find((entity) => entity.id === constraint.refs[1]);
    const along = curveDirection(entities, curve, atStart ? at[0]! : at.at(-1)!);
    if (!along) continue;
    const sense = constraint.sector?.[0] ?? 1;
    const direction: Vec2 = [sense * along[0], sense * along[1]];
    if (atStart) start = direction;
    else end = [-direction[0], -direction[1]];
  }
  return throughPoints(at, Boolean(spline.closed), start, end);
}

/** De Boor's evaluation of a B-spline over its full knot vector, expanded. */
function evaluate(degree: number, poles: Vec2[], knots: number[], u: number): Vec2 {
  let span = degree;
  while (span < poles.length - 1 && knots[span + 1]! <= u) span++;
  const d = Array.from({ length: degree + 1 }, (_, j) => poles[span - degree + j]!);
  for (let r = 1; r <= degree; r++) {
    for (let j = degree; j >= r; j--) {
      const i = span - degree + j;
      const width = knots[i + degree - r + 1]! - knots[i]!;
      const alpha = width > 0 ? (u - knots[i]!) / width : 0;
      d[j] = [(1 - alpha) * d[j - 1]![0] + alpha * d[j]![0], (1 - alpha) * d[j - 1]![1] + alpha * d[j]![1]];
    }
  }
  return d[degree]!;
}

/** The spline as a polyline, `perSpan` steps for each span between knots. */
export function samples(shape: SplineShape, perSpan = 24): Vec2[] {
  const { degree, periodic } = shape;
  let poles = shape.poles;
  let knots: number[] = shape.knots.flatMap((knot, k) => new Array<number>(shape.multiplicities[k]!).fill(knot));
  if (periodic) {
    // Uniform periodic: the poles wrapped by the degree, with unit knot spacing.
    const n = poles.length;
    poles = [...poles, ...poles.slice(0, degree)];
    knots = Array.from({ length: n + 2 * degree + 1 }, (_, k) => k);
  }
  const from = knots[degree]!;
  const to = knots[poles.length]!;
  const spans = periodic ? shape.poles.length : shape.knots.length - 1;
  const steps = Math.max(1, spans * perSpan);
  return Array.from({ length: steps + 1 }, (_, k) => evaluate(degree, poles, knots, Math.min(from + ((to - from) * k) / steps, to - 1e-12 * Math.max(1, Math.abs(to)))));
}

/**
 * The polyline of a spline entity. One that cannot be built, two points in a row at one place, is
 * its control polygon when `fallback` holds, so that it can still be seen and picked; otherwise empty.
 */
export function splinePolyline(entities: SketchEntity[], spline: SketchEntity, constraints: SketchConstraint[] = [], fallback = true): Vec2[] {
  const shape = splineShape(entities, spline, constraints);
  if (!shape) {
    if (!fallback) return [];
    const at = (spline.points ?? []).map((id) => pointAt(entities, id));
    return spline.closed && at.length > 0 ? [...at, at[0]!] : at;
  }
  const points = samples(shape);
  // The ends are exactly the end points, which a profile joins to.
  if (!shape.periodic && points.length > 0) points[points.length - 1] = shape.poles.at(-1)!;
  return points;
}
