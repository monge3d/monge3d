// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyRef, FastenerFit, LibraryCategory, LibraryMember, LibraryStandard } from "../engine/types";

export const LIBRARY_CATEGORIES: readonly ("All" | LibraryCategory)[] = ["All", "Screws", "Nuts", "Washers", "Pins"];

/** The type a row of the Reuse Library carries when dragged, its value `{standard, name}` as JSON. */
export const LIBRARY_DRAG_TYPE = "application/x-monge3d-library-member";

/** What the Reuse Library shows: "" stands for any standard, size or length. */
export interface LibraryFilter {
  category: "All" | LibraryCategory;
  standard: string;
  size: string;
  length: number | null;
}

export const NO_FILTER: LibraryFilter = { category: "All", standard: "", size: "", length: null };

export interface LibraryEntry {
  standard: string;
  member: LibraryMember;
}

export function standardsOf(catalog: readonly LibraryStandard[], category: LibraryFilter["category"]): LibraryStandard[] {
  return catalog.filter((each) => category === "All" || each.category === category);
}

function shownStandards(catalog: readonly LibraryStandard[], filter: LibraryFilter): LibraryStandard[] {
  return standardsOf(catalog, filter.category).filter((each) => filter.standard === "" || each.standard === filter.standard);
}

/** The sizes of the standards shown, smallest diameter first. */
export function sizesOf(catalog: readonly LibraryStandard[], filter: LibraryFilter): string[] {
  const diameters = new Map<string, number>();
  for (const standard of shownStandards(catalog, filter)) for (const member of standard.members) if (!diameters.has(member.size)) diameters.set(member.size, member.d);
  return [...diameters.entries()].sort(([a, da], [b, db]) => da - db || a.localeCompare(b)).map(([size]) => size);
}

/** The lengths of the members of the standards shown and the size chosen, ascending; empty when none has a length. */
export function lengthsOf(catalog: readonly LibraryStandard[], filter: LibraryFilter): number[] {
  const lengths = new Set<number>();
  for (const standard of shownStandards(catalog, filter)) for (const member of standard.members) if (member.length !== null && (filter.size === "" || member.size === filter.size)) lengths.add(member.length);
  return [...lengths].sort((a, b) => a - b);
}

/** The filter with every choice the narrower ones no longer offer let go, so that a list is never empty for a stale choice. */
export function settledFilter(catalog: readonly LibraryStandard[], filter: LibraryFilter): LibraryFilter {
  const standard = standardsOf(catalog, filter.category).some((each) => each.standard === filter.standard) ? filter.standard : "";
  const withStandard = { ...filter, standard };
  const size = sizesOf(catalog, withStandard).includes(filter.size) ? filter.size : "";
  const withSize = { ...withStandard, size };
  const length = filter.length !== null && lengthsOf(catalog, withSize).includes(filter.length) ? filter.length : null;
  return { ...withSize, length };
}

/** The members the filter leaves, in the order of the catalog. */
export function matchingMembers(catalog: readonly LibraryStandard[], filter: LibraryFilter): LibraryEntry[] {
  return shownStandards(catalog, filter).flatMap((standard) =>
    standard.members.filter((member) => (filter.size === "" || member.size === filter.size) && (filter.length === null || member.length === filter.length)).map((member) => ({ standard: standard.standard, member })),
  );
}

/** A dragged row read back; null for anything else. */
export function draggedEntry(text: string): { standard: string; name: string } | null {
  try {
    const value = JSON.parse(text) as unknown;
    if (typeof value !== "object" || value === null) return null;
    const { standard, name } = value as Record<string, unknown>;
    return typeof standard === "string" && typeof name === "string" ? { standard, name } : null;
  } catch {
    return null;
  }
}

/** The length of a screw the dialog keeps when the lengths change: the same when still offered, else the one proposed. */
export function keptLength(lengths: readonly number[], chosen: number | null, proposed: number): number {
  return chosen !== null && lengths.includes(chosen) ? chosen : proposed;
}

