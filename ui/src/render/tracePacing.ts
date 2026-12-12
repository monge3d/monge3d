// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A batch of path traced tiles is sized so that the GPU finishes it within `PASS_TARGET_MS`. A
 * driver or browser watchdog resets the graphics context when one submission runs for seconds
 * (some 0.6 s on an integrated card that the desktop compositor needs, 2 s on Windows), and the
 * first batches of a heavy scene are the longest: the very first is the smallest and the budget
 * grows only while batches come back short.
 */
export const PASS_TARGET_MS = 40;
export const FIRST_PASS_PIXELS = 128 * 128;
export const MIN_PASS_PIXELS = 32 * 32;
export const MAX_PASS_PIXELS = 4096 * 4096;
export const MAX_GRID = 64;
const GROWTH = 1.5;
/** A shrink lands below the proportional size, so that the next batch is short whatever the noise of the measure. */
const SHRINK_MARGIN = 0.75;

export class PassBudget {
  constructor(public pixels = FIRST_PASS_PIXELS) {}

  /**
   * `pixels` traced took `ms` from submission to the fence seen signalled. The fence is polled once a
   * frame, so a short batch reads as about a frame: growth asks for half the target, which a 60 Hz
   * poll can tell.
   */
  observe(pixels: number, ms: number): void {
    if (pixels <= 0) return;
    if (ms > PASS_TARGET_MS) this.pixels = Math.max(MIN_PASS_PIXELS, Math.floor(((pixels * PASS_TARGET_MS) / ms) * SHRINK_MARGIN));
    else if (ms <= PASS_TARGET_MS / 2 && pixels >= this.pixels / 2) this.pixels = Math.min(MAX_PASS_PIXELS, Math.floor(this.pixels * GROWTH));
  }

  /** Tiles a side for an image of `width` by `height`, each at most the budget unless the grid is at its bound. */
  grid(width: number, height: number): number {
    return Math.min(MAX_GRID, Math.max(1, Math.ceil(Math.sqrt((width * height) / this.pixels))));
  }

  /** How many tiles of `grid` a side go in one batch, never past the `left` of the sample under way. */
  tilesPerBatch(width: number, height: number, grid: number, left: number): number {
    const tile = Math.ceil(width / grid) * Math.ceil(height / grid);
    return Math.max(1, Math.min(left, Math.floor(this.pixels / tile)));
  }
}

/** Tiles of `grid` a side still to trace in a sample of which `samples` is the count so far. */
export function tilesLeft(samples: number, grid: number): number {
  const total = grid * grid;
  return Math.max(1, total - Math.round((samples - Math.floor(samples)) * total));
}

/** Losses of the graphics context in one run of Ray Traced Studio, within `LOSS_WINDOW_MS`, after which it stops for good. */
export const MAX_LOSSES = 3;
export const LOSS_WINDOW_MS = 120_000;
/** How long a lost context may take to come back before Ray Traced Studio says it stopped. */
export const RESTORE_WAIT_MS = 15_000;

/**
 * Whether Ray Traced Studio waits for a lost context and resumes in it. A reset caused by the
 * tracer itself would repeat at each resume, and Chromium turns the graphics card off for the page
 * after a few: past `MAX_LOSSES` in the window, it stops.
 */
export class ContextLosses {
  private times: number[] = [];

  lost(now: number): "wait" | "stop" {
    this.times = [...this.times.filter((at) => now - at < LOSS_WINDOW_MS), now];
    return this.times.length > MAX_LOSSES ? "stop" : "wait";
  }

  /** The budget a resumed tracer starts from: a quarter of the first for each loss counted. */
  resumeBudget(): number {
    return Math.max(MIN_PASS_PIXELS, FIRST_PASS_PIXELS / 4 ** this.times.length);
  }

  get count(): number {
    return this.times.length;
  }
}
