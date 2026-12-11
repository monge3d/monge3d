// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { start, tour } from "./looktour.js";

/**
 * The visual review of `looktour` in French, where labels are longest.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string, options?: object) => Promise<void>} shot
 */
export default async function lookfrench(page, shot) {
  await start(page);
  await tour(page, shot, "fr", { extras: true });
}

export const locale = "fr-FR";
