// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2 } from "../engine/types";

const MARGIN = 12;

/**
 * Where a command dialog first appears in the graphics window: the corner it hides the fewest of
 * `points` in, on screen; the top left one on a tie, the usual place of a dialog.
 */
export function dialogCorner(points: readonly Vec2[], view: { width: number; height: number }, size: { width: number; height: number }): { left: number; top: number } {
  const right = Math.max(MARGIN, view.width - size.width - MARGIN);
  const bottom = Math.max(MARGIN, view.height - size.height - MARGIN);
  const corners = [
    { left: MARGIN, top: MARGIN },
    { left: MARGIN, top: bottom },
    { left: right, top: MARGIN },
    { left: right, top: bottom },
  ];
  const hidden = (corner: { left: number; top: number }) =>
    points.filter(([x, y]) => x >= corner.left - MARGIN && x <= corner.left + size.width + MARGIN && y >= corner.top - MARGIN && y <= corner.top + size.height + MARGIN).length;
  return corners.reduce((best, corner) => (hidden(corner) < hidden(best) ? corner : best));
}
