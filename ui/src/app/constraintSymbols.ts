// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyComponent, AssemblyConstraint, AssemblyConstraintInput, AssemblyOccurrence, ComponentFreedom, Mesh, Vec2, Vec3 } from "../engine/types";

/** What a symbol is coloured by: Solved, redundant (Warning) and conflicting (Error), and grey for what is not solved now. */
export type SymbolTone = "solved" | "redundant" | "conflicting" | "inactive";

export interface ConstraintSymbol {
  id: number;
  glyph: string;
  tone: SymbolTone;
  /** Where the symbol is drawn, in the coordinates of the displayed assembly. */
  at: Vec3;
  /** The constrained objects, each joined to the symbol by a leader. */
  ends: Vec3[];
  /** The rank among the symbols drawn at the same point, and how many are drawn there: they are set side by side, centred on it. */
  slot: number;
  group: number;
}

type PartMesh = Pick<Mesh, "faceRanges" | "edgeRanges" | "positions" | "indices" | "edgePositions">;
type Names = { faces: string[]; edges: string[]; vertices: string[] };

/** The colour of each status, the same for a symbol and for the type icon of a navigator row. */
export const TONES: Record<SymbolTone, string> = { solved: "#2f74d0", redundant: "#d08a00", conflicting: "#d92d20", inactive: "#8a8f96" };

export function symbolTone(status: string, suppressed: boolean): SymbolTone {
  if (suppressed) return "inactive";
  if (status === "solved") return "solved";
  if (status === "redundant") return "redundant";
  if (status === "conflicting" || status === "notConverged" || status === "lost") return "conflicting";
  return "inactive";
}

export function constraintGlyph(constraint: Pick<AssemblyConstraint, "type" | "orientation" | "aligned">): string {
  switch (constraint.type) {
    case "touchAlign": {
      const orientation = constraint.orientation ?? "preferTouch";
      if (orientation === "inferCenterAxis") return "◎";
      return orientation === "touch" || (orientation === "preferTouch" && constraint.aligned !== true) ? "T" : "A";
    }
    case "concentric":
      return "◎";
    case "distance":
      return "D";
    case "fix":
      return "F";
    case "parallel":
      return "∥";
    case "perpendicular":
      return "⊥";
    case "alignLock":
      return "AL";
    case "fit":
      return "Fit";
    case "bond":
      return "B";
    case "angle":
      return "∠";
    default:
      return "?";
  }
}

/** A point of a part placed in the assembly by a matrix of sixteen numbers, column by column. */
export function placePoint(m: readonly number[], [x, y, z]: Vec3): Vec3 {
  return [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!];
}

/** The mean of the corners of a face's triangles, in the coordinates of its part. */
export function facePoint(mesh: PartMesh, face: number): Vec3 | null {
  let sum: Vec3 = [0, 0, 0];
  let n = 0;
  for (let k = 0; k < mesh.faceRanges.length; k += 3) {
    if (mesh.faceRanges[k] !== face) continue;
    const [first, count] = [mesh.faceRanges[k + 1]!, mesh.faceRanges[k + 2]!];
    for (let i = first; i < first + count; i++) {
      const v = mesh.indices[i]! * 3;
      sum = [sum[0] + mesh.positions[v]!, sum[1] + mesh.positions[v + 1]!, sum[2] + mesh.positions[v + 2]!];
      n++;
    }
  }
  return n === 0 ? null : [sum[0] / n, sum[1] / n, sum[2] / n];
}

/** The middle point of an edge's polyline, which lies on the edge, unlike the mean of a circle's points. */
export function edgePoint(mesh: PartMesh, edge: number): Vec3 | null {
  for (let k = 0; k < mesh.edgeRanges.length; k += 3) {
    if (mesh.edgeRanges[k] !== edge) continue;
    const [first, count] = [mesh.edgeRanges[k + 1]!, mesh.edgeRanges[k + 2]!];
    if (count === 0) return null;
    const v = (first + Math.floor((count - 1) / 2)) * 3;
    return [mesh.edgePositions[v]!, mesh.edgePositions[v + 1]!, mesh.edgePositions[v + 2]!];
  }
  return null;
}

