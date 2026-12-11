// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Frame } from "../engine/types";
import type { Block, Getter, Loader, RuleItem } from "./model";

/**
 * Face Finder of the synchronous commands (the reference modeler's Face Finder). A
 * relation checked goes in the list of faces as a `relatedFaces` rule, resolved at every replay.
 */
export type FinderRelation = "coplanar" | "coaxial" | "tangent" | "coplanarAxes" | "equalRadius" | "symmetric" | "offset" | "exactMatch" | "looseMatch";
export type FinderVariant = "related" | "results" | "clone";

export const RELATED: readonly [FinderRelation, string][] = [
  ["coaxial", "Coaxial"],
  ["tangent", "Tangent"],
  ["coplanar", "Coplanar"],
  ["coplanarAxes", "Coplanar Axes"],
  ["equalRadius", "Equal Radius"],
  ["symmetric", "Symmetric"],
  ["offset", "Offset"],
];
export const CLONES: readonly [FinderRelation, string][] = [
  ["exactMatch", "Exact Match"],
  ["looseMatch", "Loose Match"],
];
export const REFERENCES: [string, string][] = [
  ["absolute", "Absolute - Work Part"],
  ["wcs", "WCS - Work Part"],
];

export const FINDER_USE = "finder.use";
export const FINDER_REFERENCE = "finder.reference";
export const FINDER_TAB = "finder.tab";
export const relationKey = (relation: FinderRelation) => `finder.${relation}`;

export const relationsOf = (variant: FinderVariant) => (variant === "clone" ? CLONES : RELATED);
export const switchLabel = (variant: FinderVariant) => (variant === "related" ? "Find Related Face" : variant === "clone" ? "Find Clone" : "Use Face Finder");
export const tabsOf = (variant: FinderVariant): string[] => (variant === "clone" ? ["Found"] : [variant === "related" ? "Found" : "Results", "Settings", "Reference"]);

export function finderDefaults(variant: FinderVariant): Record<string, string> {
  return { [FINDER_USE]: variant === "results" ? "true" : "", [FINDER_REFERENCE]: "absolute" };
}

/** The Face Finder group, after the group of the faces it starts from. */
export function finderBlock(variant: FinderVariant, faces = "faces"): Block {
  return { title: "Face Finder", rows: [{ row: "faceFinder", id: "finder", faces, variant }] };
}

export function enabledRelations(values: Record<string, string>, variant: FinderVariant): FinderRelation[] {
  if (values[FINDER_USE] !== "true") return [];
  return relationsOf(variant)
    .map(([relation]) => relation)
    .filter((relation) => values[relationKey(relation)] === "true");
}

/** The frame Symmetric is about, absent for the absolute one. */
export function referenceFrame(values: Record<string, string>, wcs: Frame | null | undefined): Frame | undefined {
  return values[FINDER_REFERENCE] === "wcs" && wcs ? wcs : undefined;
}

/** The rule the checked relations make of the faces picked, or null when none is checked. */
export function finderRule(values: Record<string, string>, variant: FinderVariant, seeds: readonly unknown[], wcs: Frame | null | undefined): RuleItem | null {
  const relations = enabledRelations(values, variant);
  const names = seeds.filter((seed): seed is string => typeof seed === "string");
  if (relations.length === 0 || names.length === 0) return null;
  const reference = variant === "clone" ? undefined : referenceFrame(values, wcs);
  return { type: "rule", rule: "relatedFaces", seeds: names, relations, ...(reference ? { reference } : {}) } as unknown as RuleItem;
}

/** The faces of a Getter with the Face Finder rule after them. */
export function withFinder(get: Getter, variant: FinderVariant, faces: { faces: unknown[]; body?: string }): { faces: unknown[]; body?: string } {
  const rule = finderRule(get.state.values, variant, faces.faces, get.context.wcs);
  return rule ? { ...faces, faces: [...faces.faces, rule] } : faces;
}

const isFinderRule = (item: unknown): item is { rule: string; relations?: string[]; reference?: Frame } =>
  typeof item === "object" && item !== null && (item as { type?: unknown }).type === "rule" && (item as { rule?: unknown }).rule === "relatedFaces";

/** Sets the Face Finder from the rule a feature stored, and gives the faces without it. */
export function loadFinder<T extends { faces?: unknown[] }>(load: Loader, variant: FinderVariant, p: T): T {
  const rule = (p.faces ?? []).find(isFinderRule);
  load.set(FINDER_USE, variant === "results" || rule !== undefined);
  load.set(FINDER_REFERENCE, rule?.reference ? "wcs" : "absolute");
  for (const [relation] of relationsOf(variant)) load.set(relationKey(relation), rule?.relations?.includes(relation) ?? false);
  return rule ? { ...p, faces: (p.faces ?? []).filter((item) => !isFinderRule(item)) } : p;
}

export interface FinderGroup {
  relation: FinderRelation;
  ids: number[];
}

/** The faces the checked relations add, without those picked. */
export function foundFaces(groups: readonly FinderGroup[], relations: readonly FinderRelation[], picked: readonly number[]): number[] {
  const found = new Set<number>();
  for (const group of groups) if (relations.includes(group.relation)) for (const id of group.ids) found.add(id);
  for (const id of picked) found.delete(id);
  return [...found].sort((a, b) => a - b);
}
