// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DrawingCurveSource, DrawingViewAssemblyChanges, DrawingViewComponents } from "../engine/types";

/** The assembly settings of a view as its Settings dialog edits them. */
export interface ViewAssemblyFields {
  explosion: number | null;
  arrangement: number | null;
  hidden: number[][];
  nonSectioned: number[][];
}

/** Which list a pick in the view or the Assembly Navigator adds to or takes from. */
export type AssemblyPicking = "hidden" | "nonSectioned" | null;

const same = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((id, k) => id === b[k]);

export const includesPath = (list: readonly number[][], path: readonly number[]): boolean => list.some((each) => same(each, path));

/** The list with `path` added, or taken away when it is in it already. */
export function togglePath(list: readonly number[][], path: readonly number[]): number[][] {
  return includesPath(list, path) ? list.filter((each) => !same(each, path)) : [...list, [...path]];
}

/** What the view does now with its components, as the engine lists them. */
export function fieldsFrom(components: DrawingViewComponents): ViewAssemblyFields {
  return {
    explosion: components.explosion ?? null,
    arrangement: components.arrangement ?? null,
    hidden: components.components.filter((one) => one.hidden).map((one) => one.path),
    nonSectioned: components.components.filter((one) => one.nonSectioned).map((one) => one.path),
  };
}

/**
 * The listed component a path of the view is seen through: the path itself when listed, else the
 * deepest listed occurrence above it, so that a body deep in a subassembly picks its component.
 */
export function listedPath(components: DrawingViewComponents, path: readonly number[]): number[] | null {
  let found: number[] | null = null;
  for (const one of components.components) {
    if (one.path.length <= path.length && same(one.path, path.slice(0, one.path.length)) && (found === null || one.path.length > found.length)) found = one.path;
  }
  return found;
}

/** The occurrence a picked curve is seen through, the face a silhouette bounds for one, or null for a curve of no component. */
export const occurrenceOf = (source: DrawingCurveSource | null): number[] | null => {
  const named: unknown = source && "silhouette" in source ? source.silhouette.face : source;
  if (typeof named !== "object" || named === null || !("occurrence" in named)) return null;
  const path = (named as { occurrence: unknown }).occurrence;
  return Array.isArray(path) ? (path as number[]) : null;
};

/**
 * What the dialog changes of the assembly settings it was opened with, as one `drawingView.update`
 * sends them; null when nothing changed. Non-Sectioned is sent for a section view only.
 */
export function assemblyChanges(fields: ViewAssemblyFields, loaded: ViewAssemblyFields, section: boolean): DrawingViewAssemblyChanges | null {
  const changes: DrawingViewAssemblyChanges = {};
  const sameList = (a: number[][], b: number[][]): boolean => a.length === b.length && a.every((path) => includesPath(b, path));
  if (fields.explosion !== loaded.explosion) changes.explosion = fields.explosion;
  if (fields.arrangement !== loaded.arrangement) changes.arrangement = fields.arrangement;
  if (!sameList(fields.hidden, loaded.hidden)) changes.hidden = fields.hidden;
  if (section && !sameList(fields.nonSectioned, loaded.nonSectioned)) changes.nonSectioned = fields.nonSectioned;
  return Object.keys(changes).length === 0 ? null : changes;
}
