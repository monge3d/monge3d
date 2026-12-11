// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DxfSketch, SketchEntity } from "../engine/types";
import { tm } from "../i18n/i18n";

/** Every unit `$INSUNITS` names that the engine reads, so that the file's own is always offered. */
export type DxfUnits = "mm" | "cm" | "m" | "in" | "ft" | "mi" | "km" | "uin" | "mil" | "yd" | "A" | "nm" | "um" | "dm";

export const DXF_UNIT_LENGTHS: Record<DxfUnits, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, mi: 1609344, km: 1e6, uin: 2.54e-5, mil: 0.0254, yd: 914.4, A: 1e-7, nm: 1e-6, um: 0.001, dm: 100 };
export const DXF_UNIT_CHOICES: [DxfUnits, string][] = [
  ["mm", "Millimeters"],
  ["cm", "Centimeters"],
  ["dm", "Decimeters"],
  ["m", "Meters"],
  ["km", "Kilometers"],
  ["um", "Micrometers"],
  ["nm", "Nanometers"],
  ["A", "Angstroms"],
  ["in", "Inches"],
  ["ft", "Feet"],
  ["yd", "Yards"],
  ["mi", "Miles"],
  ["mil", "Mils"],
  ["uin", "Microinches"],
];

/** The unit the dialog starts on: the file's, else millimetres. */
export function dxfDefaultUnits(read: Pick<DxfSketch, "units">): DxfUnits {
  return read.units in DXF_UNIT_LENGTHS ? (read.units as DxfUnits) : "mm";
}

/** The entities read, renumbered from `nextId` with the points they use; the counter after them. */
export function renumbered(entities: readonly SketchEntity[], nextId: number): { entities: SketchEntity[]; nextId: number } {
  const ids = new Map<number, number>();
  for (const entity of entities) ids.set(entity.id, nextId++);
  const to = (id: number | undefined) => (id === undefined ? undefined : ids.get(id));
  const made = entities.map((entity): SketchEntity => {
    const copy: SketchEntity = { ...entity, id: ids.get(entity.id)! };
    if (entity.p1 !== undefined) copy.p1 = to(entity.p1);
    if (entity.p2 !== undefined) copy.p2 = to(entity.p2);
    if (entity.center !== undefined) copy.center = to(entity.center);
    if (entity.points) copy.points = entity.points.map((id) => ids.get(id)!);
    return copy;
  });
  return { entities: made, nextId };
}

/** The status line after an import, in the language of the interface: the curves added, the closed loops, and what was left out. */
export function dxfStatus(name: string, read: DxfSketch): string {
  const curves = read.entities.filter((entity) => entity.type !== "point").length;
  const parts = [`${curves} curve${curves === 1 ? "" : "s"} imported from ${name}`, `${read.loops} closed loop${read.loops === 1 ? "" : "s"}`];
  if (read.openEnds > 0) parts.push(`${read.openEnds} open end${read.openEnds === 1 ? "" : "s"}`);
  const skipped = Object.entries(read.skipped).reduce((sum, [, count]) => sum + count, 0);
  if (skipped > 0) parts.push(`${skipped} left out (${Object.keys(read.skipped).sort().join(", ")})`);
  if (read.approximated > 0) parts.push(`${read.approximated} spline${read.approximated === 1 ? "" : "s"} fitted through points`);
  // Each part on its own: the status bar translates a message whole, and these come in many combinations.
  return parts.map(tm).join("; ");
}
