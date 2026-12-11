// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

export interface BuildInfo {
  number: number;
  commit: string;
  dirty: boolean;
  date: string;
  /** The release version, YYYY.WW or YYYY.WW.N, in a release build only. */
  version?: string;
}

declare const __MONGE3D_BUILD__: BuildInfo | null;
declare const __MONGE3D_VERSION__: string;

// Vitest runs without the vite define.
export const build: BuildInfo | null = typeof __MONGE3D_BUILD__ === "undefined" ? null : __MONGE3D_BUILD__;

/** The release version of a release build, else the version `ui/package.json` gives. */
export const version: string = typeof __MONGE3D_VERSION__ === "undefined" ? "dev" : __MONGE3D_VERSION__;

/** "Build 506 · 2026-11-03 12:11", with a "+" when the tree differed from its commit. */
export function buildLabel(info: BuildInfo | null = build): string {
  if (!info) return "Build dev";
  return `Build ${info.number}${info.dirty ? "+" : ""} · ${info.date}`;
}
