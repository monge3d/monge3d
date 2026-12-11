// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Frame, SketchEntityState, SketchStatus, Vec2 } from "../engine/types";
import { darkTheme, lightTheme, theme, type Rgb } from "../theme";
import { buildDrawing, stateColour, type SketchDrawing } from "./drawing";
import type { SketchSession } from "./editor";
import { drawnEntities, openSketch, type SketchData } from "./model";

describe("state colours", () => {
  it("keep the plain colour while under constrained, and give each other state its own colour, in every theme", () => {
    for (const { graphics } of [lightTheme, darkTheme]) {
      const plain = graphics.curve;
      expect(stateColour(undefined, plain, graphics)).toBe(plain);
      expect(stateColour("free", plain, graphics)).toBe(plain);
      expect(stateColour("partial", plain, graphics)).toBe(plain);
      expect(stateColour("full", plain, graphics)).toBe(graphics.curveFullyConstrained);
      expect(stateColour("over", plain, graphics)).toBe(graphics.curveOverConstrained);
      expect(stateColour("conflicting", plain, graphics)).toBe(graphics.curveConflicting);
      expect(stateColour("partial", graphics.sketchPoint, graphics)).toBe(graphics.sketchPoint);
      const distinct = new Set([plain, graphics.curveFullyConstrained, graphics.curveOverConstrained, graphics.curveConflicting, graphics.sketchPoint].map(String));
      expect(distinct.size).toBe(5);
    }
  });
});

const frame: Frame = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] };

/** A closed triangle of profile lines from (10, 10), and a reference line above it. */
function sketch(): SketchData {
  const data = openSketch(undefined);
  const b = data.nextId;
  data.entities.push(
    { id: b, type: "point", x: 10, y: 10 },
    { id: b + 1, type: "point", x: 30, y: 10 },
    { id: b + 2, type: "point", x: 30, y: 30 },
    { id: b + 3, type: "line", p1: b, p2: b + 1 },
    { id: b + 4, type: "line", p1: b + 1, p2: b + 2 },
    { id: b + 5, type: "line", p1: b + 2, p2: b },
    { id: b + 6, type: "point", x: 10, y: 50 },
    { id: b + 7, type: "point", x: 30, y: 50 },
    { id: b + 8, type: "line", p1: b + 6, p2: b + 7, construction: true },
  );
  data.nextId = b + 9;
  return data;
}

function session(data: SketchData, states: Record<number, SketchEntityState>, patch: Partial<SketchSession> = {}): SketchSession {
  const state = (id: number): SketchEntityState => states[id] ?? "partially";
  const drawn = drawnEntities(data);
  const status: SketchStatus = {
    points: drawn.filter((entity) => entity.type === "point").map((entity) => ({ id: entity.id, dof: state(entity.id) === "fully" ? 0 : 1, state: state(entity.id) })),
    curves: drawn.filter((entity) => entity.type !== "point").map((entity) => ({ id: entity.id, constrained: state(entity.id) === "fully", dof: state(entity.id) === "fully" ? 0 : 1, state: state(entity.id) })),
    constraints: [],
  };
  const base = { frame, data, solved: true, dof: 1, failed: [], redundant: [], relaxed: [], relaxedConstraints: [], settings: { relaxRelations: false, relaxDimensions: false }, status, tool: "select", selection: [], hover: null, boxed: [], rubber: [], helpers: [], highlight: [], placing: null, proposed: null, symbol: null };
  return { ...base, ...patch } as unknown as SketchSession;
}

const rgb = (values: Float32Array, at: number): Rgb => {
  const channel = (k: number) => Math.round(values[at + k]! * 255);
  return [channel(0), channel(1), channel(2)];
};

/** The colour of the stroke drawn from `a` to `b`. */
function strokeColour(drawing: SketchDrawing, a: Vec2, b: Vec2): Rgb | undefined {
  for (const batch of drawing.strokes.filter((stroke) => !stroke.halo)) {
    for (let k = 0; k + 5 < batch.positions.length; k += 6) {
      const p = batch.positions;
      if (p[k] === a[0] && p[k + 1] === a[1] && p[k + 3] === b[0] && p[k + 4] === b[1]) return rgb(batch.colours, k);
    }
  }
  return undefined;
}

function pointColour(drawing: SketchDrawing, at: Vec2): Rgb | undefined {
  const { positions, colours } = drawing.points;
  for (let k = 0; k + 2 < positions.length; k += 3) if (positions[k] === at[0] && positions[k + 1] === at[1]) return rgb(colours, k);
  return undefined;
}

describe("sketch drawing", () => {
  it("borders curves and previews with the background colour, under them, to keep them readable over a light face", () => {
    const drawing = buildDrawing(session(sketch(), {}), 0.1);
    const halo = drawing.strokes.find((stroke) => stroke.halo);
    expect(halo?.width).toBe(5);
    expect(rgb(halo!.colours, 0)).toEqual(graphics().sketchBackground);
  });

  const graphics = () => theme().graphics;

  it("colours each curve by its state, keeping a reference curve's colour unless it is over constrained or conflicting", () => {
    const data = sketch();
    const b = data.nextId - 9;
    const partial = buildDrawing(session(data, {}), 0.1);
    expect(strokeColour(partial, [10, 10], [30, 10])).toEqual(graphics().curve);
    expect(strokeColour(partial, [10, 50], [30, 50])).toEqual(graphics().referenceCurve);
    expect(partial.curveStates).toEqual({ partial: 4 });
    expect(partial.regions).toBe(1);

    const full = buildDrawing(session(data, { [b + 3]: "fully", [b + 8]: "fully" }), 0.1);
    expect(strokeColour(full, [10, 10], [30, 10])).toEqual(graphics().curveFullyConstrained);
    expect(strokeColour(full, [10, 50], [30, 50])).toEqual(graphics().referenceCurve);
    expect(full.curveStates).toEqual({ full: 2, partial: 2 });

    const over = buildDrawing(session(data, { [b + 3]: "conflicting", [b + 8]: "overconstrained" }), 0.1);
    expect(strokeColour(over, [10, 10], [30, 10])).toEqual(graphics().curveConflicting);
    expect(strokeColour(over, [10, 50], [30, 50])).toEqual(graphics().curveOverConstrained);
    expect(over.curveStates).toEqual({ conflicting: 1, over: 1, partial: 2 });
  });

  it("lets the selection win over the state, and colours the end points one by one", () => {
    const data = sketch();
    const b = data.nextId - 9;
    const selected = buildDrawing(session(data, { [b + 3]: "overconstrained" }, { selection: [{ kind: "entity", id: b + 3 }] }), 0.1);
    expect(strokeColour(selected, [10, 10], [30, 10])).toEqual(graphics().selection);
    const ends = buildDrawing(session(data, { [b]: "fully" }), 0.1);
    expect(pointColour(ends, [10, 10])).toEqual(graphics().curveFullyConstrained);
    expect(pointColour(ends, [30, 10])).toEqual(graphics().sketchPoint);
  });

  it("shades no region once the loop is opened", () => {
    const data = sketch();
    data.entities = data.entities.filter((entity) => entity.id !== data.nextId - 4);
    expect(buildDrawing(session(data, {}), 0.1).regions).toBe(0);
  });
});
