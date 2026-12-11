// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { GraphicsInterface } from "../desktop";

/** What the desktop shell started with, which a restart is needed to change. */
export interface GraphicsSettings {
  highPerformanceGpu: boolean;
  graphicsInterface: GraphicsInterface | null;
}

/** A restart is due while a setting differs from the start's; a change put back needs none. */
export function restartNeeded(started: GraphicsSettings, now: GraphicsSettings): boolean {
  return started.highPerformanceGpu !== now.highPerformanceGpu || started.graphicsInterface !== now.graphicsInterface;
}

/**
 * The files of the parts open, to be reopened: the paths of the work folder made absolute, each part
 * once, the parts without a file left out.
 */
export function reopenPaths(work: string | null, relatives: readonly (string | undefined)[]): string[] {
  if (!work) return [];
  const root = work.replace(/[\\/]+$/, "");
  const absolute = (path: string) => (/^([\\/]|[A-Za-z]:[\\/])/.test(path) ? path : `${root}/${path}`);
  return [...new Set(relatives.filter((path): path is string => !!path).map(absolute))];
}
