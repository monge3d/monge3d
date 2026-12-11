// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

import type { KeptMeasurement, ListedMeasurement, Vec3 } from "../engine/types";
import { changeViews, engine } from "./controller";
import { store, type Measure } from "./store";
import { coordinates, inFrame } from "./measureItems";
import { formatLength, lengthLabel, type Units } from "./units";

/** How a measured number reads, from the pointer its term reads it at. */
export function keptFormat(key: string): "length" | "area" | "volume" | "mass" | "angle" | "number" {
  if (key.startsWith("/angle")) return "angle";
  const last = key.slice(key.lastIndexOf("/") + 1);
  if (last === "area") return "area";
  if (last === "volume") return "volume";
  if (last === "mass") return "mass";
  if (["distance", "length", "radius", "diameter"].includes(last)) return "length";
  return "number";
}

/** The text of a row as it reads now: its value measured again in the part's units, else the text taken. */
export function keptRowText(row: ListedMeasurement["rows"][number], key: string | undefined, units: Units): string {
  if (row.value === undefined || key === undefined) return row.text;
  const trim = (value: number, digits: number) => String(Number(value.toFixed(digits)));
  switch (keptFormat(key)) {
    case "length":
      return formatLength(row.value, units);
    case "area":
      return formatLength(row.value, units, 2);
    case "volume":
      return formatLength(row.value, units, 3);
    case "mass":
      return `${trim(row.value, 6)} kg`;
    case "angle":
      return `${trim(row.value, 4)} deg`;
    default:
      return trim(row.value, 4);
  }
}

/** `Measure (n)`, n one more than the highest kept. */
export function nextMeasurementName(kept: readonly { name: string }[]): string {
  const highest = kept.reduce((most, each) => Math.max(most, Number(/^Measure \((\d+)\)$/i.exec(each.name)?.[1] ?? 0)), 0);
  return `Measure (${highest + 1})`;
}

/**
 * What Display Annotation keeps of a measurement: every result as shown, the ones measured by the
 * engine with their terms when associative. A point result has no number to measure again.
 */
export function keptOf(measure: Pick<Measure, "results" | "at" | "associative" | "drawn">, name: string): KeptMeasurement | null {
  if (!measure.at || measure.results.length === 0) return null;
  const rows = measure.results.map((result) => ({
    label: result.label,
    text: result.value,
    ...(measure.associative && result.measure && result.measure.type !== "point" ? { terms: result.measure.terms } : {}),
  }));
  const leader = measure.associative ? measure.drawn?.leader : undefined;
  return { name, rows, ...(leader ? { leader } : {}), lines: [...(measure.drawn?.lines ?? [])], at: measure.at, associative: measure.associative, visible: true };
}

/**
 * The rows `Delta X, Y, Z` of a measurement kept with its leader, read again from the line the engine
 * moved, in the WCS as it is: the page works them out, the engine has no term for them.
 */
export function withLeaderDeltas(listed: ListedMeasurement[], kept: readonly KeptMeasurement[], frame: { x: Vec3; y: Vec3; normal: Vec3 } | null | undefined, units: Units): ListedMeasurement[] {
  const leads = new Set(kept.filter((each) => each.associative && each.leader).map((each) => each.name.toLowerCase()));
  return listed.map((each) => {
    if (!leads.has(each.name.toLowerCase()) || each.error || each.lines.length < 6) return each;
    const delta = [0, 1, 2].map((axis) => each.lines[axis + 3]! - each.lines[axis]!) as Vec3;
    const text = `${coordinates(inFrame(delta, frame), units)} ${lengthLabel(units)}`;
    return { ...each, rows: each.rows.map((row) => (row.label.endsWith("Delta X, Y, Z") ? { ...row, text } : row)) };
  });
}

/** The pointer each kept row was measured at, by measurement then row: what `keptRowText` formats with. */
function keysOf(kept: readonly KeptMeasurement[]): Map<string, (string | undefined)[]> {
  return new Map(kept.map((each) => [each.name.toLowerCase(), each.rows.map((row) => row.terms?.[0]?.key)]));
}

interface State {
  listed: ListedMeasurement[];
  keys: Map<string, (string | undefined)[]>;
}

let state: State = { listed: [], keys: new Map() };
const listeners = new Set<() => void>();

function set(next: State): void {
  state = next;
  for (const listener of listeners) listener();
}

export function useKeptMeasurements(): State {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

let asking = 0;

async function relist(): Promise<void> {
  const ask = ++asking;
  const { doc, document } = store.get();
  const kept = document?.measurements ?? [];
  if (doc === null || kept.length === 0) {
    set({ listed: [], keys: new Map() });
    return;
  }
  try {
    const listed = await engine.listMeasurements(doc);
    if (ask === asking) set({ listed: withLeaderDeltas(listed, kept, document?.wcs, document?.units ?? "mm"), keys: keysOf(kept) });
  } catch {
    if (ask === asking) set({ listed: kept.map((each) => ({ name: each.name, lines: each.lines, at: each.at, associative: each.associative, visible: each.visible, rows: each.rows.map((row) => ({ label: row.label, text: row.text })) })), keys: new Map() });
  }
}

let watchers = 0;
let unsubscribe: (() => void) | null = null;

/** Lists the kept measurements again whenever the part changes, while one window or more draws them. */
export function followKeptMeasurements(): () => void {
  if (watchers++ === 0) {
    let seen = store.get().document;
    unsubscribe = store.subscribe(() => {
      const next = store.get().document;
      if (next === seen) return;
      seen = next;
      void relist();
    });
    void relist();
  }
  return () => {
    if (--watchers === 0) {
      unsubscribe?.();
      unsubscribe = null;
    }
  };
}

/** Display Annotation, at OK or Apply: the measurement shown is kept with the part, one step of undo. */
export async function keepMeasurement(): Promise<boolean> {
  const { doc, document, measure } = store.get();
  if (doc === null || !measure) return false;
  const kept = keptOf(measure, nextMeasurementName(document?.measurements ?? []));
  if (!kept) return false;
  return changeViews((id) => engine.saveMeasurement(id, kept), kept.name, {});
}

function keptNamed(name: string): KeptMeasurement | undefined {
  return (store.get().document?.measurements ?? []).find((each) => each.name.toLowerCase() === name.toLowerCase());
}

export function setMeasurementVisible(name: string, visible: boolean): Promise<boolean> {
  const kept = keptNamed(name);
  if (!kept) return Promise.resolve(false);
  return changeViews((doc) => engine.saveMeasurement(doc, { ...kept, visible }), `${name} ${visible ? "shown" : "hidden"}`, {});
}

export function deleteMeasurement(name: string): Promise<boolean> {
  return changeViews((doc) => engine.deleteMeasurement(doc, name), `${name} deleted`, {});
}

/** The segments of a kept measurement, as pairs of points. */
export function segmentsOf(lines: readonly number[]): [Vec3, Vec3][] {
  const segments: [Vec3, Vec3][] = [];
  for (let k = 0; k + 5 < lines.length; k += 6) segments.push([[lines[k]!, lines[k + 1]!, lines[k + 2]!], [lines[k + 3]!, lines[k + 4]!, lines[k + 5]!]]);
  return segments;
}
