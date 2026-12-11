// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BuildInfo } from "../build";

/** One line of the startup screen: "Loading <name> · <what>". */
export interface SplashLine {
  name: string;
  what: string;
  /** A shared library listed by the engine, played faster than the steps themselves. */
  quick?: boolean;
}

/** What the page tells the screen; the desktop shell carries the same events from the main window to its own. */
export type SplashEvent = { lines: SplashLine[] } | { ready: true };

export interface Timing {
  /** The screen stays at least this long from when it appeared, so that it is seen. */
  minimum: number;
  /** Between two steps. */
  step: number;
  /** All the shared libraries of one list together, however many. */
  quickTotal: number;
  /** "Ready" stays at least this long. */
  readyHold: number;
}

export const HUMAN: Timing = { minimum: 1200, step: 70, quickTotal: 600, readyHold: 220 };

export interface Clock {
  now(): number;
  later(run: () => void, ms: number): void;
}

const systemClock: Clock = { now: () => performance.now(), later: (run, ms) => void setTimeout(run, ms) };

/** "Version 0.0.1 · build 806 · 2026-11-08", the number and date of decision 150. */
export function versionLine(version: string, info: BuildInfo | null): string {
  if (!info) return `Version ${version} · build dev`;
  return `Version ${version} · build ${info.number}${info.dirty ? "+" : ""} · ${info.date.split(" ")[0]}`;
}

/** What a file the engine loaded is, from its name only. */
export function moduleKind(file: string): string {
  if (/^monge3d-engine(\.exe)?$/i.test(file)) return "engine";
  if (/^(lib)?TK[A-Za-z0-9]+[.-]/.test(file)) return "Open CASCADE";
  if (/^(lib)?slvs[.-]/i.test(file)) return "sketch solver";
  return "shared library";
}

/** The engine's own file comes first in its list and was already said when it answered. */
export function moduleLines(files: string[]): SplashLine[] {
  return files.filter((file) => moduleKind(file) !== "engine").map((file) => ({ name: file, what: moduleKind(file), quick: true }));
}

/**
 * Plays the lines one at a time as they come, then "Ready" once told and once every line was shown,
 * then `finish` when the minimum time is over. The bar grows with the lines shown and never goes back.
 */
export class Sequencer {
  private readonly queue: { line: SplashLine; wait: number }[] = [];
  private readonly started: number;
  private playing = false;
  private told = false;
  private over = false;
  private shown = 0;
  private bar = 0;

  constructor(
    private readonly show: (line: SplashLine, progress: number, ready: boolean) => void,
    private readonly finish: () => void,
    private readonly timing: Timing = HUMAN,
    private readonly clock: Clock = systemClock,
  ) {
    this.started = clock.now();
  }

  add(lines: SplashLine[]): void {
    const quick = lines.filter((line) => line.quick).length;
    const quickWait = quick > 0 ? Math.min(this.timing.step, this.timing.quickTotal / quick) : 0;
    for (const line of lines) this.queue.push({ line, wait: line.quick ? quickWait : this.timing.step });
    this.pump();
  }

  ready(): void {
    this.told = true;
    this.pump();
  }

  private pump(): void {
    if (this.playing || this.over) return;
    const next = this.queue.shift();
    if (next) {
      this.shown++;
      // Two parts are kept for what is still to come until the page says it is ready.
      const fraction = this.shown / (this.shown + this.queue.length + (this.told ? 1 : 2));
      this.bar = Math.max(this.bar, Math.min(0.95, fraction));
      this.show(next.line, this.bar, false);
      this.playing = true;
      this.clock.later(() => {
        this.playing = false;
        this.pump();
      }, next.wait);
      return;
    }
    if (!this.told) return;
    this.over = true;
    this.show({ name: "Ready", what: "" }, 1, true);
    const left = this.timing.minimum - (this.clock.now() - this.started);
    this.clock.later(() => this.finish(), Math.max(this.timing.readyHold, left));
  }
}
