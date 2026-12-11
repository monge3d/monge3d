// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** From the request to the first traced image: the module loaded, the scene built, the shaders compiled, the first pass drawn. */
export type RayTracePhase = "load" | "scene" | "compile" | "first";

const ORDER: readonly RayTracePhase[] = ["load", "scene", "compile", "first"];

/** Each phase timed from the end of the one before it, once; a phase marked out of order marks those it skipped as taking nothing. */
export class RayTraceTimes {
  private last: number;
  private readonly spent = new Map<RayTracePhase, number>();
  /** The first sample was asked for: from then on, a tracer that is not compiling has its shaders. */
  sampled = false;

  constructor(private readonly start = performance.now()) {
    this.last = start;
  }

  mark(phase: RayTracePhase, now = performance.now()): void {
    if (this.spent.has(phase)) return;
    for (const each of ORDER.slice(0, ORDER.indexOf(phase))) if (!this.spent.has(each)) this.spent.set(each, 0);
    this.spent.set(phase, now - this.last);
    this.last = now;
  }

  has(phase: RayTracePhase): boolean {
    return this.spent.has(phase);
  }

  /** Milliseconds per phase marked, rounded. */
  phases(): Partial<Record<RayTracePhase, number>> {
    return Object.fromEntries([...this.spent].map(([phase, ms]) => [phase, Math.round(ms)]));
  }

  summary(): string {
    const parts = ORDER.filter((phase) => this.spent.has(phase)).map((phase) => `${phase} ${Math.round(this.spent.get(phase)!)} ms`);
    return `${parts.join(", ")}, total ${Math.round(this.last - this.start)} ms`;
  }
}
