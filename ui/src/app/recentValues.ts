// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

const KEPT = 5;
const recent = new Map<string, string[]>();

/** A field of every set of a dialog shares its recent values: `radius.1` and `vradius.1.0` are `radius` and `vradius`. */
const keyOf = (kind: string, id: string): string => `${kind}:${id.replace(/(\.\d+)+$/, "")}`;

/** The values a field of a dialog of kind `kind` took when it was last confirmed, latest first, for the session. */
export function recentValues(kind: string, id: string): readonly string[] {
  return recent.get(keyOf(kind, id)) ?? [];
}

/** Records the values of a confirmed dialog; `isValue` keeps the fields that are numbers or formulas. */
export function recordValues(kind: string, values: Record<string, string>, isValue: (text: string) => boolean): void {
  for (const [id, raw] of Object.entries(values)) {
    const text = raw.trim();
    if (text === "" || !isValue(text)) continue;
    const key = keyOf(kind, id);
    recent.set(key, [text, ...(recent.get(key) ?? []).filter((kept) => kept !== text)].slice(0, KEPT));
  }
}

export function forgetRecentValues(): void {
  recent.clear();
}
