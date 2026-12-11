// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyComponent, AssemblyConstraint, ComponentPosition } from "../engine/types";
import { constraintInError, navigatorRows } from "./assemblyModel";

/** The groupings of the Constraint Navigator, chosen from the context menu of its Name header. */
export type ConstraintGrouping = "constraints" | "constraintStatus" | "components" | "componentStatus" | "componentLevel";
export const GROUPINGS: [ConstraintGrouping, string][] = [
  ["constraints", "Group by Constraints"],
  ["constraintStatus", "Group by Constraint Status"],
  ["components", "Group by Components"],
  ["componentStatus", "Group by Component Status"],
  ["componentLevel", "Group by Component Level"],
];

/** Creation order is the order of the ids the engine gives. */
export type ConstraintSort = "creation" | "name" | "status";

export type StatusFolder = "OK" | "Error" | "Warning" | "Info";
const FOLDER_ORDER: StatusFolder[] = ["OK", "Error", "Warning", "Info"];

/**
 * The folder of Group by Constraint Status. A redundant constraint, consistent with
 * the others, goes under Warning; suppressed and inactive ones, which are not solved, go under Info.
 */
export function statusFolderOf(constraint: Pick<AssemblyConstraint, "status" | "suppressed">): StatusFolder {
  if (constraint.suppressed || constraint.status === "suppressed" || constraint.status === "inactive") return "Info";
  if (constraintInError(constraint.status)) return "Error";
  if (constraint.status === "redundant") return "Warning";
  return "OK";
}

const POSITION_FOLDERS: [ComponentPosition | "none", string][] = [
  ["fixed", "fixed"],
  ["fullyConstrained", "fully constrained"],
  ["partiallyConstrained", "partially constrained"],
  ["unconstrained", "unconstrained"],
  ["suppressed", "suppressed"],
  ["none", "not analysed"],
];

export type ConstraintNode =
  | { kind: "folder"; key: string; label: string; children: ConstraintNode[] }
  | { kind: "constraint"; key: string; id: number; children: ConstraintNode[] }
  | { kind: "component"; key: string; path: number[]; children: ConstraintNode[] };

/** The components a constraint holds, each once, the assembly itself (an empty path) included. */
export function constrainedPaths(constraint: Pick<AssemblyConstraint, "a" | "b">): number[][] {
  const paths: number[][] = [];
  for (const ref of [constraint.a, constraint.b]) {
    if (!ref) continue;
    const path = [...(ref.occurrence ?? [])];
    if (!paths.some((each) => sameKey(each, path))) paths.push(path);
  }
  return paths;
}

const sameKey = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((id, index) => b[index] === id);
const pathKey = (path: readonly number[]) => path.join("/");

export function sortConstraints(constraints: readonly AssemblyConstraint[], sort: ConstraintSort, title: (constraint: AssemblyConstraint) => string): AssemblyConstraint[] {
  const sorted = [...constraints].sort((a, b) => a.id - b.id);
  if (sort === "creation") return sorted;
  const keys = new Map<number, string | number>(sorted.map((constraint) => [constraint.id, sort === "name" ? title(constraint) : FOLDER_ORDER.indexOf(statusFolderOf(constraint))]));
  const keyOf = (constraint: AssemblyConstraint) => keys.get(constraint.id)!;
  return sort === "name" ? sorted.sort((a, b) => String(keyOf(a)).localeCompare(String(keyOf(b)))) : sorted.sort((a, b) => Number(keyOf(a)) - Number(keyOf(b)));
}

/**
 * The tree of the Constraint Navigator for a grouping. Components come in the order of the Assembly
 * Navigator, the assembly itself first when a constraint refers to its own datums: it is never filed
 * in a component status or level folder. Folders with nothing in them are left out, and each folder
 * says how many nodes it holds. `name` of the empty path is the name of the displayed assembly.
 */
