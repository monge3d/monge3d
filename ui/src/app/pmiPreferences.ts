// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

import type { PmiToleranceType } from "../engine/types";

/** Annotation Plane > Display: every candidate plane while placing, the active one only, or none. */
export type PlaneDisplay = "all" | "active" | "none";

/**
 * PMI Preferences: the defaults a new PMI takes, and how PMI are shown. They belong to the user, not
 * to the part: each PMI keeps its own values once made, so a part reads alike whoever opens it.
 */
export interface PmiPreferences {
  planeDisplay: PlaneDisplay;
  /** Decimal places of a new dimension. */
  precision: number;
  /** Tolerance of a new dimension, and its deviations. */
  tolerance: "none" | PmiToleranceType;
  upper: number;
  lower: number;
  /** Datum Label Starting Letter: the first letter a new datum feature symbol is offered. */
  datumStart: string;
  /** Show PMI Perpendicular to View Plane: a kept PMI seen edge-on is still drawn. */
  showEdgeOn: boolean;
}

/** The datum letters, I, O and Q left out as ISO 5459 does. */
export const DATUM_LETTERS = "ABCDEFGHJKLMNPRSTUVWXYZ";

const TOLERANCES = ["none", "equalBilateral", "bilateral", "unilateralPlus", "unilateralMinus", "limitsTwoLines", "basic"] as const;

export const PMI_PREFERENCE_DEFAULTS: PmiPreferences = { planeDisplay: "all", precision: 2, tolerance: "none", upper: 0.1, lower: -0.1, datumStart: "A", showEdgeOn: false };

const KEY = "monge3d.pmiPreferences";

/** What was saved, each value checked; anything unreadable falls back to its default. */
export function readPmiPreferences(saved: unknown): PmiPreferences {
  const given = (saved && typeof saved === "object" ? saved : {}) as Partial<Record<keyof PmiPreferences, unknown>>;
  const d = PMI_PREFERENCE_DEFAULTS;
  const finite = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
  return {
    planeDisplay: given.planeDisplay === "active" || given.planeDisplay === "none" || given.planeDisplay === "all" ? given.planeDisplay : d.planeDisplay,
    precision: Number.isInteger(given.precision) && (given.precision as number) >= 0 && (given.precision as number) <= 6 ? (given.precision as number) : d.precision,
    tolerance: TOLERANCES.find((each) => each === given.tolerance) ?? d.tolerance,
    upper: finite(given.upper, d.upper),
    lower: finite(given.lower, d.lower),
    datumStart: typeof given.datumStart === "string" && given.datumStart.length === 1 && DATUM_LETTERS.includes(given.datumStart) ? given.datumStart : d.datumStart,
    showEdgeOn: typeof given.showEdgeOn === "boolean" ? given.showEdgeOn : d.showEdgeOn,
  };
}

function load(): PmiPreferences {
  try {
    return readPmiPreferences(JSON.parse(localStorage.getItem(KEY) ?? "{}"));
  } catch {
    return PMI_PREFERENCE_DEFAULTS;
  }
}

let preferences: PmiPreferences | null = null;
let open = false;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

export const pmiPreferences = (): PmiPreferences => (preferences ??= load());

export function setPmiPreferences(patch: Partial<PmiPreferences>): void {
  preferences = readPmiPreferences({ ...pmiPreferences(), ...patch });
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences));
  } catch {
    // Kept for the session alone where the browser keeps nothing.
  }
  notify();
}

export const pmiPreferencesOpen = (): boolean => open;

export function togglePmiPreferences(to = !open): void {
  open = to;
  notify();
}

/** Calls `listener` whenever the preferences change or their page opens or closes. */
export function onPmiPreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePmiPreferences(): { preferences: PmiPreferences; open: boolean } {
  const current = useSyncExternalStore(onPmiPreferences, pmiPreferences);
  const shown = useSyncExternalStore(onPmiPreferences, pmiPreferencesOpen);
  return { preferences: current, open: shown };
}
