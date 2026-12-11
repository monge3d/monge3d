// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyOccurrence, BodyRange } from "../engine/types";
import { occurrenceOf, type SelectionScope } from "./assemblyModel";
import type { TypeFilter } from "./store";

const startsWith = (path: readonly number[], head: readonly number[]): boolean => head.every((id, index) => path[index] === id);

/**
 * The component a click in an occurrence designates: the lowest one, the piece part under the
 * cursor. Within Work Part Only, a component nested below the first level under the work part
 * cannot be designated, so its ancestor at that level is.
 */
export function pickedComponentPath(path: readonly number[], scope: SelectionScope, work: readonly number[] | null): number[] {
  if (scope !== "workPart") return [...path];
  return path.slice(0, (work?.length ?? 0) + 1);
}

/** The body of a part a face of an occurrence lies in, by the face's id in the assembly. */
export function bodyOfComponentFace(occurrences: readonly AssemblyOccurrence[], face: number, bodiesOf: (doc: number) => readonly BodyRange[] | undefined): { occurrence: AssemblyOccurrence; body: string } | null {
  const occurrence = occurrenceOf(occurrences, "face", face);
  if (!occurrence) return null;
  const local = face - occurrence.faceBase;
  const range = bodiesOf(occurrence.doc)?.find((body) => local >= body.firstFace && local < body.firstFace + body.faceCount);
  return range ? { occurrence, body: range.name } : null;
}

/** The faces, by their ids in the assembly, of the body a face of an occurrence lies in. */
export function componentBodyFacesOf(occurrences: readonly AssemblyOccurrence[], face: number, bodiesOf: (doc: number) => readonly BodyRange[] | undefined): number[] {
  const found = bodyOfComponentFace(occurrences, face, bodiesOf);
  const range = found ? bodiesOf(found.occurrence.doc)?.find((body) => body.name === found.body) : undefined;
  if (!found || !range) return [];
  return Array.from({ length: range.faceCount }, (_, k) => found.occurrence.faceBase + range.firstFace + k);
}

export interface PartBodies {
  /** The part document the bodies belong to. */
  doc: number;
  bodies: string[];
}

/**
 * The bodies of component parts that a selection designates, by part: a face of an occurrence
 * stands for its body, a component for every body of the parts under it. Targets outside the
 * components are left out.
 */
export function componentBodies(
  targets: readonly ({ kind: string; id: number } | { kind: "component"; id: number; path: readonly number[] })[],
  occurrences: readonly AssemblyOccurrence[],
  bodiesOf: (doc: number) => readonly BodyRange[] | undefined,
): PartBodies[] {
  const found = new Map<number, Set<string>>();
  const add = (doc: number, names: readonly string[]) => {
    let held = found.get(doc);
    if (!held) found.set(doc, (held = new Set()));
    for (const name of names) held.add(name);
  };
  for (const target of targets) {
    if (target.kind === "face") {
      const at = bodyOfComponentFace(occurrences, target.id, bodiesOf);
      if (at) add(at.occurrence.doc, [at.body]);
    } else if (target.kind === "component" && "path" in target) {
      for (const occurrence of occurrences) {
        if (occurrence.path.length > 0 && startsWith(occurrence.path, target.path)) add(occurrence.doc, (bodiesOf(occurrence.doc) ?? []).map((body) => body.name));
      }
    }
  }
  return [...found].flatMap(([doc, bodies]) => (bodies.size > 0 ? [{ doc, bodies: [...bodies] }] : []));
}

/**
 * The Type Filter a selection step starts with, among those it declares: the one in force when it
 * is among them, else the step's preferred one, else its first.
 */
export function stepFilterChoice<T extends TypeFilter | "constraint">(current: T, filters: readonly T[], preferred?: T): T {
  if (filters.includes(current)) return current;
  if (preferred !== undefined && filters.includes(preferred)) return preferred;
  return filters[0] ?? ("none" as T);
}

/**
 * Whether the features of a part draw its DCS (0): not while it is a component made the work part, whose DCS (0)
 * is drawn with the components where its navigator toggles act; always in the part's own window.
 */
export function partDrawsAbsoluteCsys(workComponent: boolean, ownWindow: boolean): boolean {
  return ownWindow || !workComponent;
}
