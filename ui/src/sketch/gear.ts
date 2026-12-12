// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchEntity, Vec2 } from "../engine/types";
import { add, angleOf, norm, perp, polar, scale, sub, unit } from "./geometry";
import type { Constraint, Draft, SketchData } from "./model";
import { solveDense } from "./spline";

// Spur gear profiles (decisions 263 and 272). ISO 21771:2007: d = m z, d_b = d cos(alpha),
// s = m (pi/2 + 2 x tan(alpha)), inv(a) = tan(a) - a, inv(alpha_w) = inv(alpha) + 2 tan(alpha) (x1 + x2) / (z1 + z2)
// (z2 negative for an internal gear), a = (d1 + d2) cos(alpha) / (2 cos(alpha_w)). ISO 53:1998 profile A:
// addendum 1 m, dedendum 1.25 m, root fillet 0.38 m, alpha 20 degrees. Litvin and Fuentes, Gear Geometry and
// Applied Theory, 2nd ed., 2004, chapter 6: the fillet is the envelope of the rack's rounded tip, its contact
// normal through the pitch point.

export type GearType = "external" | "internal" | "rack";

export interface GearParams {
  type: GearType;
  /** Millimetres. */
  module: number;
  teeth: number;
  /** Degrees. */
  pressureAngle: number;
  /** Profile shift coefficient: positive thickens the teeth, for an internal gear as for an external one. */
  shift: number;
  addendum: number;
  dedendum: number;
  /** Root fillet radius, as a coefficient of the module. */
  fillet: number;
  /** Thinning of each tooth at the reference circle, millimetres. */
  backlash: number;
  center: Vec2;
  /** Degrees: where the middle of the first tooth points, from the sketch's x; for a rack, the direction of its pitch line. */
  rotation: number;
  /** External: the bore diameter, 0 for none. Internal: the rim diameter, 0 for the root diameter plus twice the tooth depth. */
  bore: number;
}

/** A gear of a sketch: its values, and every entity and relation made for it. */
export interface GearGroup {
  id: number;
  params: GearParams;
  center: number;
  entities: number[];
  /** The driving dimension of the reference diameter. */
  pitch?: number;
}

/** ISO 53:1998 profile A. */
export const BASIC_RACK = { addendum: 1, dedendum: 1.25, fillet: 0.38 } as const;
export const PRESSURE_ANGLES = ["20", "14.5", "25"] as const;

/** A curve of a profile; an arc turns counter-clockwise from `from` to `to` unless `cw`. */
export type GearCurve = { kind: "arc"; center: Vec2; radius: number; from: number; to: number; cw?: boolean } | { kind: "line"; a: Vec2; b: Vec2 } | { kind: "spline"; poles: Vec2[] };

export interface GearShape {
  /** Closed chains, each curve ending where the next starts. */
  loops: GearCurve[][];
  /** Circles about the centre: the profile's own (bore, rim), then the construction ones. */
  circles: { radius: number; construction: boolean; pitch?: boolean }[];
  /** A rack's pitch line. */
  pitchLine?: [Vec2, Vec2];
}

export const inv = (a: number) => Math.tan(a) - a;

/** The angle whose involute function is `value`, by Newton's method. */
export function invInverse(value: number): number {
  let a = Math.min(Math.cbrt(3 * value), 1.4);
  for (let k = 0; k < 60; k++) {
    const step = (inv(a) - value) / (Math.tan(a) ** 2);
    a -= step;
    if (Math.abs(step) < 1e-15) break;
  }
  return a;
}

/** The fit tolerance of the flanks and fillets to their exact curves. */
export const fitTolerance = (module: number) => Math.min(1e-3, 1e-4 * module);

// The flanks are fitted within half the tolerance to a tooth thinned by that half along their
// normals (a normal offset d of an involute thins the tooth by 2 d / cos(alpha) at the reference
// circle): they lie inside the exact tooth, so a pair meshed without backlash touches, never crosses.
const flankTolerance = (module: number) => fitTolerance(module) / 2;