/** The size the dialog keeps when the sizes change: the same when it still fits, else the one proposed. */
export function keptSize(sizes: readonly string[], chosen: string, proposed: string): string {
  return sizes.includes(chosen) ? chosen : proposed;
}

export interface FastenerDialog {
  doc: number;
  face: AssemblyRef;
  fit: FastenerFit;
  screw: string;
  size: string;
  length: number;
  washer: boolean;
  nut: boolean;
  reverse: boolean;
  error: string;
}

/** The standard and member a part name designates, null when it is no member of the library. */
export function libraryEntryNamed(catalog: readonly LibraryStandard[], name: string): LibraryEntry | null {
  for (const standard of catalog) {
    const member = standard.members.find((each) => each.name === name);
    if (member) return { standard: standard.standard, member };
  }
  return null;
}

/** Edit Reusable Component: a first-level component and the member it is to show, by its parameters. */
export interface ReusableDialog {
  doc: number;
  /** In the displayed assembly; the last id is the component in the assembly that holds it. */
  path: number[];
  /** The member it shows now. */
  current: string;
  /** Those of its category. */
  standards: LibraryStandard[];
  standard: string;
  size: string;
  length: number | null;
  /** Replace All Occurrences in Assembly: every component of the same member in the displayed tree, and what repeats them. */
  all: boolean;
  error: string;
}

/** A pattern or a mirror as far as what it repeats: an instance labelled `i,j` repeats the seed, `c<id>` and `.../<id>` repeat that id. */
interface Repeating {
  layout: string;
  seed?: number | readonly number[];
  instances: readonly { label: string; component: number }[];
}

/**
 * The component an edit of `id` changes: an instance of a pattern or a mirror copy goes back to what it
 * repeats, which brings it along. Null when that is not a first-level component, or when a mirror copy
 * shows a part of its own.
 */
export function editedComponent(parts: ReadonlyMap<number, string>, patterns: readonly Repeating[], id: number): number | null {
  let at = id;
  for (let step = 0; step <= patterns.length; step++) {
    let source: number | null | undefined;
    for (const pattern of patterns) {
      const instance = pattern.instances.find((each) => each.component === at);
      if (!instance) continue;
      const slash = instance.label.indexOf("/");
      const mirror = pattern.layout === "mirror";
      source = slash >= 0 ? Number(instance.label.slice(slash + 1)) : mirror ? Number(instance.label.slice(1)) : typeof pattern.seed === "number" ? pattern.seed : null;
      if (source !== null && mirror && parts.get(source) !== parts.get(at)) source = null;
      break;
    }
    if (source === undefined) return parts.has(at) ? at : null;
    if (source === null || !Number.isFinite(source)) return null;
    at = source;
  }
  return null;
}

const nearest = <T>(values: readonly T[], distance: (each: T) => number): T | undefined => values.reduce<T | undefined>((best, each) => (best === undefined || distance(each) < distance(best) ? each : best), undefined);

/** After a change of standard or size: a size or length the standard does not offer becomes its nearest. */
export function settledReusable(dialog: ReusableDialog): ReusableDialog {
  const table = dialog.standards.find((each) => each.standard === dialog.standard) ?? dialog.standards[0];
  if (!table) return dialog;
  const diameter = dialog.standards.flatMap((each) => each.members).find((member) => member.size === dialog.size)?.d ?? 0;
  const size = table.members.some((member) => member.size === dialog.size) ? dialog.size : (nearest(table.members, (member) => Math.abs(member.d - diameter))?.size ?? "");
  const lengths = table.members.filter((member) => member.size === size && member.length !== null).map((member) => member.length!);
  const length = nearest(lengths, (each) => Math.abs(each - (dialog.length ?? 0))) ?? null;
  return { ...dialog, standard: table.standard, size, length };
}

/** The member the parameters name, null when the table has none. */
export function reusableMember(dialog: ReusableDialog): LibraryMember | null {
  const table = dialog.standards.find((each) => each.standard === dialog.standard);
  return table?.members.find((member) => member.size === dialog.size && member.length === dialog.length) ?? null;
}
