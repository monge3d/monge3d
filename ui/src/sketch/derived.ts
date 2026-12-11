// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2 } from "../engine/types";
import { add, cross, distance, dot, lerp, norm, perp, scale, sub, unit } from "./geometry";
import type { Draft } from "./model";

/** What Derived Lines draws: the ends of the new line, and the kind it is. */
export interface DerivedShape {
  kind: "offset" | "midline" | "bisector";
  a: Vec2;
  b: Vec2;
}

const PARALLEL = 1e-9;

function ends(draft: Draft, id: number): [Vec2, Vec2] | null {
  const line = draft.entity(id);
  return line?.type === "line" ? [draft.at(line.p1), draft.at(line.p2)] : null;
}

/** Centred on `middle` along `d`, `length` long. */
const centred = (middle: Vec2, d: Vec2, length: number): [Vec2, Vec2] => [sub(middle, scale(d, length / 2)), add(middle, scale(d, length / 2))];

/**
 * The line Derived Lines makes. From one line: its copy moved square to it, by `offset` towards the
 * cursor when typed, through the cursor otherwise. From two: the mid line of two parallel lines,
 * between their ends, or the bisector of two others, from their corner into the angle their
 * segments open. A typed `length` replaces the length of the mid line or of the bisector.
 */
export function derivedShape(draft: Draft, first: number, second: number | null, cursor: Vec2, offset: number | null, length: number | null): DerivedShape | string {
  const one = ends(draft, first);
  if (!one) return "Select a line";
  const d1 = unit(sub(one[1], one[0]));
  if (norm(sub(one[1], one[0])) === 0) return "The line has no length";
  if (second === null) {
    const side = cross(d1, sub(cursor, one[0]));
    const shift = offset === null ? side : Math.sign(side || 1) * Math.abs(offset);
    const move = scale(perp(d1), shift);
    return { kind: "offset", a: add(one[0], move), b: add(one[1], move) };
  }
  const two = ends(draft, second);
  if (!two) return "Select a second line";
  const d2 = unit(sub(two[1], two[0]));
  if (Math.abs(cross(d1, d2)) <= PARALLEL) {
    const foot = (p: Vec2): Vec2 => add(two[0], scale(d2, dot(sub(p, two[0]), d2)));
    const [a, b] = [lerp(one[0], foot(one[0]), 0.5), lerp(one[1], foot(one[1]), 0.5)];
    if (distance(one[0], foot(one[0])) <= PARALLEL) return "The lines are collinear: they have no mid line";
    if (length === null) return { kind: "midline", a, b };
    const [c, e] = centred(lerp(a, b, 0.5), d1, length);
    return { kind: "midline", a: c, b: e };
  }
  const t = cross(sub(two[0], one[0]), d2) / cross(d1, d2);
  const corner = add(one[0], scale(d1, t));
  const away = (segment: [Vec2, Vec2]): Vec2 => {
    const far = distance(segment[0], corner) > distance(segment[1], corner) ? segment[0] : segment[1];
    return unit(sub(far, corner));
  };
  const along = unit(add(away(one), away(two)));
  const size = length ?? (distance(...one) + distance(...two)) / 2;
  return { kind: "bisector", a: corner, b: add(corner, scale(along, size)) };
}

/**
 * Adds the line: an offset line is kept parallel to its original, at the typed offset by a
 * dimension; a mid line parallel to the first line. A bisector is free.
 */
export function addDerived(draft: Draft, first: number, shape: DerivedShape, offset: number | null): number {
  const line = draft.line(shape.a, shape.b);
  if (shape.kind !== "bisector") draft.constrain("parallel", [first, line.id]);
  if (shape.kind === "offset" && offset !== null) draft.dimension("pointLineDistance", [line.p1!, first], Math.abs(offset));
  return line.id;
}