const degrees = (value: number) => (value * Math.PI) / 180;
const mirror = ([x, y]: Vec2): Vec2 => [x, -y];
const rotate = ([x, y]: Vec2, angle: number): Vec2 => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];

export function curveStart(curve: GearCurve): Vec2 {
  if (curve.kind === "arc") return polar(curve.center, curve.radius, curve.cw ? curve.to : curve.from);
  return curve.kind === "line" ? curve.a : curve.poles[0]!;
}

export function curveEnd(curve: GearCurve): Vec2 {
  if (curve.kind === "arc") return polar(curve.center, curve.radius, curve.cw ? curve.from : curve.to);
  return curve.kind === "line" ? curve.b : curve.poles[curve.poles.length - 1]!;
}

function basis(spans: number, u: number): number[] {
  // Clamped uniform cubic knots 0,0,0,0,1,...,spans,spans,spans,spans; Cox-de Boor.
  const knots = [0, 0, 0, ...Array.from({ length: spans + 1 }, (_, k) => k), spans, spans, spans];
  const n = spans + 3;
  const at = Math.min(Math.max(u, 0), spans);
  // At the last knot the last span is taken closed.
  let values: number[] = knots.slice(0, -1).map((k, i) => ((at >= spans ? i === n - 1 : at >= k && at < knots[i + 1]!) ? 1 : 0));
  for (let p = 1; p <= 3; p++) {
    values = values.slice(0, -1).map((value, i) => {
      const left = knots[i + p]! > knots[i]! ? ((at - knots[i]!) / (knots[i + p]! - knots[i]!)) * value : 0;
      const right = knots[i + p + 1]! > knots[i + 1]! ? ((knots[i + p + 1]! - at) / (knots[i + p + 1]! - knots[i + 1]!)) * values[i + 1]! : 0;
      return left + right;
    });
  }
  return values;
}

/** A point of the clamped uniform cubic B-spline with these poles, `u` from 0 to the number of spans. */
export function splinePoint(poles: Vec2[], u: number): Vec2 {
  const weights = basis(poles.length - 3, u);
  return poles.reduce<Vec2>((sum, pole, k) => add(sum, scale(pole, weights[k]!)), [0, 0]);
}

/**
 * The poles of a clamped uniform cubic B-spline close to `f` between `t0` and `t1`, its ends and end
 * tangents those of `f`: the inner poles by least squares, more of them until every point is within
 * `tolerance` of the point of `f` at the same parameter, a bound on the distance between the curves.
 */
export function fitCurve(f: (t: number) => Vec2, t0: number, t1: number, tolerance: number): Vec2[] {
  const h = 1e-6 * Math.abs(t1 - t0);
  const derivative = (t: number) => scale(sub(f(t + h), f(t - h)), 1 / (2 * h));
  let best: Vec2[] = [];
  for (let n = 4; n <= 40; n++) {
    const spans = n - 3;
    const along = (u: number) => t0 + ((t1 - t0) * u) / spans;
    const ends: [Vec2, Vec2, Vec2, Vec2] = [f(t0), add(f(t0), scale(derivative(t0), (t1 - t0) / (3 * spans))), sub(f(t1), scale(derivative(t1), (t1 - t0) / (3 * spans))), f(t1)];
    const poles: Vec2[] = [ends[0], ends[1], ...Array.from({ length: n - 4 }, (): Vec2 => [0, 0]), ends[2], ends[3]];
    if (n > 4) {
      const inner = n - 4;
      const normal = Array.from({ length: inner }, () => new Array<number>(inner).fill(0));
      const rhs: Vec2[] = Array.from({ length: inner }, (): Vec2 => [0, 0]);
      const samples = 12 * n;
      for (let i = 0; i <= samples; i++) {
        const u = (spans * i) / samples;
        const w = basis(spans, u);
        let target = f(along(u));
        for (const k of [0, 1, n - 2, n - 1]) target = sub(target, scale(poles[k]!, w[k]!));
        for (let a = 0; a < inner; a++) {
          rhs[a] = add(rhs[a]!, scale(target, w[a + 2]!));
          for (let b = 0; b < inner; b++) normal[a]![b]! += w[a + 2]! * w[b + 2]!;
        }
      }
      const solved = solveDense(normal, rhs);
      if (!solved) continue;
      solved.forEach((pole, k) => (poles[k + 2] = pole));
    }
    best = poles;
    let worst = 0;
    for (let i = 0; i <= 40 * spans; i++) {
      const u = i / 40;
      worst = Math.max(worst, norm(sub(splinePoint(poles, u), f(along(u)))));
    }
    if (worst <= tolerance) break;
  }
  return best;
}

