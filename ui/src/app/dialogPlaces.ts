// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a dialog was left: inside the main window, from its top left corner, or in a window of its own, in screen coordinates. */
export type DialogPlace = { left: number; top: number } | { screenX: number; screenY: number };

export const isDetachedPlace = (place: DialogPlace): place is { screenX: number; screenY: number } => "screenX" in place;

/** How far past an edge of the main window a dialog is dragged before it leaves it: a dialog pushed flush against the edge stays in. */
export const DETACH_MARGIN = 24;

/** The dialog at `left`, `top` would lie past an edge of a view of `width` by `height` by more than `DETACH_MARGIN`. */
export function leavesWindow(left: number, top: number, size: { width: number; height: number }, view: { width: number; height: number }): boolean {
  return left < -DETACH_MARGIN || top < -DETACH_MARGIN || left + size.width > view.width + DETACH_MARGIN || top + size.height > view.height + DETACH_MARGIN;
}

/**
 * A dialog dragged from `start` by `delta`: drawn clamped inside the view, and whether the place asked
 * lies past an edge by more than `DETACH_MARGIN`. Measured from where the drag began, never from the
 * clamped place, so that the overshoot of many small pointer moves adds up.
 */
export function dragPlace(start: { left: number; top: number }, delta: { x: number; y: number }, size: { width: number; height: number }, view: { width: number; height: number }) {
  const wanted = { left: start.left + delta.x, top: start.top + delta.y };
  return { wanted, place: clampToView(wanted, size, view), leaves: leavesWindow(wanted.left, wanted.top, size, view) };
}

/** `inner` lies wholly within `outer`. */
export const within = (inner: Rect, outer: Rect): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

const overlap = (a: Rect, b: Rect): number => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/**
 * The top left corner `rect` is moved to so that it lies on a screen: the screen holding the middle of
 * its top edge (its title bar), else the one it overlaps most, else the nearest, and wholly inside it,
 * its top left corner first when it is larger. With no screen known, `rect` stays.
 */
export function clampToScreens(rect: Rect, screens: readonly Rect[]): { x: number; y: number } {
  if (screens.length === 0) return { x: rect.x, y: rect.y };
  const grip = { x: rect.x + rect.width / 2, y: rect.y + 1 };
  const holding = screens.find((screen) => grip.x >= screen.x && grip.x < screen.x + screen.width && grip.y >= screen.y && grip.y < screen.y + screen.height);
  const distance = (screen: Rect) => Math.hypot(screen.x + screen.width / 2 - grip.x, screen.y + screen.height / 2 - grip.y);
  const screen =
    holding ??
    [...screens].sort((a, b) => overlap(rect, b) - overlap(rect, a) || distance(a) - distance(b))[0]!;
  return {
    x: Math.max(screen.x, Math.min(rect.x, screen.x + screen.width - rect.width)),
    y: Math.max(screen.y, Math.min(rect.y, screen.y + screen.height - rect.height)),
  };
}

/** `left`, `top` moved so that the dialog stays inside a view of `width` by `height`, its top left corner first. */
export function clampToView(place: { left: number; top: number }, size: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number } {
  return {
    left: Math.max(0, Math.min(place.left, view.width - size.width)),
    top: Math.max(0, Math.min(place.top, view.height - size.height)),
  };
}

const KEY = "monge3d.dialogPlaces";
let places: Map<string, DialogPlace> | null = null;

const valid = (place: unknown): place is DialogPlace => {
  if (typeof place !== "object" || place === null) return false;
  const numbers = (...keys: string[]) => keys.every((key) => Number.isFinite((place as Record<string, unknown>)[key]));
  return numbers("left", "top") || numbers("screenX", "screenY");
};

function loaded(): Map<string, DialogPlace> {
  if (places) return places;
  places = new Map();
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (typeof saved === "object" && saved !== null) for (const [title, place] of Object.entries(saved)) if (valid(place)) places.set(title, place);
  } catch {
    // An unreadable record only loses the places: every dialog opens where it first appears.
  }
  return places;
}

/** Where the dialog of this title was left, in this session or an earlier one. */
export const dialogPlace = (title: string): DialogPlace | undefined => loaded().get(title);

/** Kept for the next launch with `persist`, else for the session. */
export function rememberDialogPlace(title: string, place: DialogPlace, persist: boolean): void {
  const all = loaded();
  all.set(title, place);
  if (!persist) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(all)));
  } catch {
    // Kept for this session only.
  }
}

const RAIL_KEY = "monge3d.dialogRail";
let rail: { left: number; top: number } | null | undefined;

/**
 * Where the user last left a dialog in the page: a dialog never moved opens there, so that every
 * command's dialog comes to the same place, as on the reference's dialog rail.
 */
export function railPlace(): { left: number; top: number } | null {
  if (rail !== undefined) return rail;
  rail = null;
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RAIL_KEY) ?? "null");
    if (valid(saved) && !isDetachedPlace(saved)) rail = { left: saved.left, top: saved.top };
  } catch {
    // Unreadable: dialogs open at the top left corner of the graphics window.
  }
  return rail;
}

export function rememberRailPlace(place: { left: number; top: number }, persist: boolean): void {
  rail = place;
  if (!persist) return;
  try {
    localStorage.setItem(RAIL_KEY, JSON.stringify(place));
  } catch {
    // Kept for this session only.
  }
}

/**
 * The left edge for a dialog at `rect` so that it lies beside the dialogs already shown rather than
 * over them: right of the rightmost it overlaps, else left of it, else where it is.
 */
export function besideOthers(rect: Rect, others: readonly Rect[], viewWidth: number, gap = 8): number {
  let left = rect.x;
  for (let round = 0; round < others.length; round++) {
    const hit = others.find((other) => overlap({ ...rect, x: left }, other) > 0);
    if (!hit) return left;
    const right = hit.x + hit.width + gap;
    if (right + rect.width <= viewWidth) left = right;
    else if (hit.x - gap - rect.width >= 0) left = hit.x - gap - rect.width;
    else return rect.x;
  }
  return others.some((other) => overlap({ ...rect, x: left }, other) > 0) ? rect.x : left;
}

/** Preferences > Dialogs: every dialog opens again where it first appeared, at the top left corner of the graphics window. */
export function forgetDialogPlaces(): void {
  places = new Map();
  rail = null;
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(RAIL_KEY);
  } catch {
    // Forgotten for this session only.
  }
}

/** For tests: forget what was read, so that the record is read again. */
export function resetDialogPlaces(): void {
  places = null;
  rail = undefined;
}
