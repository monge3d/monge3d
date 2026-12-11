// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ProjectedCurve, SketchEntity } from "../engine/types";
import { usesPoint } from "./model";

const sameObject = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether the sketch already holds the projection of an edge: projecting it again adds nothing. */
export function alreadyProjected(entities: readonly SketchEntity[], object: Record<string, unknown>, intersect?: number): boolean {
  return entities.some((entity) => entity.projected !== undefined && sameObject(entity.projected.object, object) && entity.projected.intersect === intersect);
}

/**
 * The entities of the curves `sketch.project` gave, each curve after its points, numbered from 1 for
 * `SketchEditor.adopt`; those the sketch holds already are left out.
 */
export function projectedEntities(curves: readonly ProjectedCurve[], associative: boolean, existing: readonly SketchEntity[] = []): SketchEntity[] {
  const out: SketchEntity[] = [];
  let id = 0;
  const point = (at: readonly [number, number] | undefined): number => {
    out.push({ id: ++id, type: "point", x: at?.[0] ?? 0, y: at?.[1] ?? 0 });
    return id;
  };
  const taken: { object: Record<string, unknown>; intersect?: number }[] = [];
  for (const curve of curves) {
    if (alreadyProjected(existing, curve.object, curve.intersect) || taken.some((one) => sameObject(one.object, curve.object) && one.intersect === curve.intersect)) continue;
    taken.push({ object: curve.object, intersect: curve.intersect });
    const projected = { object: curve.object, associative, ...(curve.intersect !== undefined ? { intersect: curve.intersect } : {}) };
    if (curve.type === "point") {
      out.push({ id: ++id, type: "point", x: curve.start?.[0] ?? 0, y: curve.start?.[1] ?? 0, projected });
    } else if (curve.type === "line") {
      const p1 = point(curve.start);
      const p2 = point(curve.end);
      out.push({ id: ++id, type: "line", p1, p2, projected });
    } else if (curve.type === "circle") {
      const center = point(curve.center);
      out.push({ id: ++id, type: "circle", center, radius: curve.radius ?? 0, projected });
    } else {
      const center = point(curve.center);
      const p1 = point(curve.start);
      const p2 = point(curve.end);
      out.push({ id: ++id, type: "arc", center, p1, p2, projected });
    }
  }
  return out;
}

/**
 * The stored entities moved to where the last update of the part solved them: the projected curves
 * follow the model, and what is constrained to them follows them, while the stored sketch stays as
 * the sketcher left it.
 */
export function withSolvedPositions(entities: readonly SketchEntity[], solved: readonly SketchEntity[] | undefined): SketchEntity[] {
  if (!solved || solved.length === 0) return [...entities];
  const byId = new Map(solved.map((entity) => [entity.id, entity]));
  return entities.map((entity) => {
    const now = byId.get(entity.id);
    if (!now || now.type !== entity.type) return entity;
    if (entity.type === "point") return { ...entity, x: now.x, y: now.y };
    if (entity.type === "circle") return { ...entity, radius: now.radius };
    return entity;
  });
}

/**
 * Whether everything a dimension measures is held where the model puts it: projected curves and
 * their points. Such a dimension cannot drive, and is a reference dimension.
 */
export function onProjectedOnly(entities: readonly SketchEntity[], refs: readonly number[]): boolean {
  const held = (id: number): boolean => entities.some((entity) => entity.projected !== undefined && (entity.id === id || usesPoint(entity, id)));
  return refs.length > 0 && refs.every(held);
}

/** The projected curves among `ids`, those whose object the last update of the part did not find. */
export function lostProjections(entities: readonly SketchEntity[], ids: readonly number[] | undefined): number[] {
  if (!ids || ids.length === 0) return [];
  return ids.filter((id) => entities.some((entity) => entity.id === id && entity.projected !== undefined));
}