/** The parts of a tooth, in its own frame: the tooth along +x, the gear centre at the origin. */
export interface ToothGeometry {
  r: number;
  rb: number;
  ra: number;
  rf: number;
  /** Half the angle of the tooth at radius `R` on the involute, for `R` at least `rb`. */
  halfAngle(R: number): number;
  /** The lower flank, by its roll angle from the base circle. */
  flank(t: number): Vec2;
}

function toothGeometry(p: GearParams, thickness: number, ra: number, rf: number): ToothGeometry {
  const alpha = degrees(p.pressureAngle);
  const r = (p.module * p.teeth) / 2;
  const rb = r * Math.cos(alpha);
  const base = thickness / (2 * r) + inv(alpha);
  const halfAngle = (R: number) => base - inv(Math.acos(Math.min(1, rb / R)));
  const flank = (t: number): Vec2 => {
    const R = rb * Math.sqrt(1 + t * t);
    const psi = base - (t - Math.atan(t));
    return [R * Math.cos(-psi), R * Math.sin(-psi)];
  };
  return { r, rb, ra, rf, halfAngle, flank };
}

const rollOf = (rb: number, R: number) => Math.sqrt(Math.max(0, (R / rb) ** 2 - 1));

/** The teeth of an external gear as one closed chain, about the origin, the first tooth along +x. */
export function externalTeeth(p: GearParams): { loop: GearCurve[]; geometry: ToothGeometry } | string {
  const alpha = degrees(p.pressureAngle);
  const m = p.module;
  const z = p.teeth;
  const r = (m * z) / 2;
  const tolerance = flankTolerance(m);
  const s = m * (Math.PI / 2 + 2 * p.shift * Math.tan(alpha)) - p.backlash - (2 * tolerance) / Math.cos(alpha);
  const g = toothGeometry(p, s, r + (p.addendum + p.shift) * m, r - (p.dedendum - p.shift) * m);
  const rho = p.fillet * m;
  // The rack cutter, in a frame on its rolling line (y up, away from the gear centre), the gear's
  // tooth centred on x = 0: the centre of its tip rounding, and the pitch point fixed in space.
  const yc = (p.shift - p.dedendum + p.fillet) * m;
  const xc = s / 2 + rho / Math.cos(alpha) - yc * Math.tan(alpha);
  if (yc >= 0) return "Profile Shift too large for the Dedendum";
  if (xc > (Math.PI * m) / 2 + 1e-9 * m) return "Root Fillet too large";
  if (!(g.halfAngle(g.ra) > 0)) return "Teeth pointed at the tip";
  if (g.rf <= 0) return "Dedendum too large";
  // The rack shifted by r phi while the gear turns clockwise by phi: the point of the rounding in
  // contact, its normal through the pitch point, seen from the gear and turned so the tooth lies along +x.
  const fillet = (phi: number): Vec2 => {
    const centre: Vec2 = [xc + r * phi, r + yc];
    const toward = unit(sub([0, r], centre));
    const [x, y] = rotate(sub(centre, scale(toward, rho)), phi);
    return [y, -x];
  };
  const phiRoot = -xc / r;
  const phiFlank = (-xc + yc / Math.tan(alpha)) / r;
  let phiJoin = phiFlank;
  let joinRadius = norm(fillet(phiFlank));
  // Undercut: the straight flank of the cutter reaches below the interference point and cuts
  // into the involute, by its rounding or by the end of its straight part, whose path then
  // follows the rounding's envelope; the profile changes to the involute where they cross.
  let trace: ((phi: number) => Vec2) | null = null;
  let phiTrace = phiFlank;
  if (yc - rho * Math.sin(alpha) < -r * Math.sin(alpha) ** 2) {
    const crossing = (curve: (phi: number) => Vec2, from: number, to: number): number | null => {
      const gap = (phi: number) => {
        const at = curve(phi);
        const R = norm(at);
        return R < g.rb ? null : angleOf([0, 0], at) + g.halfAngle(R);
      };
      let previous: [number, number] | null = null;
      for (let k = 0; k <= 2000; k++) {
        const phi = from + ((to - from) * k) / 2000;
        const value = gap(phi);
        if (value === null) continue;
        if (previous && Math.sign(value) !== Math.sign(previous[1])) {
          let [a, b] = [previous[0], phi];
          const sa = Math.sign(previous[1]);
          for (let n = 0; n < 80; n++) {
            const mid = (a + b) / 2;
            const there = gap(mid);
            if (there !== null && Math.sign(there) === sa) a = mid;
            else b = mid;
          }
          return (a + b) / 2;
        }
        previous = [phi, value];
      }
      return null;
    };
    const onFillet = crossing(fillet, phiFlank, phiRoot);
    if (onFillet !== null) {
      phiJoin = onFillet;
      joinRadius = norm(fillet(phiJoin));
    } else {
      const corner: Vec2 = [xc - rho * Math.cos(alpha), yc - rho * Math.sin(alpha)];
      const path = (phi: number): Vec2 => {
        const [x, y] = rotate([corner[0] + r * phi, r + corner[1]], phi);
        return [y, -x];
      };
      const onPath = crossing(path, phiFlank, phiFlank - 2);
      if (onPath === null) return "Teeth undercut: increase the Profile Shift";
      trace = path;
      phiTrace = onPath;
      joinRadius = norm(path(onPath));
    }
  }
  const lowerFillet = fitCurve(fillet, phiRoot, phiJoin, tolerance);
  const lowerTrace = trace ? [fitCurve(trace, phiFlank, phiTrace, tolerance)] : [];
  const lowerFlank = fitCurve(g.flank, rollOf(g.rb, joinRadius), rollOf(g.rb, g.ra), tolerance);
  const tip = g.halfAngle(g.ra);
  const land = xc / r;
  const pitch = (2 * Math.PI) / z;
  const loop: GearCurve[] = [];
  for (let k = 0; k < z; k++) {
    const turn = k * pitch;
    const at = (points: Vec2[]) => points.map((point) => rotate(point, turn));
    if (pitch - 2 * land > 1e-9) loop.push({ kind: "arc", center: [0, 0], radius: g.rf, from: turn - pitch + land, to: turn - land });
    loop.push({ kind: "spline", poles: at(lowerFillet) }, ...lowerTrace.map((poles): GearCurve => ({ kind: "spline", poles: at(poles) })), { kind: "spline", poles: at(lowerFlank) });
    loop.push({ kind: "arc", center: [0, 0], radius: g.ra, from: turn - tip, to: turn + tip });
    loop.push({ kind: "spline", poles: at(lowerFlank.map(mirror).reverse()) }, ...lowerTrace.map((poles): GearCurve => ({ kind: "spline", poles: at(poles.map(mirror).reverse()) })), { kind: "spline", poles: at(lowerFillet.map(mirror).reverse()) });
  }
  return { loop, geometry: g };
}

