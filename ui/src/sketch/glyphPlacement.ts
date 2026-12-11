// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2 } from "../engine/types";

/** Where a symbol beside a curve sits from its anchor, and the step between symbols that share one. */
export interface GlyphLayout {
  dx: number;
  dy: number;
  pitch: number;
}

export const GLYPH_LAYOUT: GlyphLayout = { dx: 12, dy: -11, pitch: 16 };

export interface Anchor {
  /** In sketch coordinates. */
  at: Vec2;
  /** The rank among symbols beside the same anchor; null for one drawn on its point or for a text centred on it. */
  slot: number | null;
}

/** The screen place of an anchored element, from the screen place of its anchor. */
export function screenPlace(anchor: Vec2, slot: number | null, layout: GlyphLayout): Vec2 {
  return slot === null ? anchor : [anchor[0] + layout.dx + slot * layout.pitch, anchor[1] + layout.dy];
}

/**
 * Keeps elements written over the view on their anchors while the camera moves: each change of view
 * redoes only the projections, written straight to the elements, without a render of the overlay.
 */
export class ViewFollower<T> {
  private readonly anchors = new Map<T, Anchor>();

  set(target: T, anchor: Anchor | null): void {
    if (anchor) this.anchors.set(target, anchor);
    else this.anchors.delete(target);
  }

  get size(): number {
    return this.anchors.size;
  }

  place(project: (at: Vec2) => Vec2 | null, write: (target: T, at: Vec2 | null) => void, layout: GlyphLayout = GLYPH_LAYOUT): void {
    for (const [target, { at, slot }] of this.anchors) {
      const screen = project(at);
      write(target, screen && screenPlace(screen, slot, layout));
    }
  }
}

/** Writes a place to an absolutely positioned element; one whose anchor is behind the eye is hidden. */
export function writePlace(element: HTMLElement, at: Vec2 | null): void {
  element.style.visibility = at ? "" : "hidden";
  if (!at) return;
  element.style.left = `${at[0]}px`;
  element.style.top = `${at[1]}px`;
}
