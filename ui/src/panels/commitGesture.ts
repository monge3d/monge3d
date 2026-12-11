// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

export interface CommitHooks<T> {
  /** The value shown while the gesture lasts, `null` once it ends with nothing to commit. */
  preview(value: T | null): void;
  commit(value: T): void;
  /** The value the document holds: settling on it commits nothing. */
  current(): T;
}

/**
 * A slider or a colour picker that changes the document: every position it passes through is a
 * preview, and only where it is let go is committed, as one step of undo. A key held down repeats
 * `input` and `change`; it commits once, when the key comes up. While the pointer is down, neither a
 * native `change` nor a lost focus ends the gesture: the browser sends both mid-drag when something else
 * takes the focus, and the drag goes on.
 */
export class CommitGesture<T> {
  private pending: { value: T } | null = null;
  private keyHeld = false;
  private pointerHeld = false;

  constructor(private readonly hooks: CommitHooks<T>) {}

  input(value: T): void {
    this.pending = { value };
    this.hooks.preview(value);
  }

  /** The native `change`: the pointer let go, or a value set at once. */
  change(): void {
    if (!this.keyHeld && !this.pointerHeld) this.settle();
  }

  pointerDown(): void {
    this.pointerHeld = true;
  }

  keyDown(): void {
    this.keyHeld = true;
  }

  keyUp(): void {
    this.keyHeld = false;
    this.settle();
  }

  /** The pointer let go: what is pending is committed, whatever the events seen before. */
  release(): void {
    this.pointerHeld = false;
    this.keyHeld = false;
    this.settle();
  }

  blur(): void {
    if (this.pointerHeld) return;
    this.keyHeld = false;
    this.settle();
  }

  private settle(): void {
    if (!this.pending) return;
    const { value } = this.pending;
    this.pending = null;
    if (Object.is(value, this.hooks.current())) this.hooks.preview(null);
    else this.hooks.commit(value);
  }
}