/**
 * The teeth of an internal gear: each space has the shape of the tooth of an external gear, its
 * flanks joined to the root circle by a round of the root fillet radius. The fillet of a gear cut
 * by a shaper depends on the cutter, which the dialog does not give: the round stands for it.
 */
export function internalTeeth(p: GearParams): { loop: GearCurve[]; geometry: ToothGeometry } | string {
  const alpha = degrees(p.pressureAngle);
  const m = p.module;
  const z = p.teeth;
  const r = (m * z) / 2;
  const tolerance = flankTolerance(m);
  const space = m * (Math.PI / 2 - 2 * p.shift * Math.tan(alpha)) + p.backlash + (2 * tolerance) / Math.cos(alpha);
  const tipRadius = r - (p.addendum + p.shift) * m;
  const g = toothGeometry(p, space, r + (p.dedendum - p.shift) * m, tipRadius);
  const rho = p.fillet * m;
  if (tipRadius <= 0) return "Addendum too large";
  if (!(g.halfAngle(g.ra) > 0)) return "Tooth spaces pointed at the root";
  const startRadius = Math.max(tipRadius, g.rb * 1.0001);
  const t0 = rollOf(g.rb, startRadius);
  const h = 1e-7;
  const tangent = (t: number) => unit(sub(g.flank(t + h), g.flank(t - h)));
  // The side of the flank inside the space: toward the middle of the space, along +x.
  const inward = (t: number): Vec2 => {
    const n = perp(tangent(t));
    const at = g.flank(t);
    return angleOf([0, 0], add(at, scale(n, 1e-6 * r))) > angleOf([0, 0], at) ? n : scale(n, -1);
  };
  const reach = (t: number) => norm(add(g.flank(t), scale(inward(t), rho))) - (g.ra - rho);
  const tEnd = rollOf(g.rb, g.ra);
  let [a, b] = [t0, tEnd];
  if (Math.sign(reach(a)) === Math.sign(reach(b))) return "Root Fillet too large";
  const sa = Math.sign(reach(a));
  for (let k = 0; k < 80; k++) {
    const mid = (a + b) / 2;
    if (Math.sign(reach(mid)) === sa) a = mid;
    else b = mid;
  }
  const tTouch = (a + b) / 2;
  const centre = add(g.flank(tTouch), scale(inward(tTouch), rho));
  const onRoot = scale(unit(centre), g.ra);
  const rootHalf = angleOf([0, 0], onRoot);
  if (rootHalf >= 0) return "Root Fillet too large";
  const flank = fitCurve(g.flank, t0, tTouch, tolerance);
  // Below the base circle the space continues along the flank's tangent down to the tip circle.
  let entry: Vec2 | null = null;
  if (startRadius > tipRadius) {
    const start = g.flank(t0);
    const along = tangent(t0);
    const b2 = start[0] * along[0] + start[1] * along[1];
    entry = sub(start, scale(along, b2 - Math.sqrt(b2 * b2 - (norm(start) ** 2 - tipRadius ** 2))));
  }
  const first = entry ?? flank[0]!;
  const tipHalf = -angleOf([0, 0], first);
  const pitch = (2 * Math.PI) / z;
  if (pitch - 2 * tipHalf <= 1e-9) return "Teeth pointed at the tip";
  const filletFrom = angleOf(centre, flank[flank.length - 1]!);
  const filletTo = angleOf(centre, onRoot);
  const loop: GearCurve[] = [];
  for (let k = 0; k < z; k++) {
    const turn = k * pitch + pitch / 2;
    const at = (points: Vec2[]) => points.map((point) => rotate(point, turn));
    loop.push({ kind: "arc", center: [0, 0], radius: tipRadius, from: turn - pitch + tipHalf, to: turn - tipHalf });
    if (entry) loop.push({ kind: "line", a: rotate(entry, turn), b: rotate(flank[0]!, turn) });
    loop.push({ kind: "spline", poles: at(flank) });
    loop.push({ kind: "arc", center: rotate(centre, turn), radius: rho, from: filletFrom + turn, to: filletTo + turn });
    loop.push({ kind: "arc", center: [0, 0], radius: g.ra, from: turn + rootHalf, to: turn - rootHalf });
    loop.push({ kind: "arc", center: rotate(mirror(centre), turn), radius: rho, from: -filletTo + turn, to: -filletFrom + turn });
    loop.push({ kind: "spline", poles: at(flank.map(mirror).reverse()) });
    if (entry) loop.push({ kind: "line", a: rotate(mirror(flank[0]!), turn), b: rotate(mirror(entry), turn) });
  }
  return { loop, geometry: g };
}

