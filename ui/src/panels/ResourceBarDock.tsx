// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import * as app from "../app/controller";

/** What a press must not start a dock drag on: anything with a behaviour of its own. */
const OWN_BEHAVIOUR = 'button, input, select, textarea, a, label, li, tr, th, td, summary, [data-no-dock], [role="separator"], [role="tab"], [role="treeitem"], [role="row"], [role="option"], [role="button"], [role="checkbox"], [role="spinbutton"], [contenteditable="true"]';
const DRAG_THRESHOLD = 8;

/**
 * Pressing on an empty part of the resource bar and dragging it past the middle of the window docks
 * it on that side. The wrapper adds no box of its own. The pointer is captured by the wrapper, so
 * the release never reaches the graphics window; Escape or another button cancels the drag.
 */
export function ResourceBarDock({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<"left" | "right" | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);
  const sideAt = (x: number) => (x > window.innerWidth / 2 ? "right" : "left");
  const press = (event: ReactPointerEvent<HTMLDivElement>) => {
    const hit = event.target as HTMLElement;
    // A press on a scroll bar lands on the scroll container itself, beyond its content box.
    const onScrollBar = event.nativeEvent.offsetX >= hit.clientWidth || event.nativeEvent.offsetY >= hit.clientHeight;
    if (event.button !== 0 || hit.closest(OWN_BEHAVIOUR) || onScrollBar) return;
    const holder = event.currentTarget;
    const pointer = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let dragging = false;
    const finish = (side: "left" | "right" | null) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", abort);
      window.removeEventListener("pointerdown", other);
      window.removeEventListener("keydown", key, true);
      if (holder.hasPointerCapture?.(pointer)) holder.releasePointerCapture(pointer);
      cancel.current = null;
      setTarget(null);
      if (side !== null) app.setPreferences({ resourceBarSide: side });
    };
    const move = (moved: PointerEvent) => {
      if (!dragging && Math.hypot(moved.clientX - startX, moved.clientY - startY) < DRAG_THRESHOLD) return;
      if (!dragging) holder.setPointerCapture(pointer);
      dragging = true;
      setTarget(sideAt(moved.clientX));
    };
    const end = (ended: PointerEvent) => finish(dragging ? sideAt(ended.clientX) : null);
    const abort = () => finish(null);
    // The press that starts the drag reaches the window after this handler: only a later press cancels.
    const other = (pressed: PointerEvent) => pressed !== event.nativeEvent && finish(null);
    const key = (pressed: KeyboardEvent) => {
      if (pressed.key !== "Escape") return;
      pressed.stopPropagation();
      finish(null);
    };
    // On the window: before the threshold the pointer is not captured, and a fast first move leaves the bar.
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", abort);
    window.addEventListener("pointerdown", other);
    window.addEventListener("keydown", key, true);
    cancel.current = abort;
  };
  return (
    <div className="contents" onPointerDown={press}>
      {children}
      {target !== null && <div role="presentation" data-testid="dock-indicator" data-side={target} className={`pointer-events-none fixed inset-y-0 z-50 w-1/2 border-2 border-[var(--accent)] bg-[var(--accent)]/15 ${target === "right" ? "right-0" : "left-0"}`} />}
    </div>
  );
}