export function constraintTree(
  constraints: readonly AssemblyConstraint[],
  components: readonly AssemblyComponent[],
  grouping: ConstraintGrouping,
  sort: ConstraintSort,
  title: (constraint: AssemblyConstraint) => string,
  name: (path: readonly number[]) => string,
): ConstraintNode[] {
  const sorted = sortConstraints(constraints, sort, title);
  const leaf = (constraint: AssemblyConstraint, under: string): ConstraintNode => ({ kind: "constraint", key: `${under}c${constraint.id}`, id: constraint.id, children: [] });
  const folder = (key: string, label: string, children: ConstraintNode[]): ConstraintNode => ({ kind: "folder", key, label: `${label} (${children.length})`, children });

  if (grouping === "constraints" || grouping === "constraintStatus") {
    const node = (constraint: AssemblyConstraint, under: string): ConstraintNode => ({
      ...leaf(constraint, under),
      children: constrainedPaths(constraint).map((path) => ({ kind: "component", key: `${under}c${constraint.id}/p${pathKey(path)}`, path, children: [] })),
    });
    if (grouping === "constraints") return sorted.map((constraint) => node(constraint, ""));
    return FOLDER_ORDER.flatMap((status) => {
      const held = sorted.filter((constraint) => statusFolderOf(constraint) === status);
      return held.length === 0 ? [] : [folder(`s${status}`, `Status=${status}`, held.map((constraint) => node(constraint, `s${status}/`)))];
    });
  }

  const order = new Map(navigatorRows(components).map(({ component }, index) => [pathKey(component.path), index]));
  const paths: number[][] = [];
  for (const constraint of sorted) for (const path of constrainedPaths(constraint)) if (!paths.some((each) => sameKey(each, path))) paths.push(path);
  paths.sort((a, b) => (order.get(pathKey(a)) ?? -1) - (order.get(pathKey(b)) ?? -1));
  const componentNode = (path: number[], under: string): ConstraintNode => {
    const key = `${under}p${pathKey(path)}`;
    return { kind: "component", key, path, children: sorted.filter((constraint) => constrainedPaths(constraint).some((each) => sameKey(each, path))).map((constraint) => leaf(constraint, `${key}/`)) };
  };

  if (grouping === "components") return paths.map((path) => componentNode(path, ""));
  const top = paths.filter((path) => path.length === 0).map((path) => componentNode(path, "a/"));
  if (grouping === "componentStatus") {
    const byPath = new Map(navigatorRows(components).map(({ component }) => [pathKey(component.path), component]));
    const positionOf = (path: number[]): ComponentPosition | "none" => {
      const found = byPath.get(pathKey(path));
      return found?.suppressed ? "suppressed" : (found?.position ?? "none");
    };
    return [
      ...top,
      ...POSITION_FOLDERS.flatMap(([position, label]) => {
        const held = paths.filter((path) => path.length > 0 && positionOf(path) === position);
        return held.length === 0 ? [] : [folder(`k${position}`, `Status=${label}`, held.map((path) => componentNode(path, `k${position}/`)))];
      }),
    ];
  }
  const parents: number[][] = [];
  for (const path of paths) {
    const parent = path.slice(0, -1);
    if (path.length > 0 && !parents.some((each) => sameKey(each, parent))) parents.push(parent);
  }
  return [
    ...top,
    ...parents.map((parent) => {
      const key = `l${pathKey(parent)}`;
      return folder(key, `Child Components of ${name(parent)}`, paths.filter((path) => path.length > 0 && sameKey(path.slice(0, -1), parent)).map((path) => componentNode(path, `${key}/`)));
    }),
  ];
}

/** Every node key of a tree, folders and nodes with children, for Expand All. */
export function branchKeys(nodes: readonly ConstraintNode[]): string[] {
  return nodes.flatMap((node) => (node.children.length > 0 ? [node.key, ...branchKeys(node.children)] : []));
}

/** The mark of the Position column of the Assembly Navigator, for a component node. */
export function positionMark(position: ComponentPosition | undefined): string {
  if (position === "fixed") return "Fixed";
  if (position === "unconstrained") return "○";
  if (position === "fullyConstrained") return "●";
  if (position === "partiallyConstrained") return "◐";
  return "";
}