/** A rack along +x, its pitch line on the x axis, its teeth upward, its back the tooth depth below the root line. */
export function rackTeeth(p: GearParams): { loop: GearCurve[]; pitchLine: [Vec2, Vec2] } | string {
  const alpha = degrees(p.pressureAngle);
  const m = p.module;
  const pitch = Math.PI * m;
  const s = pitch / 2 - p.backlash;
  const [top, bottom] = [p.addendum * m, -p.dedendum * m];
  const rho = p.fillet * m;
  const [c, sn, tn] = [Math.cos(alpha), Math.sin(alpha), Math.tan(alpha)];
  if (!(s / 2 - top * tn > 0)) return "Teeth pointed at the tip";
  // The rounding right of a tooth centred on x = 0, tangent to its flank and the root line.
  const yc = bottom + rho;
  const xc = s / 2 - yc * tn + rho / c;
  const onFlank: Vec2 = [xc - rho * c, yc - rho * sn];
  if (onFlank[1] > top) return "Root Fillet too large";
  if (xc > pitch / 2 + 1e-9 * m) return "Root Fillet too large";
  const half = (p.teeth * pitch) / 2;
  const back = bottom - (p.addendum + p.dedendum) * m;
  const loop: GearCurve[] = [];
  let at: Vec2 = [-half, bottom];
  const to = (b: Vec2) => {
    if (Math.hypot(b[0] - at[0], b[1] - at[1]) > 1e-9 * m) loop.push({ kind: "line", a: at, b });
    at = b;
  };
  const flankAt = (y: number) => s / 2 - y * tn;
  for (let k = 0; k < p.teeth; k++) {
    const x = -half + pitch / 2 + k * pitch;
    to([x - xc, bottom]);
    loop.push({ kind: "arc", center: [x - xc, yc], radius: rho, from: -Math.PI / 2, to: -alpha });
    at = [x - onFlank[0], onFlank[1]];
    to([x - flankAt(top), top]);
    to([x + flankAt(top), top]);
    to([x + onFlank[0], onFlank[1]]);
    loop.push({ kind: "arc", center: [x + xc, yc], radius: rho, from: Math.PI + alpha, to: (3 * Math.PI) / 2 });
    at = [x + xc, bottom];
  }
  to([half, bottom]);
  to([half, back]);
  to([-half, back]);
  to([-half, bottom]);
  return { loop, pitchLine: [[-half, 0], [half, 0]] };
}

