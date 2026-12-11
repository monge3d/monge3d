// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PickKind } from "../viewport/picking";
import type { AppState, TypeFilter } from "./store";

/** The selection settings each open part holds for itself: a part opened or created starts on `SELECTION_DEFAULTS`. */
export type PartSelection = Pick<AppState, "typeFilter" | "typeFilters" | "selectionScope" | "selectionPriority">;

export const SELECTION_DEFAULTS: PartSelection = { typeFilter: "none", typeFilters: null, selectionScope: "entire", selectionPriority: "feature" };

/** What a part left keeps: the filter chosen by the user, not the one a dialog step put in its place (`beforeStep`). */
export function partSelection(state: PartSelection & { stepFilters: TypeFilter[] | null }, beforeStep: Pick<PartSelection, "typeFilter" | "typeFilters"> | null): PartSelection {
  const filter = state.stepFilters !== null && beforeStep ? beforeStep : { typeFilter: state.typeFilter, typeFilters: state.typeFilters };
  return { ...filter, selectionScope: state.selectionScope, selectionPriority: state.selectionPriority };
}

/** The types the Type Filter lets through, in the order a click tries them. */
export const filtersOf = (state: { typeFilter: TypeFilter; typeFilters: TypeFilter[] | null }): TypeFilter[] => state.typeFilters ?? [state.typeFilter];

/** What the cursor may designate under each type of the Type Filter. */
export const FILTER_KINDS: Record<string, PickKind[]> = { feature: ["face", "curve", "sketch", "datum", "axis", "edge", "vertex"], body: ["face"], face: ["face"], edge: ["edge"], datum: ["datum", "axis"], datumPlane: ["datum"], datumAxis: ["axis"], csys: ["datum", "axis", "vertex"], sketch: ["curve", "sketch"], curve: ["edge"], point: ["vertex"], component: ["face", "edge"] };

/**
 * The types of the Type Filter a command step can use: those naming something the step takes
 * (`kinds`, and bodies only where it takes bodies). None of them usable, the step ignores the filter
 * (`["none"]`) rather than leave nothing selectable.
 */
export function filtersInStep(filters: readonly TypeFilter[], kinds: readonly PickKind[], takesBodies: boolean): TypeFilter[] {
  if (filters.includes("none")) return ["none"];
  const usable = filters.filter((filter) => (filter !== "body" || takesBodies) && FILTER_KINDS[filter]!.some((kind) => kind !== "handle" && kinds.includes(kind)));
  return usable.length > 0 ? usable : ["none"];
}

/** The kinds left to the cursor once the filters narrow them; a drag handle always stays. */
export function narrowKinds(filters: readonly TypeFilter[], kinds: readonly PickKind[]): Set<PickKind> {
  if (filters.includes("none")) return new Set(kinds);
  return new Set(kinds.filter((kind) => kind === "handle" || filters.some((filter) => FILTER_KINDS[filter]!.includes(kind))));
}

/**
 * The first answer, in the order of the filters, that designates something. `undefined` (left to
 * the displayed part) wins over null (refused) when no filter designates anything.
 */
export function firstAccepted<T>(filters: readonly TypeFilter[], resolve: (filter: TypeFilter) => T | null | undefined): T | null | undefined {
  let left: null | undefined = null;
  for (const filter of filters) {
    const found = resolve(filter);
    if (found !== null && found !== undefined) return found;
    if (found === undefined) left = undefined;
  }
  return left;
}

/** The types ticked in Multiple Types as the store holds them: one alone is the plain filter, none is no filter. */
export function chosenFilters(ticked: readonly TypeFilter[]): { typeFilter: TypeFilter; typeFilters: TypeFilter[] | null } {
  const types = ticked.filter((type, index) => type !== "none" && ticked.indexOf(type) === index);
  if (types.length === 0) return { typeFilter: "none", typeFilters: null };
  return { typeFilter: types[0]!, typeFilters: types.length > 1 ? types : null };
}

/** Each object once, in the order first met. */
export function uniqueBy<T>(items: readonly T[], same: (a: T, b: T) => boolean): T[] {
  const out: T[] = [];
  for (const item of items) if (!out.some((other) => same(other, item))) out.push(item);
  return out;
}
