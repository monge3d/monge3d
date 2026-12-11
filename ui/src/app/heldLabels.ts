// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** Objects of a step that read the same are numbered, in the order they were picked: "Face of Body (1) 2". */
export function heldLabels(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  const total = new Map<string, number>();
  for (const name of names) total.set(name, (total.get(name) ?? 0) + 1);
  return names.map((name) => {
    if (total.get(name) === 1) return name;
    const order = (seen.get(name) ?? 0) + 1;
    seen.set(name, order);
    return `${name} ${order}`;
  });
}
