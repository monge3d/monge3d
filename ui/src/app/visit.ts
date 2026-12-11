// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

const VISIT_KEY = "monge3d.visit";

/**
 * Whether this page is a reload of one already shown in the same tab or window, rather than a new
 * start. `launch`, given by the desktop program at each start, guards against a session storage the
 * shell would keep across starts.
 */
export function reloadedVisit(storage: Storage | undefined, launch?: string): boolean {
  const mark = launch ?? "1";
  try {
    if (!storage) return false;
    const seen = storage.getItem(VISIT_KEY);
    storage.setItem(VISIT_KEY, mark);
    return seen === mark;
  } catch {
    return false;
  }
}
