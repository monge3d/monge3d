// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// Monge3D makes Apply the default action of a dialog once it has been pressed: the middle mouse button
// and Enter then create one more object and keep the dialog open, until it is closed. Each dialog,
// by its title, holds its own: Enter in another dialog open beside it must not apply this one.

const holds = new Map<string, () => void>();

/** Makes `run` the default action of the dialog titled `dialog` until the returned function is called. */
export function holdDefaultApply(dialog: string, run: () => void): () => void {
  holds.set(dialog, run);
  return () => {
    if (holds.get(dialog) === run) holds.delete(dialog);
  };
}

export const defaultIsApply = (dialog: string): boolean => holds.has(dialog);

/** Runs Apply when it is the default action of the dialog titled `dialog`; false when OK is. */
export function runDefaultApply(dialog: string): boolean {
  const run = holds.get(dialog);
  run?.();
  return run !== undefined;
}
