// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** Later redraws after a signal: a window surface rebuilt by the system can come back after the first frame. */
export const REDRAW_LATER_MS = [100, 500] as const;

interface Timers {
  setTimeout(handler: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

/**
 * Calls `redraw` whenever the window that shows a view may have lost what it presented: it is shown
 * again, restored, resized or focused, or the desktop shell says so (`onShown`). A view that draws only
 * when something changed would otherwise stay blank after the window comes back from being minimized.
 * Returns the function that stops listening.
 */
export function watchRedraw(view: Pick<Window, "addEventListener" | "removeEventListener"> & Timers & { document: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener"> }, redraw: () => void, onShown?: (callback: () => void) => () => void): () => void {
  const timers = new Set<number>();
  const signal = () => {
    redraw();
    for (const ms of REDRAW_LATER_MS) {
      const id = view.setTimeout(() => (timers.delete(id), redraw()), ms);
      timers.add(id);
    }
  };
  const visible = () => {
    if (view.document.visibilityState === "visible") signal();
  };
  const events = ["resize", "focus", "pageshow"] as const;
  for (const name of events) view.addEventListener(name, signal);
  view.document.addEventListener("visibilitychange", visible);
  const stopShown = onShown?.(signal);
  return () => {
    for (const name of events) view.removeEventListener(name, signal);
    view.document.removeEventListener("visibilitychange", visible);
    stopShown?.();
    for (const id of timers) view.clearTimeout(id);
    timers.clear();
  };
}
