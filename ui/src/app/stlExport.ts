// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyState, StlPlacement } from "../engine/types";
import { componentAt } from "./assemblyModel";

export type StlAssemblyOutput = "one" | "perComponent";
export type StlCoordinates = "assembly" | "part";

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export interface StlFile {
  name: string;
  placed: StlPlacement[];
}

/**
 * The STL files of an assembly: every shown occurrence that has bodies, in one file where the assembly puts
 * them, or one file each named after its component, in the assembly's coordinates or in those of its part.
 * `ownBodies` is the count of bodies of the assembly itself, its occurrence of no path.
 */
export function assemblyStlFiles(
  assembly: Pick<AssemblyState, "components" | "occurrences">,
  base: string,
  output: StlAssemblyOutput,
  coordinates: StlCoordinates,
  ownBodies: number,
  selected: readonly (readonly number[])[] = [],
): StlFile[] {
  const within = (path: readonly number[]) => selected.length === 0 || selected.some((chosen) => path.length > 0 && chosen.every((id, k) => path[k] === id));
  const shown = assembly.occurrences.flatMap((occurrence) => {
    if (!within(occurrence.path)) return [];
    const component = occurrence.path.length === 0 ? null : componentAt(assembly.components, occurrence.path);
    const bodies = component === null ? ownBodies : (component?.bodies ?? 0);
    if (!occurrence.visible || occurrence.doc <= 0 || occurrence.referenceSet === "empty" || bodies === 0 || occurrence.bodies?.length === 0) return [];
    return [{ occurrence, name: component?.name ?? base }];
  });
  const placed = (each: (typeof shown)[number], local: boolean): StlPlacement => ({ doc: each.occurrence.doc, matrix: local ? IDENTITY : each.occurrence.matrix, bodies: each.occurrence.bodies ?? null });
  if (shown.length === 0) return [];
  if (output === "one") return [{ name: `${base}.stl`, placed: shown.map((each) => placed(each, false)) }];
  const taken = new Map<string, number>();
  return shown.map((each) => {
    const stem = each.occurrence.path.length === 0 ? base : `${base}-${each.name.replace(/[\\/:*?"<>|]/g, "-")}`;
    const seen = (taken.get(stem) ?? 0) + 1;
    taken.set(stem, seen);
    return { name: `${seen === 1 ? stem : `${stem}-${seen}`}.stl`, placed: [placed(each, coordinates === "part")] };
  });
}

/** The ranks of the bodies of a part an STL export writes: those selected, in the order of the part, or all of them. */
export function partStlBodies(bodies: readonly { name: string }[], selected: readonly string[]): number[] {
  const ranks = bodies.flatMap((body, rank) => (selected.length === 0 || selected.includes(body.name) ? [rank] : []));
  return ranks;
}

/** The part's own bodies of `ranks` as one placement, where the part has them. */
export function ownPlacement(doc: number, ranks: readonly number[]): StlPlacement {
  return { doc, matrix: IDENTITY, bodies: [...ranks] };
}