/** The whole profile of a gear, placed at its centre and rotation. */
export function gearShape(p: GearParams): GearShape | string {
  if (!(p.module > 0)) return "Module must be greater than 0";
  if (!Number.isInteger(p.teeth) || p.teeth < (p.type === "rack" ? 1 : p.type === "internal" ? 6 : 3)) return "Number of Teeth too small";
  if (!(p.pressureAngle > 0 && p.pressureAngle < 45)) return "Pressure Angle out of range";
  if (!(p.addendum >= 0 && p.dedendum > 0 && p.fillet >= 0 && p.backlash >= 0)) return "Tooth proportions must be positive";
  const turn = degrees(p.rotation);
  const place = (point: Vec2): Vec2 => add(p.center, rotate(point, turn));
  const placed = (curve: GearCurve): GearCurve =>
    curve.kind === "arc" ? { ...curve, center: place(curve.center), from: curve.from + turn, to: curve.to + turn } : curve.kind === "line" ? { kind: "line", a: place(curve.a), b: place(curve.b) } : { kind: "spline", poles: curve.poles.map(place) };
  if (p.type === "rack") {
    const rack = rackTeeth(p);
    if (typeof rack === "string") return rack;
    return { loops: [rack.loop.map(placed)], circles: [], pitchLine: [place(rack.pitchLine[0]), place(rack.pitchLine[1])] };
  }
  const teeth = p.type === "external" ? externalTeeth(p) : internalTeeth(p);
  if (typeof teeth === "string") return teeth;
  const g = teeth.geometry;
  const circles: GearShape["circles"] = [];
  if (p.type === "external" && p.bore > 0) {
    if (p.bore / 2 >= g.rf) return "Bore larger than the root diameter";
    circles.push({ radius: p.bore / 2, construction: false });
  }
  if (p.type === "internal") {
    const rim = p.bore > 0 ? p.bore / 2 : g.ra + (p.addendum + p.dedendum) * p.module;
    if (rim <= g.ra) return "Rim smaller than the root diameter";
    circles.push({ radius: rim, construction: false });
  }
  const [tipRadius, rootRadius] = p.type === "external" ? [g.ra, g.rf] : [g.rf, g.ra];
  circles.push({ radius: g.r, construction: true, pitch: true }, { radius: g.rb, construction: true }, { radius: tipRadius, construction: true }, { radius: rootRadius, construction: true });
  return { loops: [teeth.loop.map(placed)], circles };
}

