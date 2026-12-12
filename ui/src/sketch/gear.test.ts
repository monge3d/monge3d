// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Vec2 } from "../engine/types";
import { BASIC_RACK, curveEnd, curveStart, externalTeeth, fitTolerance, gearShape, inv, meshPlacement, placeGear, workingMesh, type GearCurve, type GearParams, type GearShape } from "./gear";
import type { SolveResult } from "../engine/types";
import { SketchEditor, type EditorHost } from "./editor";
import { Draft, openSketch, pointsOf, shownFinished, storeSketch, type StoredSketch } from "./model";
import { pointAt } from "./geometry";
import { findRelations } from "./relations";
import { byPoles, samples } from "./spline";
import { freePoints, seedsSketchPoints } from "../app/rules";

const gear = (patch: Partial<GearParams> = {}): GearParams => ({ type: "external", module: 2, teeth: 20, pressureAngle: 20, shift: 0, ...BASIC_RACK, backlash: 0, center: [0, 0], rotation: 0, bore: 0, ...patch });
const deg = (value: number) => (value * Math.PI) / 180;

function sampled(curve: GearCurve, count = 64): Vec2[] {
  if (curve.kind === "line") return [curve.a, curve.b];
  if (curve.kind === "spline") return samples(byPoles(curve.poles, false, 3)!, count);
  const sweep = (((curve.to - curve.from) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return Array.from({ length: count + 1 }, (_, k): Vec2 => {
    const a = curve.from + (sweep * k) / count;
    return [curve.center[0] + curve.radius * Math.cos(a), curve.center[1] + curve.radius * Math.sin(a)];
  });
}

const outline = (loop: GearCurve[], count = 64): Vec2[] => loop.flatMap((curve) => sampled(curve, count).slice(0, -1));

/** The points of `outline` within `reach` of `at`, sampling only the curves whose bounding box comes that near. */
function outlineNear(loop: GearCurve[], count: number, at: Vec2, reach: number): Vec2[] {
  const near = (p: Vec2) => Math.hypot(p[0] - at[0], p[1] - at[1]) < reach;
  const reachable = (curve: GearCurve) => {
    if (curve.kind !== "spline") return true;
    const xs = curve.poles.map((p) => p[0]);
    const ys = curve.poles.map((p) => p[1]);
    const dx = Math.max(Math.min(...xs) - at[0], 0, at[0] - Math.max(...xs));
    const dy = Math.max(Math.min(...ys) - at[1], 0, at[1] - Math.max(...ys));
    return Math.hypot(dx, dy) < reach;
  };
  return loop.flatMap((curve) => (reachable(curve) ? sampled(curve, count).slice(0, -1).filter(near) : []));
}
const shapeOf = (params: GearParams): GearShape => {
  const shape = gearShape(params);
  if (typeof shape === "string") throw new Error(shape);
  return shape;
};

function area(points: Vec2[]): number {
  let sum = 0;
  points.forEach((a, k) => {
    const b = points[(k + 1) % points.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  });
  return sum / 2;
}

function inside(polygon: Vec2[], [x, y]: Vec2): boolean {
  let odd = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [a, b] = [polygon[i]!, polygon[j]!];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
}

function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** The least distance between two outlines near a point, and whether a point of the second lies inside the first (or outside, `outer`). */
function gapNear(first: Vec2[], second: Vec2[], at: Vec2, reach: number, outer = false): { gap: number; overlap: boolean } {
  const near = (p: Vec2) => Math.hypot(p[0] - at[0], p[1] - at[1]) < reach;
  let gap = Infinity;
  const pairs = (from: Vec2[], to: Vec2[]) => {
    const points = from.filter(near);
    for (let k = 0; k < to.length; k++) {
      const [a, b] = [to[k]!, to[(k + 1) % to.length]!];
      if (!near(a) && !near(b)) continue;
      for (const p of points) gap = Math.min(gap, segmentDistance(p, a, b));
    }
  };
  pairs(second, first);
  pairs(first, second);
  const overlap = second.filter(near).some((p) => inside(first, p) !== outer);
  return { gap, overlap };
}

type Side = { points: Vec2[]; centre: Vec2; inner: number; internal: boolean };

/**
 * How far the points of each outline near the mesh lie inside the other's material, and the least
 * gap between them. A point is inside a loop when the segment from it to the loop's circle `inner`,
 * inside the loop, crosses the loop an even number of times; an internal gear's material lies outside its loop.
 */
function mesh(a: Side, b: Side, tested: (p: Vec2) => boolean): { depth: number; gap: number } {
  // A uniform grid of the segments keeps both queries exact while visiting only nearby segments.
  // The chords across filtered-out stretches are few and long: `nearest` scans them all, `crossings` skips them.
  const indexOf = (points: Vec2[]) => {
    const cell = 0.05;
    const cells = new Map<number, number[]>();
    const chords: number[] = [];
    const key = (i: number, j: number) => i * 1048576 + j;
    for (let k = 0; k + 1 < points.length; k++) {
      const [c, d] = [points[k]!, points[k + 1]!];
      if (Math.hypot(c[0] - d[0], c[1] - d[1]) > 1) {
        chords.push(k);
        continue;
      }
      for (let i = Math.floor(Math.min(c[0], d[0]) / cell); i <= Math.floor(Math.max(c[0], d[0]) / cell); i++)
        for (let j = Math.floor(Math.min(c[1], d[1]) / cell); j <= Math.floor(Math.max(c[1], d[1]) / cell); j++) {
          const list = cells.get(key(i, j));
          if (list) list.push(k);
          else cells.set(key(i, j), [k]);
        }
    }
    const seen = new Int32Array(points.length);
    let stamp = 0;
    const visit = (i0: number, i1: number, j0: number, j1: number, each: (k: number) => void) => {
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++)
          for (const k of cells.get(key(i, j)) ?? []) {
            if (seen[k] === stamp) continue;
            seen[k] = stamp;
            each(k);
          }
    };
    const side = (o: Vec2, q: Vec2, r: Vec2) => (q[0] - o[0]) * (r[1] - o[1]) - (q[1] - o[1]) * (r[0] - o[0]);
    const crossings = (centre: Vec2, inner: number, p: Vec2) => {
      const length = Math.hypot(p[0] - centre[0], p[1] - centre[1]);
      const end: Vec2 = [centre[0] + ((p[0] - centre[0]) * inner) / length, centre[1] + ((p[1] - centre[1]) * inner) / length];
      let count = 0;
      stamp++;
      // Samples half a cell apart: every cell the segment crosses is one of theirs or a neighbour.
      const steps = Math.max(1, Math.ceil(Math.hypot(end[0] - p[0], end[1] - p[1]) / (cell / 2)));
      const cross = (k: number) => {
        const [c, d] = [points[k]!, points[k + 1]!];
        if (side(p, end, c) * side(p, end, d) < 0 && side(c, d, p) * side(c, d, end) < 0) count++;
      };
      for (let s = 0; s <= steps; s++) {
        const [i, j] = [Math.floor((p[0] + ((end[0] - p[0]) * s) / steps) / cell), Math.floor((p[1] + ((end[1] - p[1]) * s) / steps) / cell)];
        visit(i - 1, i + 1, j - 1, j + 1, cross);
      }
      return count;
    };
    // Rings of cells about the point's own: past ring `r`, every unseen segment is at least `r * cell` away.
    const nearest = (p: Vec2) => {
      const [pi, pj] = [Math.floor(p[0] / cell), Math.floor(p[1] / cell)];
      let best = Infinity;
      stamp++;
      const take = (k: number) => (best = Math.min(best, segmentDistance(p, points[k]!, points[k + 1]!)));
      chords.forEach(take);
      for (let r = 0; !(best <= (r - 1) * cell) && cells.size > 0 && r * cell < 1e4; r++) {
        visit(pi - r, pi + r, pj - r, pj - r, take);
        visit(pi - r, pi + r, pj + r, pj + r, take);
        visit(pi - r, pi - r, pj - r + 1, pj + r - 1, take);
        visit(pi + r, pi + r, pj - r + 1, pj + r - 1, take);
      }
      return best;
    };
    return { crossings, nearest };
  };
  let [depth, gap] = [0, Infinity];
  for (const [from, to] of [[b, a], [a, b]] as const) {
    const index = indexOf(to.points);
    for (const p of from.points.filter(tested)) {
      const distance = index.nearest(p);
      gap = Math.min(gap, distance);
      if ((index.crossings(to.centre, to.inner, p) % 2 === 0) !== to.internal) depth = Math.max(depth, distance);
    }
  }
  return { depth, gap };
}

/** The polar angle where an outline's piece crosses the radius `R`. */
function angleAt(points: Vec2[], R: number): number {
  for (let k = 1; k < points.length; k++) {
    const [a, b] = [points[k - 1]!, points[k]!];
    const [ra, rb] = [Math.hypot(...a), Math.hypot(...b)];
    if ((ra - R) * (rb - R) <= 0) {
      const t = (R - ra) / (rb - ra);
      return Math.atan2(a[1] + t * (b[1] - a[1]), a[0] + t * (b[0] - a[0]));
    }
  }
  return NaN;
}

describe("gear profiles", () => {
  it("fit the flanks to the involute and the fillet to the generated trochoid, joined on the involute", () => {
    const params = gear({ shift: 0.2 });
    const teeth = externalTeeth(params);
    if (typeof teeth === "string") throw new Error(teeth);
    const [fillet, flank] = teeth.loop.filter((curve) => curve.kind === "spline") as Extract<GearCurve, { kind: "spline" }>[];
    const { rb, halfAngle } = teeth.geometry;
    const tolerance = fitTolerance(params.module);
    let worst = 0;
    for (const p of samples(byPoles(flank!.poles, false, 3)!, 200)) {
      const R = Math.hypot(...p);
      // The distance along the circle of radius R, projected on the involute's normal there.
      worst = Math.max(worst, Math.abs(R * (Math.atan2(p[1], p[0]) + halfAngle(R))) * (rb / R));
    }
    expect(worst).toBeLessThan(tolerance);
    expect(flank!.poles.length).toBeLessThan(12);
    const join = fillet!.poles.at(-1)!;
    expect(Math.hypot(join[0] - flank!.poles[0]![0], join[1] - flank!.poles[0]![1])).toBeLessThan(1e-9);
    const R = Math.hypot(...join);
    expect(R).toBeGreaterThan(rb);
    expect(Math.abs(Math.atan2(join[1], join[0]) + halfAngle(R)) * R).toBeLessThan(1e-9);
    // Tangent where the fillet meets the flank.
    const [a, b] = [fillet!.poles.at(-2)!, flank!.poles[1]!];
    const cross = (a[0] - join[0]) * (b[1] - join[1]) - (a[1] - join[1]) * (b[0] - join[0]);
    expect(Math.abs(cross) / (Math.hypot(a[0] - join[0], a[1] - join[1]) * Math.hypot(b[0] - join[0], b[1] - join[1]))).toBeLessThan(1e-6);
    // The fillet starts on the root circle.
    expect(Math.hypot(...fillet!.poles[0]!)).toBeCloseTo(20 - (1.25 - 0.2) * 2, 9);
  });

  it("make the tooth m (pi/2 + 2 x tan alpha) thick at the reference circle, less the backlash", () => {
    for (const [shift, backlash, angle, fillet] of [[0, 0, 20, 0.38], [0.3, 0.1, 20, 0.38], [-0.2, 0.05, 25, 0.25], [0.4, 0, 14.5, 0.38]] as const) {
      const params = gear({ module: 3, teeth: 32, shift, backlash, pressureAngle: angle, fillet });
      const shape = shapeOf(params);
      const loop = shape.loops[0]!;
      const r = (params.module * params.teeth) / 2;
      const flanks = loop.filter((curve) => curve.kind === "spline");
      const lower = angleAt(sampled(flanks[1]!), r);
      const upper = angleAt(sampled(flanks[2]!), r);
      expect(Math.abs((upper - lower) * r - (params.module * (Math.PI / 2 + 2 * shift * Math.tan(deg(angle))) - backlash))).toBeLessThan(1e-3);
    }
  });

  it("close one loop of six curves a tooth, with the bore inside and an area between the root and tip discs", () => {
    const params = gear({ bore: 12 });
    const shape = shapeOf(params);
    expect(shape.loops).toHaveLength(1);
    const loop = shape.loops[0]!;
    expect(loop).toHaveLength(6 * params.teeth);
    loop.forEach((curve, k) => {
      const [end, next] = [curveEnd(curve), curveStart(loop[(k + 1) % loop.length]!)];
      expect(Math.hypot(end[0] - next[0], end[1] - next[1])).toBeLessThan(1e-9);
    });
    expect(shape.circles.map((circle) => [circle.radius, circle.construction])).toEqual([[6, false], [20, true], [20 * Math.cos(deg(20)), true], [22, true], [17.5, true]]);
    const enclosed = area(outline(loop));
    expect(enclosed).toBeGreaterThan(Math.PI * 17.5 ** 2);
    expect(enclosed).toBeLessThan(Math.PI * 22 ** 2);
    // An extrusion 10 deep of the toothed disc less its bore.
    const volume = (enclosed - Math.PI * 36) * 10;
    expect(Math.abs(volume / ((Math.PI * 400 - Math.PI * 36) * 10) - 1)).toBeLessThan(0.03);
  });

  it("cut fewer teeth than the undercut limit where the rounding crosses the involute", () => {
    for (const [teeth, shift] of [[12, 0], [10, 0.3]] as const) expect(typeof gearShape(gear({ teeth, shift }))).not.toBe("string");
    const pointed = gearShape(gear({ teeth: 8, shift: 1.2 }));
    expect(pointed).toBe("Profile Shift too large for the Dedendum");
  });

  it("make an internal gear of spaces shaped as teeth, inside a rim", () => {
    const params = gear({ type: "internal", teeth: 60, backlash: 0.1 });
    const shape = shapeOf(params);
    const points = outline(shape.loops[0]!);
    const radii = points.map((p) => Math.hypot(...p));
    expect(Math.min(...radii)).toBeCloseTo(60 - 2, 6);
    expect(Math.max(...radii)).toBeCloseTo(60 + 2.5, 6);
    expect(area(points)).toBeGreaterThan(Math.PI * 58 ** 2);
    expect(area(points)).toBeLessThan(Math.PI * 62.5 ** 2);
    expect(shape.circles[0]).toEqual({ radius: 62.5 + 2.25 * 2, construction: false });
    // The space at the reference circle: half a pitch, widened by the backlash.
    const flanks = shape.loops[0]!.filter((curve) => curve.kind === "spline");
    const width = (angleAt(sampled(flanks[1]!), 60) - angleAt(sampled(flanks[0]!), 60)) * 60;
    expect(Math.abs(width - (Math.PI + 0.1))).toBeLessThan(1e-3);
  });

  it("make a rack of straight teeth on its pitch line", () => {
    const params = gear({ type: "rack", teeth: 5, backlash: 0.2 });
    const shape = shapeOf(params);
    const points = outline(shape.loops[0]!);
    const ys = points.map((p) => p[1]);
    expect(Math.max(...ys)).toBeCloseTo(2, 9);
    expect(Math.min(...ys)).toBeCloseTo(-2.5 - 4.5, 9);
    expect(shape.pitchLine).toEqual([[-5 * Math.PI, 0], [5 * Math.PI, 0]]);
    const tips = shape.loops[0]!.filter((curve) => curve.kind === "line" && Math.abs(curve.a[1] - 2) < 1e-9 && Math.abs(curve.b[1] - 2) < 1e-9);
    expect(tips).toHaveLength(5);
    // Each tooth is pi m / 2 less the backlash thick on the pitch line.
    const crossings = points.flatMap((p, k) => {
      const q = points[(k + 1) % points.length]!;
      return Math.sign(p[1]) !== Math.sign(q[1]) ? [p[0] + ((q[0] - p[0]) * -p[1]) / (q[1] - p[1])] : [];
    });
    crossings.sort((a, b) => a - b);
    expect(crossings).toHaveLength(10);
    expect(crossings[1]! - crossings[0]!).toBeCloseTo(Math.PI - 0.2, 9);
    expect(crossings[2]! - crossings[0]!).toBeCloseTo(2 * Math.PI, 9);
  });

  it("place gears to mesh at the working centre distance, without interference and within the backlash", { timeout: 60000 }, () => {
    const cases: [GearParams, Pick<GearParams, "type" | "teeth" | "shift">, number][] = [
      [gear({ backlash: 0.1, rotation: 7 }), { type: "external", teeth: 31, shift: 0 }, 30],
      [gear({ teeth: 12, shift: 0.6, backlash: 0.1, module: 3 }), { type: "external", teeth: 24, shift: 0.36 }, -50],
      [gear({ teeth: 18, backlash: 0.1, rotation: 3 }), { type: "internal", teeth: 60, shift: 0 }, 100],
    ];
    for (const [first, second, angle] of cases) {
      const placed = meshPlacement(first, second, angle);
      if (typeof placed === "string") throw new Error(placed);
      const other: GearParams = { ...first, ...second, backlash: 0, ...placed };
      const a = outline(shapeOf(first).loops[0]!);
      const b = outline(shapeOf(other).loops[0]!);
      const r1 = (first.module * first.teeth) / 2;
      const pitchPoint: Vec2 = [first.center[0] + r1 * Math.cos(deg(angle)), first.center[1] + r1 * Math.sin(deg(angle))];
      const { gap, overlap } = gapNear(a, b, pitchPoint, 4 * first.module);
      expect(overlap).toBe(false);
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThan(first.backlash + 1e-3);
      if (second.type === "internal") {
        const { overlap: out } = gapNear(b, a, pitchPoint, 4 * first.module, true);
        expect(out).toBe(false);
      }
    }
  });

  it("mesh without backlash touching along the line of action, the outlines never crossing", { timeout: 60000 }, () => {
    const cases: [Partial<GearParams>, Pick<GearParams, "type" | "teeth" | "shift">, number][] = [
      [{ teeth: 18 }, { type: "external", teeth: 27, shift: 0 }, 0],
      [{ teeth: 12, shift: 0.6, module: 3 }, { type: "external", teeth: 24, shift: 0.36 }, -50],
      [{ teeth: 15, shift: 0.3, module: 1.5 }, { type: "external", teeth: 40, shift: -0.1 }, 37],
    ];
    const faults: string[] = [];
    for (const [patch, second, angle] of cases) {
      const base = gear({ backlash: 0, ...patch });
      // Three phases across one pitch of the first gear.
      for (const phase of [0, 1 / 3, 2 / 3]) {
        const first = { ...base, rotation: (phase * 360) / base.teeth };
        const placed = meshPlacement(first, second, angle);
        if (typeof placed === "string") throw new Error(placed);
        const other: GearParams = { ...first, ...second, ...placed };
        const r1 = (first.module * first.teeth) / 2;
        const pitchPoint: Vec2 = [r1 * Math.cos(deg(angle)), r1 * Math.sin(deg(angle))];
        const near = (reach: number) => (p: Vec2) => Math.hypot(p[0] - pitchPoint[0], p[1] - pitchPoint[1]) < reach * first.module;
        const side = (params: GearParams): Side => {
          const r = (params.module * params.teeth) / 2;
          const internal = params.type === "internal";
          const inner = internal ? r - (params.addendum + params.shift + 0.1) * params.module : r - (params.dedendum - params.shift + 0.1) * params.module;
          return { points: outlineNear(shapeOf(params).loops[0]!, 200, pitchPoint, 4 * first.module), centre: params.center, inner, internal };
        };
        const contact = mesh(side(first), side(other), near(2));
        const tag = `z ${first.teeth}/${second.teeth} phase ${phase.toFixed(2)}`;
        if (contact.depth > 0) faults.push(`${tag}: crossed by ${contact.depth.toExponential(2)}`);
        if (!(contact.gap < 2 * fitTolerance(first.module) + 1e-4)) faults.push(`${tag}: gap ${contact.gap.toExponential(2)}`);
      }
    }
    expect(faults).toEqual([]);
  });

  it("find the working pressure angle where the teeth at the working circles fill the working pitch", () => {
    const [m, z1, z2, x1, x2] = [3, 12, 24, 0.6, 0.36];
    const working = workingMesh({ type: "external", module: m, teeth: z1, pressureAngle: 20, shift: x1 }, { type: "external", teeth: z2, shift: x2 });
    if (typeof working === "string") throw new Error(working);
    const alpha = deg(20);
    const thickness = (z: number, x: number) => {
      const r = (m * z) / 2;
      const rw = (r * Math.cos(alpha)) / Math.cos(working.angle);
      return 2 * rw * ((m * (Math.PI / 2 + 2 * x * Math.tan(alpha))) / (2 * r) + inv(alpha) - inv(working.angle));
    };
    const rw1 = ((m * z1) / 2) * (Math.cos(alpha) / Math.cos(working.angle));
    expect(thickness(z1, x1) + thickness(z2, x2)).toBeCloseTo((2 * Math.PI * rw1) / z1, 9);
    expect(working.distance).toBeCloseTo(rw1 * (1 + z2 / z1), 9);
    expect(working.distance).toBeGreaterThan((m * (z1 + z2)) / 2);
  });
});

describe("gears in a sketch", () => {
  it("are fixed curves sharing their ends, with a driving pitch diameter, kept whole and renumbered alike", () => {
    const draft = new Draft(openSketch(undefined));
    const placed = placeGear(draft, gear({ teeth: 10, shift: 0.5, center: [5, 5], bore: 6 }));
    if (typeof placed === "string") throw new Error(placed);
    const data = draft.data;
    const points = data.entities.filter((entity) => entity.type === "point" && placed.entities.includes(entity.id));
    const fixed = new Set(data.constraints.filter((constraint) => constraint.type === "fixed" && constraint.gear === placed.id).map((constraint) => constraint.refs[0]));
    expect(points.every((one) => fixed.has(one.id))).toBe(true);
    const pitch = data.constraints.find((constraint) => constraint.id === placed.pitch)!;
    expect(pitch).toMatchObject({ type: "diameter", value: 20 });
    const splines = data.entities.filter((entity) => entity.type === "spline" && placed.entities.includes(entity.id));
    expect(splines).toHaveLength(40);
    // Each end of a spline is the end of one other curve.
    const users = (point: number) => data.entities.filter((entity) => entity.type !== "point" && pointsOf(entity).includes(point)).length;
    expect(splines.every((spline) => users(spline.points![0]!) === 2 && users(spline.points!.at(-1)!) === 2)).toBe(true);

    // Finished, the sketch shows the bore and the teeth, not the pitch, base, tip and root circles.
    const circles = data.entities.filter((entity) => entity.type === "circle" && shownFinished(data, entity));
    expect(circles.map((circle) => circle.radius)).toEqual([3]);
    expect(data.entities.filter((entity) => entity.type === "circle" && entity.construction)).toHaveLength(4);
    expect(data.entities.some((entity) => entity.type === "line" && entity.construction && shownFinished(data, entity))).toBe(false);

    const again = placeGear(draft, { ...placed.params, rotation: 9 }, placed);
    if (typeof again === "string") throw new Error(again);
    expect(again.entities).toEqual(placed.entities);
    expect(again.pitch).toBe(placed.pitch);
    expect(draft.data.gears).toHaveLength(1);
    const bigger = placeGear(draft, { ...again.params, teeth: 11 }, again);
    if (typeof bigger === "string") throw new Error(bigger);
    expect(bigger.entities).not.toEqual(placed.entities);

    draft.remove([bigger.entities.find((one) => draft.data.entities.find((entity) => entity.id === one)?.type === "spline")!]);
    expect(draft.data.gears ?? []).toHaveLength(0);
    expect(draft.data.entities.filter((entity) => bigger.entities.includes(entity.id))).toHaveLength(0);
    expect(draft.data.constraints.filter((constraint) => constraint.gear !== undefined)).toHaveLength(0);
  });
});

describe("the gear in the editor", () => {
  const plane = { type: "datum", name: "XY" } as const;

  function editorWithGear() {
    const draft = new Draft(openSketch(undefined));
    const placed = placeGear(draft, gear({ teeth: 18 }));
    if (typeof placed === "string") throw new Error(placed);
    const host: EditorHost = {
      solve: async (sketch): Promise<SolveResult> => ({ sketch: { entities: sketch.entities, constraints: sketch.constraints }, solved: true, dof: 0, failed: [], redundant: [] }),
      unitsPerPixel: () => 0.1,
      changed: () => {},
    };
    const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
    const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
    return { editor, placed };
  }

  it("leaves no free point for Hole: its helper points on the circles are construction", () => {
    const draft = new Draft(openSketch(undefined));
    const group = placeGear(draft, gear({ teeth: 18, bore: 6 }));
    if (typeof group === "string") throw new Error(group);
    const points = draft.data.entities.filter((entity) => entity.type === "point");
    const helpers = draft.data.constraints.filter((constraint) => constraint.type === "pointOnCircle").map((constraint) => points.find((p) => p.id === constraint.refs[0])!);
    expect(helpers).toHaveLength(4);
    expect(helpers.every((p) => p.construction === true)).toBe(true);
    expect(freePoints(draft.data.entities)).toEqual([]);
  });

  it("reopens its dialog with its values on a double-click", () => {
    const { editor, placed } = editorWithGear();
    const point = placed.entities.find((id) => editor.current.data.entities.find((entity) => entity.id === id)?.type === "point")!;
    editor.pointer("double", pointAt(editor.current.data.entities, point), { shift: false, ctrl: false, alt: false });
    expect(editor.current.tool).toBe("gear");
    expect(editor.current.options).toMatchObject({ gearType: "external", gearTeeth: "18", gearModule: "2", gearPressureAngle: "20" });
  });

  it("takes its module from the pitch dimension", () => {
    const { editor, placed } = editorWithGear();
    editor.setDimensionValue(placed.pitch!, "45");
    const after = editor.current.data.gears![0]!;
    expect(after.params.module).toBeCloseTo(2.5, 12);
    expect(after.params.teeth).toBe(18);
    expect(after.pitch).toBe(placed.pitch);
    expect(editor.current.data.constraints.find((constraint) => constraint.id === placed.pitch)?.value).toBe(45);
  });

  it("look for relations among a meshed pair in a moment", () => {
    const draft = new Draft(openSketch(undefined));
    const first = placeGear(draft, gear({ teeth: 18 }));
    if (typeof first === "string") throw new Error(first);
    const mesh = meshPlacement(first.params, { type: "external", teeth: 27, shift: 0 }, 0);
    if (typeof mesh === "string") throw new Error(mesh);
    const second = placeGear(draft, gear({ teeth: 27, ...mesh }));
    if (typeof second === "string") throw new Error(second);
    const began = performance.now();
    const found = findRelations(draft.data);
    expect(performance.now() - began).toBeLessThan(3000);
    expect(found).toEqual([]);
    draft.data.entities.push({ id: 90001, type: "point", x: 0, y: 0 });
    const loose = findRelations(draft.data);
    expect(loose.map((relation) => relation.type)).toContain("coincident");
    expect(loose.every((relation) => relation.refs.includes(90001))).toBe(true);

    const pitchCircle = draft.data.constraints.find((constraint) => constraint.id === first.pitch)!.refs[0]!;
    draft.data.entities.push({ id: 90002, type: "point", x: -5, y: 18 }, { id: 90003, type: "point", x: 5, y: 18 }, { id: 90004, type: "line", p1: 90002, p2: 90003 });
    const touching = findRelations(draft.data);
    expect(touching.some((relation) => relation.type === "tangent" && relation.refs.includes(90004) && relation.refs.includes(pitchCircle))).toBe(true);
  });

  it("reopened, a pair of gears still shows no relation of its own", () => {
    const draft = new Draft(openSketch(undefined));
    const first = placeGear(draft, gear({ teeth: 18 }));
    if (typeof first === "string") throw new Error(first);
    const mesh = meshPlacement(first.params, { type: "external", teeth: 27, shift: 0 }, 0);
    if (typeof mesh === "string") throw new Error(mesh);
    if (typeof placeGear(draft, gear({ teeth: 27, ...mesh })) === "string") throw new Error("second gear");
    const reopened = openSketch(structuredClone(storeSketch(draft.data)) as StoredSketch);
    expect(reopened.gears?.length).toBe(2);
    expect(findRelations(reopened)).toEqual([]);
  });
});

describe("the points of a gear's sketch for a hole", () => {
  const draft = new Draft(openSketch(undefined));
  const placed = placeGear(draft, gear({ teeth: 18 }));
  if (typeof placed === "string") throw new Error(placed);
  const { entities } = draft.data;
  const poles = new Set(entities.flatMap((entity) => (entity.type === "spline" ? (entity.points ?? []) : [])));

  it("counts no point of a tooth flank as free, as the engine does", () => {
    expect(poles.size).toBeGreaterThan(18 * 2);
    expect(freePoints(entities).filter((id) => poles.has(id))).toEqual([]);
    expect(freePoints(entities)).toEqual([]);
  });

  it("takes the centre or a pole alone under All Points of Sketch", () => {
    expect(seedsSketchPoints(entities, placed.center)).toBe(false);
    expect(seedsSketchPoints(entities, [...poles][0]!)).toBe(false);
  });
});
