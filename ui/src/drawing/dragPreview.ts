// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LaidAnnotation, LaidDimension, Vec2 } from "../engine/types";

/**
 * One request in flight at a time: what is asked meanwhile replaces what waits, and is sent when the one
 * in flight returns, so that a drag never queues more layouts than the engine gives back. What returns
 * after `stop` is dropped.
 */
export class LatestRequest<A, R> {
  private flying = false;
  private waiting: { asked: A } | null = null;
  private generation = 0;

  constructor(
    private readonly send: (asked: A) => Promise<R>,
    private readonly settle: (asked: A, result: R) => void,
  ) {}

  ask(asked: A): void {
    if (this.flying) this.waiting = { asked };
    else this.fly(asked);
  }

  stop(): void {
    this.generation += 1;
    this.flying = false;
    this.waiting = null;
  }

  private fly(asked: A): void {
    this.flying = true;
    const generation = this.generation;
    const land = () => {
      if (generation !== this.generation) return;
      this.flying = false;
      const next = this.waiting;
      this.waiting = null;
      if (next) this.fly(next.asked);
    };
    this.send(asked).then(
      (result) => {
        if (generation === this.generation) this.settle(asked, result);
        land();
      },
      land,
    );
  }
}

/** What the engine laid out for a drag that had gone `asked` from where it started. */
export interface DragLayout {
  kind: "dimension" | "annotation";
  id: number;
  asked: Vec2;
  dimensions: LaidDimension[];
  annotations: LaidAnnotation[];
}

/** The cursor has to go this far (sheet mm) for a move to count, to be laid out or to be made. */
export const DRAG_THRESHOLD = 0.3;

/** How far the cursor went past what the layout drawn was asked for: what the text still moves by. */
export const residual = (delta: Vec2, layout: DragLayout | null): Vec2 => (layout ? [delta[0] - layout.asked[0], delta[1] - layout.asked[1]] : delta);

/** The dimensions drawn: the members of the dimension dragged laid out where the drag has taken them. */
export function withDimensionLayout<T extends LaidDimension>(laid: T[], layout: DragLayout | null): T[] {
  if (layout?.kind !== "dimension" || layout.dimensions.length === 0) return laid;
  const out: T[] = [];
  let placed = false;
  for (const each of laid) {
    if (each.id !== layout.id) out.push(each);
    else if (!placed) {
      placed = true;
      out.push(...(layout.dimensions as T[]));
    }
  }
  return out;
}

/** A layout asked for during a drag: the dimension (its member `member`) or annotation `id`, gone `delta`, its position or origin then `to`. */
export interface DragAsk {
  doc: number;
  kind: "dimension" | "annotation";
  id: number;
  member?: number | undefined;
  delta: Vec2;
  to: Vec2;
}

/** The annotations drawn: the one dragged, or the frames attached to the dimension dragged, laid out where the drag has taken them. */
export function withAnnotationLayout<T extends LaidAnnotation>(laid: T[], layout: DragLayout | null): T[] {
  if (!layout || layout.annotations.length === 0) return laid;
  const moved = new Map(layout.annotations.map((each) => [each.id, each as T]));
  return laid.map((each) => moved.get(each.id) ?? each);
}

/** The lists of `revision`, or while they are being fetched those of the latest revision before it, so that what is drawn does not blink out. */
export function listsAt<T>(all: Record<string, T>, doc: number, sheet: number, revision: number): T | undefined {
  const exact = all[`${doc}:${sheet}:${revision}`];
  if (exact !== undefined) return exact;
  const prefix = `${doc}:${sheet}:`;
  let best: { revision: number; list: T } | undefined;
  for (const [key, list] of Object.entries(all)) {
    if (!key.startsWith(prefix)) continue;
    const earlier = Number(key.slice(prefix.length));
    if (earlier < revision && (!best || earlier > best.revision)) best = { revision: earlier, list };
  }
  return best?.list;
}
