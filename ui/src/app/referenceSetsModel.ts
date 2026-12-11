// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Arrangement, Feature, Mesh, ModelSet, ReferenceSet, ReferenceSetName } from "../engine/types";

/**
 * The part of a mesh that the bodies at `bodies` (indices into `bodyRanges`) make up. Positions are
 * shared with the source: only the triangles and the edges of the other bodies are left out, so
 * the ids of what stays are unchanged.
 */
export function meshOfBodies(mesh: Mesh, bodies: readonly number[]): Mesh {
  const kept = new Set(bodies);
  const faceIn: [number, number][] = [];
  const edgeIn: [number, number][] = [];
  const bodyRanges: number[] = [];
  for (let body = 0; 4 * body < mesh.bodyRanges.length; body++) {
    if (!kept.has(body)) continue;
    const [firstFace, faceCount, firstEdge, edgeCount] = [0, 1, 2, 3].map((k) => mesh.bodyRanges[4 * body + k]!) as [number, number, number, number];
    faceIn.push([firstFace, firstFace + faceCount]);
    edgeIn.push([firstEdge, firstEdge + edgeCount]);
    bodyRanges.push(firstFace, faceCount, firstEdge, edgeCount);
  }
  const within = (ranges: [number, number][], id: number) => ranges.some(([from, to]) => id >= from && id < to);
  const faceRanges: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < mesh.faceRanges.length; i += 3) {
    const [id, first, count] = [mesh.faceRanges[i]!, mesh.faceRanges[i + 1]!, mesh.faceRanges[i + 2]!];
    if (!within(faceIn, id)) continue;
    faceRanges.push(id, indices.length, count);
    for (let k = first; k < first + count; k++) indices.push(mesh.indices[k]!);
  }
  const edgeRanges: number[] = [];
  for (let i = 0; i < mesh.edgeRanges.length; i += 3) if (within(edgeIn, mesh.edgeRanges[i]!)) edgeRanges.push(mesh.edgeRanges[i]!, mesh.edgeRanges[i + 1]!, mesh.edgeRanges[i + 2]!);
  return { ...mesh, faceRanges: Uint32Array.from(faceRanges), indices: Uint32Array.from(indices), edgeRanges: Uint32Array.from(edgeRanges), bodyRanges: Uint32Array.from(bodyRanges) };
}

/** Whether an occurrence that lists `bodies` draws fewer than the `count` bodies of its mesh. */
export const narrows = (bodies: readonly number[] | undefined, count: number): bodies is readonly number[] => bodies !== undefined && (bodies.length < count || bodies.some((index) => index >= count));

/** One entry of Replace Reference Set cascade: what to send, and whether the component shows it now. */
export interface ReferenceSetEntry {
  label: string;
  choice: string | number;
  current: boolean;
}

/** The cascade for a component that shows `shown` (with `shownId` for a set of its part): Model, Entire Part, Empty, then the sets of the part. */
export function referenceSetEntries(sets: readonly ReferenceSet[], shown: string, shownId?: number): ReferenceSetEntry[] {
  const automatic: ReferenceSetEntry[] = [
    { label: "Model", choice: "model", current: shown === "model" },
    { label: "Entire Part", choice: "entire", current: shown === "entire" },
    { label: "Empty", choice: "empty", current: shown === "empty" },
  ];
  return [...automatic, ...sets.map((set) => ({ label: set.name, choice: set.id, current: shownId === set.id }))];
}

/** What the Reference Set column of a component says: the automatic sets by their names. */
export function referenceSetLabel(shown: string): string {
  return shown === "model" ? "Model" : shown === "entire" ? "Entire Part" : shown === "empty" ? "Empty" : shown;
}

const AUTOMATIC = ["model", "entire part", "empty", "entire", "entirepart"];

/** Why a name cannot be given to a set of a part, or "" when it can. The engine says the same; this answers before the request. */
export function referenceSetNameProblem(name: string, sets: readonly ReferenceSet[], self: number | null): string {
  const wanted = name.trim();
  if (wanted === "") return "Type a name for the display set";
  if (AUTOMATIC.includes(wanted.toLowerCase())) return `${wanted} is a display set every part has`;
  if (sets.some((set) => set.id !== self && set.name.toLowerCase() === wanted.toLowerCase())) return `The part already has a display set ${wanted}`;
  return "";
}

/** Features that a reference set may hold: those that make datums, points, curves and sketches. */
export function referenceFeatures(features: readonly Feature[]): Feature[] {
  return features.filter((feature) => /^(datum|point|sketch|line|arc|circle|spline|curve|helix|conic|polygon|rectangle|extractCurve|offsetCurve|projectCurve|intersectionCurve|sectionCurve|isoparametric|bridgeCurve|compositeCurve)/i.test(feature.type));
}

/** A set with `name` toggled in or out of the list `key`. */
export function toggled<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((each) => each !== item) : [...list, item];
}

/** The name given to the next new arrangement: Arrangement and the first number not taken. */
export function nextArrangementName(arrangements: readonly Arrangement[], base = "Arrangement"): string {
  const taken = new Set(arrangements.map((each) => each.name.toLowerCase()));
  for (let n = arrangements.length + 1; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

/** Why an arrangement cannot be deleted, or "" when it can: the last one and the one in use stay. */
export function arrangementDeleteProblem(arrangements: readonly Arrangement[], id: number): string {
  if (arrangements.length <= 1) return "The last arrangement cannot be deleted";
  if (arrangements.find((each) => each.id === id)?.active) return "The arrangement in use cannot be deleted";
  return "";
}

/** The sets every part has, in the order the dialog lists them. */
export const AUTOMATIC_SETS: readonly { kind: ReferenceSetName; label: string }[] = [
  { kind: "empty", label: "Empty" },
  { kind: "entire", label: "Entire Part" },
  { kind: "model", label: "Model" },
];

/** Why a set every part has cannot be edited, or "" for Model, which can. The engine refuses with the same words. */
export function automaticSetLock(kind: ReferenceSetName): string {
  if (kind === "entire") return "Entire Part cannot be edited";
  if (kind === "empty") return "Empty cannot be edited";
  return "";
}

export const MODEL_HOLDS_BODIES = "Model holds bodies and components only";

/** Whether Model, as its part has edited it, holds a body (by name) or a component (by id). */
export function modelHolds(model: ModelSet, kind: "bodies" | "components", member: string | number): boolean {
  return kind === "bodies" ? !model.bodiesOut.includes(member as string) : !model.componentsOut.includes(member as number);
}

/** Reference Sets dialog, on the displayed part: its sets, the one being edited, and the name typed for it. */
export interface ReferenceSetsDialog {
  kind: "referenceSets";
  doc: number;
  sets: ReferenceSet[];
  current: number | null;
  /** What Model leaves out. */
  model: ModelSet;
  /** The set whose objects the dialog lists, one of the part's by id or one every part has; null when none is chosen. */
  selected: number | ReferenceSetName | null;
  name: string;
  error: string;
}

/** Arrangements dialog, on the displayed assembly. */
export interface ArrangementsDialog {
  kind: "arrangements";
  doc: number;
  arrangements: Arrangement[];
  selected: number | null;
  /** The arrangement whose name is being typed over. */
  renaming: number | null;
  error: string;
}

export type SetsDialog = ReferenceSetsDialog | ArrangementsDialog;
