// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2, Vec3 } from "../engine/types";

export type Projection = (at: Vec3) => Vec2 | null;

/** Writes the screen places of an element's model points to it; a place is null for a point behind the eye. */
export type PlaceWriter<T> = (target: T, screens: (Vec2 | null)[]) => void;

/**
 * Keeps elements written over the view on their points of the model while the camera moves: each
 * change of view redoes only the projections and writes them straight to the elements, without a
 * render, so that they are in place before the frame the change belongs to is drawn.
 */
export class ScreenFollower<T> {
  private readonly followed = new Map<T, { points: readonly Vec3[]; write: PlaceWriter<T> }>();

  constructor(private project: Projection) {}

  /** Follows `target` from now on, written at once with the current view. */
  follow(target: T, points: readonly Vec3[], write: PlaceWriter<T>): void {
    this.followed.set(target, { points, write });
    write(target, points.map(this.project));
  }

  forget(target: T): void {
    this.followed.delete(target);
  }

  get size(): number {
    return this.followed.size;
  }

  place(project: Projection = this.project): void {
    this.project = project;
    for (const [target, { points, write }] of this.followed) write(target, points.map(project));
  }
}
