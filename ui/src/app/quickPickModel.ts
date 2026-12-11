// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SelectionScope } from "./assemblyModel";
import type { Target } from "./store";

/** The category buttons of the QuickPick window; there is no Annotations button, Monge3D has no annotation to list. */
export type QuickPickCategory = "all" | "construction" | "feature" | "body" | "component";

export const QUICKPICK_CATEGORIES: [QuickPickCategory, string][] = [
  ["all", "All Objects"],
  ["construction", "Construction Objects"],
  ["feature", "Features"],
  ["body", "Body Objects"],
  ["component", "Components"],
];

export function quickPickCategory(target: Target): Exclude<QuickPickCategory, "all"> {
  if (target.kind === "component") return "component";
  if (target.kind === "feature") return "feature";
  if (target.kind === "body" || target.kind === "face" || target.kind === "edge" || target.kind === "vertex") return "body";
  return "construction";
}

export const inCategory = (target: Target, category: QuickPickCategory): boolean => category === "all" || quickPickCategory(target) === category;

export const samePath = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((id, index) => b[index] === id);

/**
 * The components a hit at the occurrence `path` lies in, deepest first: the piece part, then each
 * assembly above it. The scope decides how deep one reaches: Within Work Part Only offers only the
 * components that are direct children of the work part (the first-level subassembly stands for a
 * component nested in it), Within Work Part and Components everything under the work
 * part, Entire Assembly everything. `work` is the work part's occurrence, empty for the assembly.
 */
export function componentChain(path: readonly number[], work: readonly number[], scope: SelectionScope): number[][] {
  const inside = work.every((id, index) => path[index] === id);
  if (scope !== "entire" && (!inside || path.length <= work.length)) return [];
  if (scope === "workPart") return [path.slice(0, work.length + 1)];
  const chain: number[][] = [];
  const shallowest = scope === "entire" ? 1 : work.length + 1;
  for (let length = path.length; length >= shallowest; length -= 1) chain.push(path.slice(0, length));
  return chain;
}

/** A component named so that its place in the assembly is clear: "Bracket (component of Sub-assembly A)". */
export function nestedComponentLabel(path: readonly number[], name: (path: readonly number[]) => string): string {
  const own = name(path);
  return path.length < 2 ? own : `${own} (component of ${name(path.slice(0, -1))})`;
}

/** A face, an edge or a vertex of a component, named with the feature that makes it and its owner. */
export function geometryInComponentLabel(kind: "face" | "edge" | "vertex", feature: string | null, owner: string): string {
  const what = kind === "face" ? "Face" : kind === "edge" ? "Edge" : "Vertex";
  return `${what}${feature ? ` of ${feature}` : ""} in ${owner}`;
}

/** One object under the cursor in a component: the pick and the occurrence path it falls in. */
export interface ComponentHit {
  target: Target;
  path: readonly number[];
}

/**
 * The QuickPick list of what lies under the cursor in the components of an assembly: the components
 * along each assembly path first, deepest first; then the geometry the step or filter accepts,
 * vertices, edges, faces, in ascending degree. `components` null offers no component, "top" only the top-level ones, which is
 * all that the assembly dialogs hold. `geometry` says what the step or filter accepts, scope included.
 */
export function assemblyCandidates(
  hits: readonly ComponentHit[],
  options: { components: "all" | "top" | null; geometry: (target: Target) => boolean; work: readonly number[]; scope: SelectionScope },
): Target[] {
  const found: Target[] = [];
  const offer = (target: Target) => {
    const same = (other: Target) => other.kind === target.kind && (target.kind === "component" && other.kind === "component" ? samePath(other.path, target.path) : other.id === target.id);
    if (!found.some(same)) found.push(target);
  };
  if (options.components) {
    for (const hit of hits) {
      const chain = componentChain(hit.path, options.work, options.scope);
      for (const path of options.components === "top" ? chain.filter((each) => each.length === 1) : chain) offer({ kind: "component", id: path.at(-1)!, path });
    }
  }
  for (const kind of ["vertex", "edge", "face", "datum", "axis"] as const) {
    for (const hit of hits) {
      if (hit.target.kind === kind && options.geometry(hit.target)) offer(hit.target);
    }
  }
  return found;
}

/** The name of an axis, a plane or the origin (no part) of a datum coordinate system, after the system's own name. */
export function csysPieceName(part: "X" | "Y" | "Z" | "XY" | "XZ" | "YZ" | undefined, system: string): string {
  return part === undefined ? `Origin of ${system}` : `${part} ${part.length === 2 ? "Plane" : "Axis"} of ${system}`;
}
