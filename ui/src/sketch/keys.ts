// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { planConstraints, type ConstraintKind } from "./constraints";
import type { ToolId } from "./editor";
import type { SketchData } from "./model";

/** Plain letters that start a curve, edit or dimension command while a sketch is edited. */
export const TOOL_KEYS: Readonly<Record<string, ToolId>> = { z: "profile", l: "line", a: "arc", o: "circle", r: "rectangle", p: "polygon", s: "spline", t: "trim", e: "extend", f: "fillet", d: "dimension", c: "constraint" };

/** Each key tries its kinds in order on the selection; when none fits, the first starts Geometric Constraints. */
export const CONSTRAINT_KEYS: Readonly<Record<string, readonly ConstraintKind[]>> = {
  h: ["horizontal", "horizontalAlignment"],
  v: ["vertical", "verticalAlignment"],
  i: ["coincident", "pointOnCurve"],
  m: ["midpoint"],
  g: ["tangent"],
  n: ["perpendicular"],
  k: ["parallel"],
  q: ["equalLength", "equalRadius"],
  x: ["fixed"],
};

/** Letters no constraint may take, though no command has them yet. */
export const RESERVED_KEYS: ReadonlySet<string> = new Set<string>();

export type SketchKeyAction = { tool: ToolId } | { constraint: readonly ConstraintKind[] };

/** The command a plain letter starts in a sketch; a shifted or auto-repeated key starts none. */
export function sketchKeyAction(event: Pick<KeyboardEvent, "key" | "shiftKey" | "repeat">): SketchKeyAction | null {
  if (event.shiftKey || event.repeat) return null;
  const letter = event.key.toLowerCase();
  const tool = TOOL_KEYS[letter];
  if (tool) return { tool };
  const constraint = CONSTRAINT_KEYS[letter];
  return constraint ? { constraint } : null;
}

export function toolShortcut(tool: ToolId): string | undefined {
  return Object.keys(TOOL_KEYS).find((key) => TOOL_KEYS[key] === tool)?.toUpperCase();
}

/** The key of a constraint kind as menus write it, if it has one. */
export function constraintShortcut(kind: ConstraintKind): string | undefined {
  const letter = Object.keys(CONSTRAINT_KEYS).find((key) => CONSTRAINT_KEYS[key]!.includes(kind));
  return letter?.toUpperCase();
}

/** A label followed by its key, as tooltips write it. */
export const withShortcut = (label: string, shortcut: string | undefined) => (shortcut ? `${label} (${shortcut})` : label);

/**
 * What a constraint key does on a selection: the first kind of the key the objects suit is applied
 * to them; with no such kind, the command starts with the first one, waiting for picks.
 */
export function constraintKeyAction(data: SketchData, ids: number[], kinds: readonly ConstraintKind[]): { kind: ConstraintKind; apply: boolean } {
  const fitting = ids.length === 0 ? undefined : kinds.find((kind) => {
    const plan = planConstraints(data, kind, ids);
    return typeof plan !== "string" && plan.length > 0;
  });
  return fitting ? { kind: fitting, apply: true } : { kind: kinds[0]!, apply: false };
}