/** The centre and the half diagonal of the box around a mesh, in the coordinates of its part. */
export function meshBox(mesh: Pick<Mesh, "positions">): { centre: Vec3; radius: number } | null {
  const p = mesh.positions;
  if (p.length < 3) return null;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a]!, p[i + a]!);
      hi[a] = Math.max(hi[a]!, p[i + a]!);
    }
  }
  return { centre: [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2], radius: Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2 };
}

/** Where a symbol sits on screen from its point: side by side, 14 px apart, with the others drawn at the same point, centred on it. */
export function symbolPlace(at: Vec2, slot: number, group: number): Vec2 {
  return [at[0] + (slot - (group - 1) / 2) * 14, at[1]];
}

const samePath = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((id, k) => id === b[k]);

/** Where an object of a constraint is in the assembly: a face, an edge, or else the middle of its component. */
export function objectAnchor(object: AssemblyConstraint["a"] | undefined, occurrences: readonly AssemblyOccurrence[], namesOf: (doc: number) => Names | undefined, meshOf: (doc: number) => PartMesh | undefined): Vec3 | null {
  if (!object) return null;
  const path = object.occurrence ?? [];
  const occurrence = occurrences.find((each) => samePath(each.path, path));
  if (!occurrence) return null;
  const mesh = meshOf(occurrence.doc);
  const inner = object.ref as { type?: string; id?: number; name?: string } | undefined;
  if (mesh && (inner?.type === "face" || inner?.type === "edge")) {
    const list = namesOf(occurrence.doc)?.[inner.type === "face" ? "faces" : "edges"];
    const local = inner.id ?? (inner.name !== undefined && list ? list.indexOf(inner.name) + 1 : 0);
    const point = local > 0 ? (inner.type === "face" ? facePoint(mesh, local) : edgePoint(mesh, local)) : null;
    if (point) return placePoint(occurrence.matrix, point);
  }
  if (path.length === 0) return null;
  const box = mesh ? meshBox(mesh) : null;
  return placePoint(occurrence.matrix, box?.centre ?? [0, 0, 0]);
}

/** A symbol for each constraint shown, half-way between its objects. */
export function constraintSymbols(constraints: readonly AssemblyConstraint[], occurrences: readonly AssemblyOccurrence[], namesOf: (doc: number) => Names | undefined, meshOf: (doc: number) => PartMesh | undefined, hidden: ReadonlySet<number>): ConstraintSymbol[] {
  const symbols: ConstraintSymbol[] = [];
  for (const constraint of constraints) {
    if (hidden.has(constraint.id)) continue;
    const ends = [constraint.a, constraint.b].flatMap((object) => {
      const at = objectAnchor(object, occurrences, namesOf, meshOf);
      return at ? [at] : [];
    });
    if (ends.length === 0) continue;
    const at: Vec3 = [0, 1, 2].map((a) => ends.reduce((sum, end) => sum + end[a]!, 0) / ends.length) as Vec3;
    symbols.push({ id: constraint.id, glyph: constraintGlyph(constraint), tone: symbolTone(constraint.status, constraint.suppressed), at, ends, slot: 0, group: 1 });
  }
  const shared = new Map<string, ConstraintSymbol[]>();
  for (const symbol of symbols) {
    const key = symbol.at.map((c) => Math.round(c * 1000)).join(",");
    shared.set(key, [...(shared.get(key) ?? []), symbol]);
  }
  for (const group of shared.values()) group.forEach((symbol, slot) => Object.assign(symbol, { slot, group: group.length }));
  return symbols;
}

export interface FreedomMarks {
  /** Each free translation: a segment through the component, an arrow head at both ends. */
  translations: [Vec3, Vec3][];
  /** Each free rotation: an arc about its axis, an arrow head at its end. */
  rotations: Vec3[][];
}

