// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

interface Step {
  id: number;
  type: string;
  params: unknown;
  suppressed?: boolean;
}

/**
 * The feature an undo or a redo changed, read from the history before and after it: the first one
 * added, removed or changed. Null when the step touched no feature (an expression, a display).
 */
export function steppedFeature<T extends Step>(before: readonly T[], after: readonly T[]): T | null {
  const key = (each: Step) => JSON.stringify([each.type, each.params, each.suppressed ?? false]);
  const was = new Map(before.map((each) => [each.id, each]));
  const now = new Map(after.map((each) => [each.id, each]));
  for (const each of before) if (!now.has(each.id)) return each;
  for (const each of after) {
    const old = was.get(each.id);
    if (!old || key(old) !== key(each)) return each;
  }
  return null;
}

interface PlacedComponent {
  id: number;
  name: string;
  matrix: readonly number[];
  suppressed?: boolean;
}

interface AssemblyStep {
  components: readonly PlacedComponent[];
  constraints: readonly { id: number }[];
}

/**
 * The command of a step of the displayed assembly, read from its components and constraints with the
 * step made (`before` of an undo, `after` of a redo) and without it: a component added or removed, a
 * constraint made or deleted, a component suppressed or moved. Null when nothing of them changed.
 */
export function steppedAssembly(before: AssemblyStep | null, after: AssemblyStep | null): string | null {
  if (!before || !after) return null;
  const was = new Map(before.components.map((each) => [each.id, each]));
  const now = new Map(after.components.map((each) => [each.id, each]));
  const gone = before.components.find((each) => !now.has(each.id));
  if (gone) return `Add Component (${gone.name})`;
  const come = after.components.find((each) => !was.has(each.id));
  if (come) return `Remove Component (${come.name})`;
  const constraintIds = new Set(after.constraints.map((each) => each.id));
  const priorIds = new Set(before.constraints.map((each) => each.id));
  if (before.constraints.some((each) => !constraintIds.has(each.id))) return "Assembly Constraints";
  if (after.constraints.some((each) => !priorIds.has(each.id))) return "Delete Constraint";
  const suppressed = after.components.find((each) => Boolean(was.get(each.id)!.suppressed) !== Boolean(each.suppressed));
  if (suppressed) return `Suppress (${suppressed.name})`;
  const moved = after.components.find((each) => was.get(each.id)!.matrix.some((value, k) => Math.abs(value - (each.matrix[k] ?? 0)) > 1e-9));
  return moved ? `Move Component (${moved.name})` : null;
}
