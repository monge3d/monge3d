// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Explosion, ExplosionSummary } from "../engine/types";
import type { AxisChoice } from "./assemblyModel";

export type ExplosionDialog =
  | { kind: "newExplosion"; name: string; error: string }
  | { kind: "autoExplode"; distance: string; direction: AxisChoice | "middle"; error: string }
  | { kind: "unexplode"; error: string }
  | { kind: "deleteExplosion"; selected: number | null; error: string };

export const NO_EXPLOSION = "(No Explosion)";

export function nextExplosionName(explosions: readonly Pick<ExplosionSummary, "name">[]): string {
  const taken = new Set(explosions.map((each) => each.name.toLowerCase()));
  for (let n = explosions.length + 1; ; n++) if (!taken.has(`explosion ${n}`)) return `Explosion ${n}`;
}

/** Why a name cannot be given to a new explosion, or "" when it can. */
export function explosionNameProblem(explosions: readonly Pick<ExplosionSummary, "name">[], name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "Type a name for the explosion";
  if (explosions.some((each) => each.name.toLowerCase() === trimmed.toLowerCase())) return `An explosion is already named ${trimmed}`;
  return "";
}

/** Why an explosion cannot be deleted, or "" when it can: the one the view shows stays. */
export function explosionDeleteProblem(id: number | null, shown: number | null): string {
  if (id === null) return "Select the explosion to delete";
  if (id === shown) return `The explosion the view shows cannot be deleted: choose ${NO_EXPLOSION} or another one first`;
  return "";
}

export const pathKey = (path: readonly number[]): string => path.join("/");

/** The matrix each occurrence is drawn with, by its path. */
export function explodedMatrices(explosion: Pick<Explosion, "occurrences">): Map<string, number[]> {
  return new Map(explosion.occurrences.map((each) => [pathKey(each.path), each.matrix]));
}

/** `a` then `b` applied after it: the product b·a of two column-major 4x4 matrices. */
function then(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++) for (let k = 0; k < 4; k++) out[4 * column + row]! += b[4 * k + row]! * a[4 * column + k]!;
  return out;
}

/** The inverse of a placement: its axes are orthonormal, so their transpose turns it back. */
function placementInverse(m: readonly number[]): number[] {
  const out = [m[0]!, m[4]!, m[8]!, 0, m[1]!, m[5]!, m[9]!, 0, m[2]!, m[6]!, m[10]!, 0, 0, 0, 0, 1];
  for (let row = 0; row < 3; row++) out[12 + row] = -(out[row]! * m[12]! + out[4 + row]! * m[13]! + out[8 + row]! * m[14]!);
  return out;
}

interface PromotingFeature {
  id: number;
  type: string;
  params?: unknown;
  suppressed?: boolean;
}

/** A body of the assembly drawn elsewhere: the path of the component it was promoted from, and the move from where that component is to where it is drawn. */
export interface PromotedMove {
  path: number[];
  matrix: number[];
}

const sameMatrix = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((value, k) => Math.abs(value - b[k]!) < 1e-9);

/**
 * For each body of the assembly that a promotion made, by its index, the move from where its
 * component is to where `drawn` (matrices by path) draws that component; a body whose component is
 * drawn where it is has none. A body an assembly cut changed keeps the promotion as the feature that
 * made it, so it moves with its component too. A body in `keep` has a move even when it is none.
 */
export function promotedBodyMoves(bodies: readonly { feature: number }[], features: readonly PromotingFeature[], occurrences: readonly { path: readonly number[]; matrix: number[]; part?: string }[], drawn: ReadonlyMap<string, readonly number[]>, keep: ReadonlySet<number> = new Set()): Map<number, PromotedMove> {
  const root = occurrences.find((each) => each.path.length === 0)?.part;
  const placed = new Map(occurrences.map((each) => [pathKey(each.path), each.matrix]));
  const moves = new Map<number, PromotedMove>();
  bodies.forEach((body, index) => {
    const made = features.find((each) => each.id === body.feature);
    const params = made?.params as { promote?: boolean; link?: { assembly?: unknown; to?: unknown } } | undefined;
    if (made?.type !== "waveLink" || made.suppressed || params?.promote !== true || root === undefined || params.link?.assembly !== root) return;
    const to = params.link.to;
    if (!Array.isArray(to) || !to.every((id) => typeof id === "number")) return;
    const key = pathKey(to as number[]);
    const [from, at] = [placed.get(key), drawn.get(key)];
    if (from && at && (keep.has(index) || !sameMatrix(from, at))) moves.set(index, { path: to as number[], matrix: then(placementInverse(from), at) });
  });
  return moves;
}

/** The explosion the view shows, or null when it shows none or the assembly no longer has it. */
export function shownExplosionId(explosions: readonly Pick<ExplosionSummary, "id">[] | undefined, chosen: number | undefined): number | null {
  return chosen !== undefined && (explosions ?? []).some((each) => each.id === chosen) ? chosen : null;
}

/** The distance typed for Auto-explode, or why it cannot be used. */
export function autoDistance(text: string): number | string {
  const distance = Number(text);
  if (text.trim() === "" || !Number.isFinite(distance)) return "Type a distance";
  if (distance === 0) return "The distance must not be zero";
  return distance;
}
