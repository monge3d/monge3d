// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { isCurveType } from "../commands/model";
import type { LayerSettings, LayerStatus } from "../engine/types";

/** What a layer does to the objects on it: Work, Selectable, Visible Only and Invisible. */
export type LayerState = "work" | LayerStatus;

export const LAYER_COUNT = 256;

/** A part saved before layers has none: everything is on layer 1, the work layer. */
export function layerState(settings: LayerSettings | undefined, layer: number | undefined): LayerState {
  const on = layer ?? 1;
  if (on === (settings?.work ?? 1)) return "work";
  return settings?.statuses[String(on)] ?? "selectable";
}

export const layerDrawn = (state: LayerState): boolean => state !== "invisible";
export const layerSelectable = (state: LayerState): boolean => state === "work" || state === "selectable";

export interface LayerRow {
  layer: number;
  state: LayerState;
  /** The features on the layer, and the bodies that were moved to it on their own. */
  count: number;
}

/**
 * List of Layer Settings with "Layers with Objects": every layer that holds an object, the
 * work layer and those given a status, so that a layer made invisible stays in reach when it is emptied.
 */
export function layerRows(settings: LayerSettings | undefined, features: { id: number; layer?: number }[], bodies: { feature: number; layer?: number }[], all = false): LayerRow[] {
  const counts = new Map<number, number>();
  const add = (layer: number) => counts.set(layer, (counts.get(layer) ?? 0) + 1);
  const featureLayer = new Map(features.map((found) => [found.id, found.layer ?? 1]));
  for (const found of features) add(found.layer ?? 1);
  // A body is counted on its own only when it left the layer of the feature that made it.
  for (const body of bodies) if ((body.layer ?? 1) !== (featureLayer.get(body.feature) ?? 1)) add(body.layer ?? 1);
  const listed = new Set([...counts.keys(), settings?.work ?? 1, ...Object.keys(settings?.statuses ?? {}).map(Number)]);
  const layers = all ? Array.from({ length: LAYER_COUNT }, (_, k) => k + 1) : [...listed].sort((a, b) => a - b);
  return layers.map((layer) => ({ layer, state: layerState(settings, layer), count: counts.get(layer) ?? 0 }));
}

/** A layer typed by the user: a whole number from 1 to 256, or null. */
export function parseLayer(text: string): number | null {
  if (!/^\s*\d+\s*$/.test(text)) return null;
  const layer = Number(text);
  return layer >= 1 && layer <= LAYER_COUNT ? layer : null;
}

/** The rows of Show and Hide, in its order: the types of object of a part. */
export const SHOW_HIDE_TYPES = ["solidBody", "sheetBody", "sketch", "curve", "point", "csys", "datumPlane", "datumAxis"] as const;
export type ShowHideType = (typeof SHOW_HIDE_TYPES)[number];

export const SHOW_HIDE_LABELS: Record<ShowHideType, string> = {
  solidBody: "Solid Bodies",
  sheetBody: "Sheet Bodies",
  sketch: "Sketches",
  curve: "Curves",
  point: "Points",
  csys: "Coordinate Systems",
  datumPlane: "Datum Planes",
  datumAxis: "Datum Axes",
};

/** The type a feature's own object belongs to; null for a feature that shows as bodies, which go by their kind. */
export function featureShowHideType(type: string): ShowHideType | null {
  if (type === "sketch") return "sketch";
  if (type === "point") return "point";
  if (type === "datumCsys") return "csys";
  if (type === "datumPlane") return "datumPlane";
  if (type === "datumAxis") return "datumAxis";
  if (isCurveType(type)) return "curve";
  return null;
}
