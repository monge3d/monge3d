// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Frame, Mesh, Vec3 } from "../engine/types";

/**
 * A straight extrusion of a planar section without draft: the material between `start` and `end`,
 * measured from the plane through `origin` along the unit `direction`.
 */
export interface Prism {
  origin: Vec3;
  direction: Vec3;
  start: number;
  end: number;
}

const SAME = 1e-9;

function sameLine(a: Prism, b: Prism): boolean {
  const across = a.origin.map((value, k) => value - b.origin[k]!);
  const offPlane = across[0]! * a.direction[0] + across[1]! * a.direction[1] + across[2]! * a.direction[2];
  return a.direction.every((value, k) => Math.abs(value - b.direction[k]!) < SAME) && Math.abs(offPlane) < SAME;
}

function stretched(values: Float32Array, from: Prism, to: Prism): Float32Array {
  const [dx, dy, dz] = from.direction;
  const [ox, oy, oz] = from.origin;
  const scale = (to.end - to.start) / (from.end - from.start);
  const out = new Float32Array(values.length);
  for (let k = 0; k < values.length; k += 3) {
    const x = values[k]!;
    const y = values[k + 1]!;
    const z = values[k + 2]!;
    const along = (x - ox) * dx + (y - oy) * dy + (z - oz) * dz;
    const shift = to.start + (along - from.start) * scale - along;
    out[k] = x + shift * dx;
    out[k + 1] = y + shift * dy;
    out[k + 2] = z + shift * dz;
  }
  return out;
}

/**
 * The tessellation of the prism `from` made into that of `to`, on the same plane and direction:
 * every point moved along the direction by the affine map of one interval onto the other. The
 * sides are ruled along the direction and the caps square to it, so the result is exact and the
 * normals stay what they were. Null when the prisms do not share their line or one would turn over.
 */
export function stretchPrism(mesh: Mesh, from: Prism, to: Prism): Mesh | null {
  if (!sameLine(from, to)) return null;
  const was = from.end - from.start;
  const now = to.end - to.start;
  if (Math.abs(was) < SAME || Math.abs(now) < SAME || Math.sign(was) !== Math.sign(now)) return null;
  return { ...mesh, positions: stretched(mesh.positions, from, to), edgePositions: stretched(mesh.edgePositions, from, to) };
}

/**
 * What to draw of an engine answer computed for `sent` while the dialog now asks for `latest`: an
 * answer that comes back after the handle moved on is stretched to where the handle is, never
 * drawn behind it.
 */
export function answerToDraw(mesh: Mesh, sent: Prism | null, latest: Prism | null): Mesh {
  if (!sent || !latest || (sent.start === latest.start && sent.end === latest.end)) return mesh;
  return stretchPrism(mesh, sent, latest) ?? mesh;
}

/** What of an extrusion dialog says whether its tool body is a prism that can be stretched. */
export interface PrismDialog {
  kind: string;
  values: Readonly<Record<string, string>>;
  directionPicked: boolean;
  /** A feature of a component made the work part is previewed in that part, placed. */
  inWorkPart: boolean;
  /** The plane of the section and a point of it; null unless the whole section lies in one sketch. */
  place: { frame: Frame; centre: Vec3 } | null;
  /** The value of a field, its formula evaluated. */
  read: (field: string) => number;
}

/**
 * The prism an extrusion dialog describes, or null when its tool body is not one or what is drawn
 * is not that tool body: a draft, a direction picked or not inferred, a limit other than a value,
 * Show Result, a work part, a section off one sketch.
 */
export function prismOf(dialog: PrismDialog): Prism | null {
  const { values, place } = dialog;
  if (dialog.kind !== "extrude" || dialog.inWorkPart || !place || values.showResult === "true") return null;
  if ((values.draft ?? "none") !== "none" || dialog.directionPicked || (values["direction.type"] ?? "inferred") !== "inferred") return null;
  const symmetric = values.endType === "symmetricValue";
  if (!symmetric && (values.endType !== "value" || values.startType !== "value")) return null;
  const end = dialog.read("end");
  const turned = values["direction.reverse"] === "true" ? -1 : 1;
  const direction: Vec3 = [place.frame.normal[0] * turned, place.frame.normal[1] * turned, place.frame.normal[2] * turned];
  return { origin: place.centre, direction, start: symmetric ? -end : dialog.read("start"), end };
}