/** The working pressure angle and centre distance of two gears of one module and pressure angle, the second internal or not. */
export function workingMesh(first: Pick<GearParams, "type" | "module" | "teeth" | "pressureAngle" | "shift">, second: Pick<GearParams, "type" | "teeth" | "shift">): { angle: number; distance: number } | string {
  const alpha = degrees(first.pressureAngle);
  const internal = first.type === "internal" || second.type === "internal";
  if (first.type === "rack" || second.type === "rack" || (first.type === "internal" && second.type === "internal")) return "These gears cannot mesh";
  const [z1, z2] = first.type === "internal" ? [second.teeth, first.teeth] : [first.teeth, second.teeth];
  if (internal && z2 <= z1) return "The internal gear needs more teeth";
  // ISO 21771 with the internal gear's number of teeth negative.
  const sum = internal ? z1 - z2 : z1 + z2;
  const angle = invInverse(inv(alpha) + (2 * Math.tan(alpha) * (first.shift + second.shift)) / sum);
  if (!(angle > 0 && angle < Math.PI / 2)) return "No working pressure angle for these shifts";
  return { angle, distance: Math.abs((first.module * sum) / 2) * (Math.cos(alpha) / Math.cos(angle)) };
}

/**
 * Where a second gear goes to mesh with the first, its centre on the line at `direction` degrees
 * from the first's centre toward the pitch point, turned so that a space of one faces a tooth of the
 * other: the pair is symmetric about the line of centres, the backlash shared between the flanks.
 */
export function meshPlacement(first: GearParams, second: Pick<GearParams, "type" | "teeth" | "shift">, direction: number): { center: Vec2; rotation: number } | string {
  const working = workingMesh(first, second);
  if (typeof working === "string") return working;
  const gamma = degrees(direction);
  const delta = degrees(first.rotation) - gamma;
  const [za, zb] = [first.teeth, second.teeth];
  const along: Vec2 = [Math.cos(gamma), Math.sin(gamma)];
  if (first.type === "external" && second.type === "external") {
    return { center: add(first.center, scale(along, working.distance)), rotation: ((gamma + Math.PI + Math.PI / zb - (delta * za) / zb) * 180) / Math.PI };
  }
  const center = second.type === "internal" ? sub(first.center, scale(along, working.distance)) : add(first.center, scale(along, working.distance));
  return { center, rotation: ((gamma + (za * delta + Math.PI) / zb) * 180) / Math.PI };
}

// --- the gear in a sketch ----------------------------------------------------------

export function gearOf(data: Pick<SketchData, "gears">, entity: number): GearGroup | undefined {
  return data.gears?.find((gear) => gear.entities.includes(entity));
}

/**
 * Puts a gear in a draft, in place of `replaced` when given: its curves share their end points,
 * every point is fixed and every circle held, so the gear moves only by its values. A gear whose
 * entities come out of the same kinds in the same order keeps their ids, which the features
 * downstream name.
 */
