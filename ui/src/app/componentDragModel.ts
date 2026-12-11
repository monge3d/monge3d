// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Matrix4, Quaternion, Vector3 } from "three";

import type { AssemblyComponent, ComponentFreedom, DragResult, Vec3 } from "../engine/types";
import { motionBetween } from "./moveDragModel";
import { movedBy } from "./spaceMoveModel";

/**
 * The level components are moved at: the work part when it holds components of its own, else the
 * displayed assembly, as the engine sends constraints to a work part only once it has components.
 */
export function moveLevel(work: { occurrence: readonly number[] } | null, holdsComponents: boolean): number[] {
  return work && holdsComponents ? [...work.occurrence] : [];
}

/** The component a pick in an occurrence at `path` moves: the one directly under `level` that holds it, null outside the level. */
export function movedComponentPath(path: readonly number[], level: readonly number[]): number[] | null {
  if (path.length <= level.length || level.some((id, index) => path[index] !== id)) return null;
  return path.slice(0, level.length + 1);
}

/**
 * The component `id` directly under `level`, its matrix where it stands in the displayed assembly:
 * `levelMatrix` places the level there. Below the first level a component's own matrix is in the
 * subassembly that holds it, and the engine takes and answers the moves of a work part's components
 * in the displayed assembly.
 */
export function movedComponentAt(components: readonly AssemblyComponent[], level: readonly number[], id: number, levelMatrix: readonly number[]): AssemblyComponent | undefined {
  let list = components;
  for (const step of level) list = list.find((each) => each.id === step)?.children ?? [];
  const found = list.find((each) => each.id === id);
  return found && level.length > 0 ? { ...found, matrix: movedBy(levelMatrix, found.matrix) } : found;
}

/** Whether a drag would only turn the component: its constraints leave rotations and no translation. */
export const turnsOnly = (freedom: ComponentFreedom | undefined): boolean => Boolean(freedom && freedom.translations.length === 0 && freedom.rotations.length > 0);

/**
 * The motion a drag asks for, from the point grabbed to the point under the cursor: a translation,
 * or with `turnsOnly` the turn about the first free axis that brings one round to the other. Either
 * is a proposal the engine brings back within the constraints.
 */
export function dragMotion(grab: Vec3, now: Vec3, freedom: ComponentFreedom | undefined): number[] {
  const axis = turnsOnly(freedom) ? freedom!.rotations[0]! : null;
  if (!axis) return new Matrix4().makeTranslation(now[0] - grab[0], now[1] - grab[1], now[2] - grab[2]).toArray();
  const direction = new Vector3(...axis.axis).normalize();
  const flat = (point: Vec3) => {
    const v = new Vector3(...point).sub(new Vector3(...axis.point));
    return v.addScaledVector(direction, -v.dot(direction));
  };
  const [from, to] = [flat(grab), flat(now)];
  if (from.length() < 1e-9 || to.length() < 1e-9) return new Matrix4().toArray();
  const angle = Math.atan2(new Vector3().crossVectors(from, to).dot(direction), from.dot(to));
  const [x, y, z] = axis.point;
  return new Matrix4()
    .makeTranslation(x, y, z)
    .multiply(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromAxisAngle(direction, angle)))
    .multiply(new Matrix4().makeTranslation(-x, -y, -z))
    .toArray();
}

export interface ComponentDragActions {
  /** Where every component would be with `component` proposed at `matrix`, from the last answer when there is one. */
  solve(component: number, matrix: number[], from: DragResult["components"] | null): Promise<DragResult>;
  /** The drag kept: one request, so one step of undo. */
  commit(component: number, matrix: number[]): Promise<void>;
  /** The components drawn where the drag has them, by id; null draws them where the engine has them. */
  show(placed: ReadonlyMap<number, number[]> | null): void;
}

/**
 * A press on a component, which becomes a drag only at its first move: released without moving it
 * is a click, and nothing was asked of the engine. One solve runs at a time, always of the latest
 * place asked, so a fast drag never queues answers that are already stale.
 */
export class ComponentDrag {
  private asked: number[] | null = null;
  private solving: Promise<void> | null = null;
  private last: DragResult | null = null;
  private moved = false;
  private over = false;

  constructor(
    readonly component: number,
    private readonly start: readonly number[],
    private readonly actions: ComponentDragActions,
  ) {}

  get dragging(): boolean {
    return this.moved;
  }

  /** The drag asks for the component moved by `motion` from where it stood at the press. */
  move(motion: readonly number[]): void {
    if (this.over) return;
    this.moved = true;
    this.asked = movedBy(motion, this.start);
    this.solving ??= this.solveLatest();
  }

  private async solveLatest(): Promise<void> {
    try {
      while (this.asked && !this.over) {
        const asked = this.asked;
        this.asked = null;
        const answer = await this.actions.solve(this.component, asked, this.last?.components ?? null).catch(() => null);
        if (!answer || this.over) continue;
        this.last = answer;
        this.actions.show(new Map(answer.components.map((each) => [each.id, each.matrix])));
      }
    } finally {
      this.solving = null;
    }
  }

  /** Where the last answer put the dragged component, when it differs from where it started. */
  private reached(): number[] | null {
    const matrix = this.last?.components.find((each) => each.id === this.component)?.matrix;
    return matrix && motionBetween(this.start, matrix).some((value, i) => Math.abs(value - (i % 5 === 0 ? 1 : 0)) > 1e-9) ? matrix : null;
  }

  /** The button released: a drag is kept where the engine last put it; a press that never moved changes nothing. */
  async end(): Promise<void> {
    if (!this.moved) return this.cancel();
    await this.solving;
    this.over = true;
    const reached = this.reached();
    try {
      if (reached) await this.actions.commit(this.component, reached);
    } finally {
      this.actions.show(null);
    }
  }

  cancel(): void {
    this.over = true;
    if (this.moved) this.actions.show(null);
  }
}
