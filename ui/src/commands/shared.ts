// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AxisRef, Spacing, Value } from "../engine/types";
import { choice, number, step, type Accept, type CommandState, type Context, type Getter, type Loader, type Row } from "./model";

// Rows and readings shared by the dialogs of several files of commands.

export const UNTIL: Accept[] = ["face", "datumPlane", "planeFeature"];

/** A Specify Vector with its Specify Point, where a direction alone does not place the axis. */
export function placedAxis(get: Getter, id: string, pointId: string): AxisRef | undefined {
  const at = get.point(pointId);
  const free = get.direction(id);
  if (free && at) return { type: "vector", direction: free, point: at };
  const axis = get.axis(id);
  return at && axis && !Array.isArray(axis) && axis.type === "expression" ? { ...axis, point: at } : axis;
}

export function loadPlacedAxis(load: Loader, id: string, pointId: string, ref: AxisRef | undefined): void {
  load.axis(id, ref);
  if (ref && !Array.isArray(ref) && (ref.type === "vector" || ref.type === "expression")) load.point(pointId, ref.point);
}

const SPACINGS: [string, string][] = [["countAndPitch", "Count and Pitch"], ["countAndSpan", "Count and Span"], ["pitchAndSpan", "Pitch and Span"]];

export function spacingRows(state: CommandState, key: string, unit: "mm" | "deg"): Row[] {
  const spacing = state.values[`spacing${key}`] ?? "countAndPitch";
  const what = unit === "mm" ? "Distance" : "Angle";
  return [
    choice(`spacing${key}`, "Spacing", SPACINGS),
    ...(spacing !== "pitchAndSpan" ? [number(`count${key}`, "Count", "", "count", { aria: `Count ${key}` })] : []),
    ...(spacing !== "countAndSpan" ? [number(`pitch${key}`, `Pitch ${what}`, unit, "nonZero", { aria: `Pitch ${what} ${key}` })] : []),
    ...(spacing !== "countAndPitch" ? [number(`span${key}`, `Span ${what}`, unit, "nonZero", { aria: `Span ${what} ${key}` })] : []),
  ];
}

export function spacingOf(get: Getter, key: string): Spacing {
  const spacing = get.text(`spacing${key}`) || "countAndPitch";
  if (spacing === "countAndSpan") return { spacing, count: get.num(`count${key}`), span: get.num(`span${key}`) };
  if (spacing === "pitchAndSpan") return { spacing, pitch: get.num(`pitch${key}`), span: get.num(`span${key}`) };
  return { count: get.num(`count${key}`), pitch: get.num(`pitch${key}`) };
}

export function loadSpacing(load: Loader, key: string, spacing: Spacing): void {
  load.set(`spacing${key}`, spacing.spacing ?? "countAndPitch");
  const all = spacing as { count?: Value; pitch?: Value; span?: Value };
  load.num(`count${key}`, all.count);
  load.num(`pitch${key}`, all.pitch);
  load.num(`span${key}`, all.span);
}

/** The body a feature works on: asked for only when the part has several, unless `required`, where the dialog starts with the only body taken. */
export const BODY_STEP = (context: Context, label = "Select Body", cue = "Select the body", required = false): Row => step("body", label, cue, ["body"], { optional: !required && context.bodies.length <= 1 });

export const bodyParam = (get: Getter, fromEntities?: string): { body?: string } => {
  const body = get.body("body") ?? fromEntities;
  if (!body && get.context.bodies.length > 1) get.refuse("The part has several bodies: select the body");
  return body ? { body } : {};
};

/** A step of faces; `rule` is the Face Rule Monge3D starts it with. */
export const FACES = (id: string, cue: string, rule = "single"): Row => step(id, "Select Face", cue, ["face"], { multiple: true, intent: "face", rule });