const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Show Degrees of Freedom: what a component can still do, drawn about `centre` at the scale `size`. */
export function freedomMarks(dof: ComponentFreedom, centre: Vec3, size: number): FreedomMarks {
  const translations = dof.translations.map((t): [Vec3, Vec3] => {
    const d = unit(t);
    return [
      [centre[0] - d[0] * size, centre[1] - d[1] * size, centre[2] - d[2] * size],
      [centre[0] + d[0] * size, centre[1] + d[1] * size, centre[2] + d[2] * size],
    ];
  });
  const rotations = dof.rotations.map(({ axis, point }) => {
    const n = unit(axis);
    const along = dot([centre[0] - point[0], centre[1] - point[1], centre[2] - point[2]], n);
    const middle: Vec3 = [point[0] + n[0] * along, point[1] + n[1] * along, point[2] + n[2] * along];
    const seed: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = unit(cross(n, seed));
    const v = cross(n, u);
    const r = size * 0.7;
    const arc: Vec3[] = [];
    for (let k = 0; k <= 24; k++) {
      const angle = (k / 24) * 1.5 * Math.PI;
      const [c, s] = [Math.cos(angle) * r, Math.sin(angle) * r];
      arc.push([middle[0] + u[0] * c + v[0] * s, middle[1] + u[1] * c + v[1] * s, middle[2] + u[2] * c + v[2] * s]);
    }
    return arc;
  });
  return { translations, rotations };
}

/** The status line of Show Degrees of Freedom, in words when nothing is left. */
export function freedomStatus(component: Pick<AssemblyComponent, "name" | "partName" | "position" | "dof">): string {
  const name = component.name || component.partName;
  if (component.position === "fixed") return `${name} is fixed: there are no degrees of freedom`;
  if (!component.dof) return `${name}: the degrees of freedom were not worked out`;
  if (component.dof.count === 0) return `${name}: there are no degrees of freedom`;
  const { translations, rotations } = component.dof;
  return `${name}: ${component.dof.count} degree${component.dof.count === 1 ? "" : "s"} of freedom, ${translations.length} translation${translations.length === 1 ? "" : "s"} and ${rotations.length} rotation${rotations.length === 1 ? "" : "s"}`;
}

export interface ConvertChoice {
  label: string;
  change: Pick<AssemblyConstraintInput, "type" | "orientation">;
  /** Distance and Angle need a value: the Redefine dialog opens on the new type. */
  needsValue: boolean;
}

const CONVERTIBLE: ConvertChoice[] = [
  { label: "Touch", change: { type: "touchAlign", orientation: "touch" }, needsValue: false },
  { label: "Align", change: { type: "touchAlign", orientation: "align" }, needsValue: false },
  { label: "Concentric", change: { type: "concentric" }, needsValue: false },
  { label: "Distance", change: { type: "distance" }, needsValue: true },
  { label: "Parallel", change: { type: "parallel" }, needsValue: false },
  { label: "Perpendicular", change: { type: "perpendicular" }, needsValue: false },
  { label: "Align/Lock", change: { type: "alignLock" }, needsValue: false },
  { label: "Fit", change: { type: "fit" }, needsValue: false },
  { label: "Angle", change: { type: "angle" }, needsValue: true },
];

/** Convert To: the other types that take two objects of geometry; Fix and Bond, which take components, convert to nothing. */
export function convertChoices(constraint: Pick<AssemblyConstraint, "type" | "orientation" | "aligned">): ConvertChoice[] {
  if ((constraint.type as string) === "center" || constraint.type === "fix" || constraint.type === "bond") return [];
  const now = constraintGlyph(constraint);
  return CONVERTIBLE.filter((choice) => (choice.change.type === "touchAlign" ? !(constraint.type === "touchAlign" && constraintGlyph(choice.change) === now) : choice.change.type !== constraint.type));
}
