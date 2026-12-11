// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { PlaneRef, SketchEntity, SolveResult } from "../engine/types";
import { animationValues, frameAt } from "./animate";
import { SketchEditor, type EditorHost } from "./editor";
import { Draft, openSketch, storeSketch, type StoredSketch } from "./model";
import { findRelations } from "./relations";

const plane = { type: "datum", name: "XY" } as PlaneRef;

/** A crank from the origin: the solver turns its end to the angle its dimension asks, at its length. */
function crank() {
  const draft = new Draft(openSketch(undefined));
  const line = draft.line([10, 0], [30, 0]);
  draft.constrain("coincident", [line.p1!, draft.data.csys.origin]);
  const angle = draft.dimension("angle", [line.id, draft.data.csys.x], 0);
  const solves: number[] = [];
  const host: EditorHost = {
    solve: async (sketch): Promise<SolveResult> => {
      const given = sketch.constraints.find((constraint) => constraint.id === angle)?.value;
      const asked = typeof given === "number" ? given : 0;
      solves.push(asked);
      const turned = (asked * Math.PI) / 180;
      const entities: SketchEntity[] = sketch.entities.map((entity) =>
        entity.id === line.p2 ? { ...entity, x: 20 * Math.cos(turned), y: 20 * Math.sin(turned) } : entity.id === line.p1 ? { ...entity, x: 0, y: 0 } : entity,
      );
      return { sketch: { entities, constraints: sketch.constraints }, solved: asked <= 90, dof: 0, failed: asked <= 90 ? [] : [angle], redundant: [] };
    },
    unitsPerPixel: () => 0.1,
    changed: () => {},
  };
  const stored = { ...storeSketch(draft.data), plane } as StoredSketch;
  const editor = new SketchEditor(host, { featureId: null, plane, frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, stored });
  return { editor, line, angle, solves };
}

const settle = async () => {
  for (let k = 0; k < 6; k++) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("Animate Dimension", () => {
  it("steps from the lower limit to the upper one", () => {
    expect(animationValues(20, 60, 4)).toEqual([20, 30, 40, 50, 60]);
    expect(animationValues(90, 0, 3)).toEqual([90, 60, 30, 0]);
    expect(animationValues(5, 6, 0)).toEqual([5, 6]);
  });

  it("plays the cycle up and back down", () => {
    expect(Array.from({ length: 10 }, (_, tick) => frameAt(tick, 4))).toEqual([0, 1, 2, 3, 2, 1, 0, 1, 2, 3]);
    expect(frameAt(7, 1)).toBe(0);
  });

  it("solves a frame at each step, shows it, and gives the sketch back unchanged", async () => {
    const { editor, line, angle } = crank();
    await settle();
    expect(editor.animatable().map((dimension) => dimension.id)).toEqual([angle]);
    const before = editor.current.data;
    const frames = await editor.animationFrames(angle, animationValues(0, 120, 4));
    const end = (frame: SketchEntity[] | null) => frame?.find((entity) => entity.id === line.p2);
    expect(frames.map((frame) => (frame ? Math.round((Math.atan2(end(frame)!.y!, end(frame)!.x!) * 180) / Math.PI) : null))).toEqual([0, 30, 60, 90, null]);
    expect(Math.hypot(end(frames[2]!)!.x!, end(frames[2]!)!.y!)).toBeCloseTo(20, 9);

    editor.showAnimation(frames[2]!, angle, 60, false);
    expect(editor.current.animating).toBe(true);
    expect(editor.current.data.constraints.some((constraint) => constraint.id === angle)).toBe(false);
    expect(end(editor.current.data.entities)!.y).toBeCloseTo(20 * Math.sin(Math.PI / 3), 9);
    editor.showAnimation(frames[3]!, angle, 90, true);
    expect(editor.current.data.constraints.find((constraint) => constraint.id === angle)?.value).toBe(90);

    editor.stopAnimation();
    expect(editor.current.animating).toBe(false);
    expect(editor.current.data).toBe(before);
    expect(editor.current.data.constraints.find((constraint) => constraint.id === angle)?.value).toBe(0);
  });
});

describe("Mechanism Mode", () => {
  it("stores the relations found, finds no more, and is kept with the sketch", async () => {
    const { editor, line } = crank();
    await settle();
    const found = findRelations(editor.current.data).filter((relation) => relation.refs.includes(line.id));
    expect(found.length).toBeGreaterThan(0);
    editor.setMechanism(true, true);
    await settle();
    for (const relation of found) expect(editor.current.data.constraints.some((constraint) => constraint.type === relation.type && constraint.refs.join() === relation.refs.join())).toBe(true);
    expect(findRelations(editor.current.data)).toEqual([]);
    expect(editor.current.settings.createPersistent).toBe(true);
    expect(editor.stored().mechanism).toBe(true);
    editor.setMechanism(false);
    expect(editor.stored().mechanism).toBeUndefined();
  });
});
