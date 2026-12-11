// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** Animate Dimension: the values of one cycle, from the lower limit to the upper one in `steps` equal steps. */
export function animationValues(lower: number, upper: number, steps: number): number[] {
  const count = Math.max(1, Math.round(steps));
  return Array.from({ length: count + 1 }, (_, step) => (step === count ? upper : lower + ((upper - lower) * step) / count));
}

/** The frame shown at a tick of the playback, which runs up the cycle and back down without repeating its ends. */
export function frameAt(tick: number, frames: number): number {
  if (frames <= 1) return 0;
  const period = 2 * (frames - 1);
  const at = ((tick % period) + period) % period;
  return at < frames ? at : period - at;
}
