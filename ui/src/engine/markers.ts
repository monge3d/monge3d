// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The markers of a saved file and of the texts it keeps are written with `monge3d-` and read with
 * `forge3d-` as well, the working name: the browser autosave holds the open part as written before.
 */
const prefixes = ["monge3d-", "forge3d-"] as const;

/** Whether `value` is the marker `name` ("part", "assembly", "facets 1"). */
export const isMarker = (value: unknown, name: string): boolean => prefixes.some((prefix) => value === prefix + name);

/** Whether `text` starts with the marker `name`. */
export const startsWithMarker = (text: string, name: string): boolean => prefixes.some((prefix) => text.startsWith(prefix + name));
