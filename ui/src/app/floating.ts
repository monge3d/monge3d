// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { desktop } from "../desktop";

let inPage = false;

/**
 * Floating frames exist on the desktop only: a browser page has no second frame, so their commands
 * are absent there, not greyed. The development hook draws them inside the page instead, so that
 * the visual bench plays their logic in a browser.
 */
export const canFloat = (): boolean => desktop !== undefined || inPage;
export const floatsInPage = (): boolean => inPage && desktop === undefined;

const roots = new Map<number, HTMLElement>();

/** The element each floating frame renders its groups into, in its own document on the desktop. */
export function registerFloatRoot(frame: number, root: HTMLElement | null): void {
  if (root) roots.set(frame, root);
  else roots.delete(frame);
}

export const floatRoot = (frame: number): HTMLElement | undefined => roots.get(frame);

/** The floating frame `node` lies in, or null for the main frame. */
export function frameOfNode(node: Node | null | undefined): number | null {
  if (!node) return null;
  for (const [frame, root] of roots) if (root.contains(node)) return frame;
  return null;
}

/** The first element matching `selector` in the main page, else in a floating frame, whose document is not the page's on the desktop. */
export function inAnyFrame(selector: string): Element | null {
  const found = document.querySelector(selector);
  if (found) return found;
  for (const root of roots.values()) {
    const inFrame = root.querySelector(selector);
    if (inFrame) return inFrame;
  }
  return null;
}

/**
 * Where a menu opened from `node` is placed: the root of its floating frame, or the graphics area of
 * the main frame; menu coordinates are relative to it.
 */
export function menuOrigin(node: Node | null | undefined): { frame: number | null; element: Element | null } {
  const frame = frameOfNode(node);
  return { frame, element: frame === null ? document.querySelector("main") : (roots.get(frame) ?? null) };
}

if (import.meta.env.DEV && typeof window !== "undefined") {
  Object.assign(window, {
    __monge3dFloat: {
      inPage: (on = true) => {
        inPage = on;
      },
    },
  });
}