export function placeGear(draft: Draft, params: GearParams, replaced?: GearGroup): GearGroup | string {
  const shape = gearShape(params);
  if (typeof shape === "string") return shape;
  const data = draft.data;
  const id = replaced?.id ?? data.nextId++;
  const pitchName = replaced?.pitch !== undefined ? data.constraints.find((constraint) => constraint.id === replaced.pitch)?.name : undefined;
  const oldKinds = replaced ? kindsOf(data, replaced.entities) : "";
  if (replaced) {
    draft.remove(replaced.entities);
    data.gears = (data.gears ?? []).filter((gear) => gear.id !== replaced.id);
  }
  const firstId = data.nextId;
  const firstConstraint = data.constraints.length;
  const made: SketchEntity[] = [];
  const point = (at: Vec2, construction = false): number => {
    const entity: SketchEntity = { id: data.nextId++, type: "point", x: at[0], y: at[1], ...(construction ? { construction: true } : {}) };
    made.push(entity);
    return entity.id;
  };
  const curve = (entity: Omit<SketchEntity, "id">): SketchEntity => {
    const created = { id: data.nextId++, ...entity } as SketchEntity;
    made.push(created);
    return created;
  };
  const held: Constraint[] = [];
  const hold = (type: string, refs: number[], value?: number) => held.push({ id: data.nextId++, type, refs, gear: id, ...(value !== undefined ? { value } : {}) });
  const center = point(params.center);
  const ends = new Set<number>([center]);
  for (const loop of shape.loops) {
    const joints = loop.map((piece) => point(curveStart(piece)));
    loop.forEach((piece, k) => {
      const [from, to] = [joints[k]!, joints[(k + 1) % joints.length]!];
      if (piece.kind === "line") curve({ type: "line", p1: from, p2: to });
      else if (piece.kind === "arc") {
        const middle = piece.center[0] === params.center[0] && piece.center[1] === params.center[1] ? center : point(piece.center);
        ends.add(middle);
        curve({ type: "arc", center: middle, p1: piece.cw ? to : from, p2: piece.cw ? from : to });
      } else curve({ type: "spline", points: [from, ...piece.poles.slice(1, -1).map((pole) => point(pole)), to], poles: true, degree: 3 });
    });
  }
  let pitch: number | undefined;
  const turn = degrees(params.rotation);
  for (const circle of shape.circles) {
    const round = curve({ type: "circle", center, radius: circle.radius, ...(circle.construction ? { construction: true } : {}) });
    if (circle.pitch) {
      pitch = data.nextId++;
      held.push({ id: pitch, type: "diameter", refs: [round.id], value: 2 * circle.radius, label: polar(params.center, circle.radius * 1.15, turn + Math.PI / 4), ...(pitchName ? { name: pitchName } : {}) });
    } else {
      // A helper, not a design point: construction, so "all points of sketch" does not drill it.
      hold("pointOnCircle", [point(polar(params.center, circle.radius, turn), true), round.id]);
    }
  }
  if (shape.pitchLine) curve({ type: "line", p1: point(shape.pitchLine[0]), p2: point(shape.pitchLine[1]), construction: true });
  for (const entity of made) if (entity.type === "point") hold("fixed", [entity.id]);
  data.entities.push(...made);
  data.constraints.push(...held);
  let group: GearGroup = { id, params, center, entities: made.map((entity) => entity.id), ...(pitch !== undefined ? { pitch } : {}) };
  if (replaced && kindsOf(data, group.entities) === oldKinds) group = renumbered(data, group, replaced, firstId, firstConstraint);
  data.gears = [...(data.gears ?? []), group];
  return group;
}

const kindsOf = (data: SketchData, ids: number[]) => ids.map((one) => data.entities.find((entity) => entity.id === one)?.type ?? "").join();

/** Gives the new entities of a gear the ids of the old ones, which match them kind for kind. */
function renumbered(data: SketchData, group: GearGroup, old: GearGroup, firstId: number, firstConstraint: number): GearGroup {
  const map = new Map<number, number>(group.entities.map((one, k) => [one, old.entities[k]!]));
  const renamed = (one: number) => map.get(one) ?? one;
  for (const entity of data.entities) {
    if (entity.id < firstId) continue;
    entity.id = renamed(entity.id);
    for (const key of ["p1", "p2", "center"] as const) if (entity[key] !== undefined) entity[key] = renamed(entity[key]!);
    if (entity.points) entity.points = entity.points.map(renamed);
  }
  for (const constraint of data.constraints.slice(firstConstraint)) {
    constraint.refs = constraint.refs.map(renamed);
    if (constraint.id === group.pitch && old.pitch !== undefined) constraint.id = old.pitch;
  }
  return { ...group, center: renamed(group.center), entities: group.entities.map(renamed), ...(old.pitch !== undefined && group.pitch !== undefined ? { pitch: old.pitch } : {}) };
}
