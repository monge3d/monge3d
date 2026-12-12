// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

export type PickKind = "face" | "edge" | "datum" | "sketch" | "handle" | "vertex" | "curve" | "axis";
export type Pick = { kind: PickKind; id: number };

const KINDS: PickKind[] = ["face", "edge", "datum", "sketch", "handle", "vertex", "curve", "axis"];
const KIND_SHIFT = 28;
const ID_MASK = (1 << KIND_SHIFT) - 1;
/** The largest id a pick code holds. */
export const MAX_PICK_ID = ID_MASK;

/** Kinds drawn one pixel wide, which would be impossible to hit exactly. */
const THIN: ReadonlySet<PickKind> = new Set(["edge", "sketch", "handle", "vertex", "curve", "axis"]);
/** The top bit of a code marks the outline of a datum plane, thin whatever its kind. */
const OUTLINE = 0x80000000;
/** A point lies on the lines that end at it: it wins over them when both are near the cursor. */
const POINT_BIAS = 0.25;

/**
 * Packs an entity into the 31 low bits of an RGBA colour, the kind above 2^28 ids; 0 is reserved for "nothing".
 * `outline` sets the top bit: the pixel belongs to the outline of a plane, designated as a line is.
 */
export function encodePick(pick: Pick, outline = false): number {
  if (!Number.isInteger(pick.id) || pick.id < 1 || pick.id > ID_MASK) throw new RangeError(`entity id out of range: ${pick.id}`);
  return ((KINDS.indexOf(pick.kind) << KIND_SHIFT) | pick.id | (outline ? OUTLINE : 0)) >>> 0;
}

/** The pick code a pixel of a window holds: its four bytes, red the lowest. */
export function codeAt(rgba: Uint8Array, offset: number): number {
  return rgba[offset]! | (rgba[offset + 1]! << 8) | (rgba[offset + 2]! << 16) | (rgba[offset + 3]! << 24);
}

export function decodePick(code: number): Pick | null {
  if (code === 0) return null;
  const kind = KINDS[(code >>> KIND_SHIFT) & 7];
  return kind ? { kind, id: code & ID_MASK } : null;
}

export function samePick(a: Pick | null, b: Pick | null): boolean {
  return a?.kind === b?.kind && a?.id === b?.id;
}

/**
 * Chooses what the cursor designates in a square window of pick codes centred
 * on it. The nearest thin entity anywhere in the window wins over whatever lies
 * under the cursor itself; the outline of a plane is thin, its inside is not. Kinds outside the
 * filter are invisible.
 *
 * @param rgba window contents, 4 bytes per pixel
 * @param size side of the window in pixels, odd
 * @param curvesFirst a point has no bias over the lines that end at it, and loses a tie: a step that takes a curve or a point designates the curve near its end
 */
export function resolvePick(rgba: Uint8Array, size: number, allowed?: ReadonlySet<PickKind>, curvesFirst = false): Pick | null {
  const centre = (size - 1) / 2;
  const at = (x: number, y: number) => {
    const pick = decodePick(codeAt(rgba, (y * size + x) * 4));
    return pick && (!allowed || allowed.has(pick.kind)) ? pick : null;
  };
  let nearest: Pick | null = null;
  let nearestDistance = Infinity;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const pick = at(x, y);
      if (!pick || !(THIN.has(pick.kind) || codeAt(rgba, (y * size + x) * 4) & OUTLINE)) continue;
      const distance = ((x - centre) ** 2 + (y - centre) ** 2) * (pick.kind === "vertex" && !curvesFirst ? POINT_BIAS : 1);
      if (distance < nearestDistance || (curvesFirst && distance === nearestDistance && nearest?.kind === "vertex" && pick.kind !== "vertex")) {
        nearestDistance = distance;
        nearest = pick;
      }
    }
  }
  return nearest ?? at(centre, centre);
}

/** Per-vertex pick colours for a run of vertices belonging to one entity. */
export function writePickColour(colours: Uint8Array, firstVertex: number, vertexCount: number, pick: Pick, outline = false): void {
  const code = encodePick(pick, outline);
  for (let vertex = firstVertex; vertex < firstVertex + vertexCount; vertex++) {
    colours[vertex * 4] = code & 0xff;
    colours[vertex * 4 + 1] = (code >> 8) & 0xff;
    colours[vertex * 4 + 2] = (code >> 16) & 0xff;
    colours[vertex * 4 + 3] = (code >> 24) & 0xff;
  }
}

/** Everything within a pick window, nearest to its centre first, each entity once. */
export function pickCandidates(rgba: Uint8Array, size: number, allowed?: ReadonlySet<PickKind>): Pick[] {
  const centre = (size - 1) / 2;
  const found = new Map<number, { pick: Pick; distance: number }>();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * 4;
      const code = codeAt(rgba, offset) & ~OUTLINE;
      const pick = decodePick(code);
      if (!pick || (allowed && !allowed.has(pick.kind))) continue;
      const distance = (x - centre) ** 2 + (y - centre) ** 2;
      const known = found.get(code);
      if (!known || distance < known.distance) found.set(code, { pick, distance });
    }
  }
  return [...found.values()].sort((a, b) => a.distance - b.distance).map((entry) => entry.pick);
}
