// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { DrawingCurve, DrawingSketchEntity, LaidDrawingSketch, SketchConstraint, SketchEntity, SolveResult, Vec2 } from "../engine/types";
import { heldReferences, keptSketch, movedLabel, openedSketch, storedFrom, withConstraintSymbols, referenceEntities, referenceEntity, sketchCurves, sketchLoop, solveHeld, viewSnapPoints, withinSketch } from "./sketchModel";

const entities: DrawingSketchEntity[] = [
  { id: 1, type: "point", x: 0, y: 0 },
  { id: 2, type: "point", x: 100, y: 0 },
  { id: 3, type: "line", p1: 1, p2: 2, reference: { source: { edge: "e1" } as never } },
  { id: 4, type: "point", x: 10, y: 12 },
  { id: 5, type: "point", x: 40, y: 14 },
  { id: 6, type: "line", p1: 4, p2: 5 },
  { id: 7, type: "circle", center: 4, radius: 5 },
  { id: 8, type: "point", x: 50, y: 50 },
  { id: 9, type: "circle", center: 8, radius: 7, reference: { source: { edge: "e2" } as never } },
];
const constraints: SketchConstraint[] = [{ id: 10, type: "parallel", refs: [6, 3] }];

// A view at 1:2 whose origin is at (200, 100) of the sheet.
const toView = ([x, y]: Vec2): Vec2 => [(x - 200) * 2, (y - 100) * 2];
const base = { length: 1, source: { edge: "e5" } as never };

describe("a sketch of a drawing opened and kept", () => {
  it("opens with what the drawing keeps, and nothing for a sheet without a sketch", () => {
    const laid: LaidDrawingSketch = {
      sheet: 1,
      entities,
      constraints: [{ id: 10, type: "parallel", refs: [6, 3] }],
      csys: { origin: 11, xEnd: 12, yEnd: 13, x: 14, y: 15 },
      nextId: 30,
      solved: true,
      dof: 2,
      lost: [],
      origin: [0, 0],
      scale: 1,
      items: [],
      dimensions: [],
      symbols: [],
    };
    const opened = openedSketch(laid);
    expect(opened?.entities).toEqual(entities);
    expect(opened?.entities).not.toBe(entities);
    expect(opened?.csys).toEqual(laid.csys);
    expect(opened?.nextId).toBe(30);
    expect(opened?.references).toBeUndefined();
    expect(openedSketch(undefined)).toBeUndefined();
  });

  it("keeps everything, values as numbers, or nothing once only the axes are left", () => {
    const csys = { origin: 11, xEnd: 12, yEnd: 13, x: 14, y: 15 };
    const kept = keptSketch({ entities, constraints: [...constraints, { id: 11, type: "length", refs: [6], value: "30", label: [1, 2] }], references: [{ id: 12, type: "radius", refs: [7] }], csys, nextId: 13 }, false);
    expect(typeof kept).toBe("object");
    if (typeof kept === "string") return;
    expect(kept.entities).toEqual(entities);
    expect(kept.constraints[1]).toEqual({ id: 11, type: "length", refs: [6], value: 30, label: [1, 2] });
    expect(kept.kept).toEqual({ csys, references: [{ id: 12, type: "radius", refs: [7] }], nextId: 13 });
    expect(keptSketch({ entities, constraints: [{ id: 11, type: "length", refs: [6], value: "p3 * 2" }] }, false)).toMatch(/is a number/);
    expect(keptSketch({ entities, constraints, csys, nextId: 13 }, true)).toEqual({ entities: [], constraints: [], kept: {} });
  });
});

describe("references of a view's sketch", () => {
  it("are held where the view draws them, by constraints that follow every id of the sketch", () => {
    const held = heldReferences(entities, constraints);
    expect(held).toEqual([
      { id: 11, type: "fixed", refs: [1] },
      { id: 12, type: "fixed", refs: [2] },
      { id: 13, type: "fixed", refs: [8] },
      { id: 14, type: "radius", refs: [9], value: 7 },
    ]);
    expect(heldReferences(entities.filter((each) => !each.reference), constraints)).toEqual([]);
  });

  it("are solved held, and what comes back names only the sketch's own constraints", async () => {
    let sent: SketchConstraint[] = [];
    const solve = async (sketch: { entities: SketchEntity[]; constraints: SketchConstraint[] }): Promise<SolveResult> => {
      sent = sketch.constraints;
      return { sketch, solved: false, dof: 0, failed: [10, 12], redundant: [14] };
    };
    const result = await solveHeld(solve, { entities, constraints });
    expect(sent.map((each) => each.id)).toEqual([10, 11, 12, 13, 14]);
    expect(result.failed).toEqual([10]);
    expect(result.redundant).toEqual([]);
    expect(result.sketch.constraints.map((each) => each.id)).toEqual([10]);
  });

  it("are found by the edge they stand for", () => {
    expect(referenceEntity(entities, { edge: "e1" })?.id).toBe(3);
    expect(referenceEntity(entities, { edge: "e9" })).toBeUndefined();
  });

  it("are placed where the edge is, in millimetres of the view at full scale", () => {
    const line: DrawingCurve = { ...base, type: "line", start: [200, 100], end: [250, 100] };
    expect(referenceEntities(line, { source: { edge: "e5" } as never }, toView, 0.5)).toEqual([
      { id: 1, type: "point", x: 0, y: 0 },
      { id: 2, type: "point", x: 100, y: 0 },
      { id: 3, type: "line", p1: 1, p2: 2, reference: { source: { edge: "e5" } } },
    ]);
    const circle: DrawingCurve = { ...base, type: "circle", start: [210, 100], end: [210, 100], center: [200, 100], radius: 10, startAngle: 0, endAngle: 360 };
    expect(referenceEntities(circle, { source: { edge: "e5" } as never }, toView, 0.5)?.[1]).toMatchObject({ type: "circle", center: 1, radius: 20 });
    const arc: DrawingCurve = { ...circle, startAngle: 0, endAngle: 90 };
    const placed = referenceEntities(arc, { source: { edge: "e5" } as never }, toView, 0.5);
    expect(placed?.[3]).toMatchObject({ type: "arc", center: 1, p1: 2, p2: 3 });
    expect(placed?.[1]?.x).toBeCloseTo(20);
    expect(placed?.[2]?.y).toBeCloseTo(20);
    const ellipse: DrawingCurve = { ...base, type: "ellipse", start: [0, 0], end: [0, 0], center: [0, 0], majorRadius: 2, minorRadius: 1, rotation: 0, startAngle: 0, endAngle: 360 };
    expect(referenceEntities(ellipse, { source: { edge: "e5" } as never }, toView, 0.5)).toBeNull();
  });

  it("give Snap Point the ends of the view's curves and the middles of its lines", () => {
    const line: DrawingCurve = { ...base, type: "line", start: [200, 100], end: [250, 100] };
    const circle: DrawingCurve = { ...base, type: "circle", start: [210, 100], end: [210, 100], center: [200, 100], radius: 10, startAngle: 0, endAngle: 360 };
    expect(viewSnapPoints([line, circle], toView)).toEqual([
      { type: "end", at: [0, 0] },
      { type: "end", at: [100, 0] },
      { type: "mid", at: [50, 0] },
    ]);
  });
});

describe("sketch curves as boundaries", () => {
  // A slot: two lines 20 long joined by half circles of radius 5 about (0, 5) and (20, 5), drawn in no particular order.
  const slot: DrawingSketchEntity[] = [
    { id: 1, type: "point", x: 0, y: 0 },
    { id: 2, type: "point", x: 20, y: 0 },
    { id: 3, type: "point", x: 20, y: 10 },
    { id: 4, type: "point", x: 0, y: 10 },
    { id: 5, type: "point", x: 20, y: 5 },
    { id: 6, type: "point", x: 0, y: 5 },
    { id: 7, type: "line", p1: 1, p2: 2 },
    { id: 8, type: "line", p1: 4, p2: 3 },
    { id: 9, type: "arc", center: 5, p1: 2, p2: 3 },
    { id: 10, type: "arc", center: 6, p1: 4, p2: 1 },
    { id: 11, type: "line", p1: 5, p2: 6, construction: true },
  ];
  const area = (points: Vec2[]) => Math.abs(points.reduce((sum, p, k) => sum + p[0] * points[(k + 1) % points.length]![1] - p[1] * points[(k + 1) % points.length]![0], 0)) / 2;

  it("finds the closed loop through a curve picked, its arcs as chords of 7.5 degrees, and leaves the construction line out", () => {
    const loop = sketchLoop(slot, 8);
    expect(loop?.ids).toEqual([8, 9, 7, 10]);
    // Each half circle in 24 chords, 23 points inside it, beside the four corners.
    expect(loop?.points).toHaveLength(50);
    const chords = 24 * 0.5 * 25 * Math.sin(Math.PI / 24) * 2;
    expect(area(loop!.points)).toBeCloseTo(200 + chords, 9);
  });

  it("takes a circle alone and refuses an open chain or a construction curve", () => {
    const circle: DrawingSketchEntity[] = [
      { id: 1, type: "point", x: 3, y: 4 },
      { id: 2, type: "circle", center: 1, radius: 5 },
    ];
    expect(sketchLoop(circle, 2)?.points).toHaveLength(48);
    expect(sketchLoop(slot.filter((each) => each.id !== 10), 7)).toBeNull();
    expect(sketchLoop(slot, 11)).toBeNull();
  });

  it("gives the curves a laid sketch draws as curves named by their entity", () => {
    const laid = {
      sheet: 1,
      view: 2,
      entities: [],
      constraints: [],
      solved: true,
      dof: 0,
      lost: [],
      origin: [0, 0],
      scale: 1,
      items: [
        { kind: "line", layer: "VISIBLE", width: 0.35, points: [[0, 0], [30, 40]], closed: false, entity: 7 },
        { kind: "arc", layer: "VISIBLE", width: 0.35, center: [10, 10], radius: 2, minor: 2, rotation: 0, startAngle: 0, endAngle: 90, entity: 9 },
      ],
    } as unknown as LaidDrawingSketch;
    const [line, arc] = sketchCurves(laid);
    expect(line).toMatchObject({ type: "line", start: [0, 0], end: [30, 40], length: 50, source: { sketch: 7 } });
    expect(arc).toMatchObject({ type: "circle", center: [10, 10], radius: 2, source: { sketch: 9 } });
    expect(arc!.end[0]).toBeCloseTo(10, 12);
    expect(arc!.end[1]).toBeCloseTo(12, 12);
    expect(arc!.length).toBeCloseTo(Math.PI, 12);
    expect(withinSketch(laid, [15, 20])).toBe(true);
    expect(withinSketch(laid, [31, 20])).toBe(false);
  });
});

describe("a finished sketch of a drawing changed from the sheet", () => {
  const shown = (constraint: number, label: Vec2) => ({ constraint, reference: false, label }) as never;
  const laid = {
    sheet: 1,
    view: 7,
    entities,
    constraints: [
      { id: 10, type: "length", refs: [6], value: 30, label: [20, 20] as Vec2 },
      { id: 11, type: "parallel", refs: [6, 3] },
    ],
    references: [{ id: 20, type: "distance", refs: [4, 5] }],
    nextId: 30,
    solved: true,
    dof: 0,
    lost: [],
    origin: [100, 100],
    scale: 0.5,
    items: [],
    dimensions: [shown(10, [20, 20]), { ...(shown(20, [30, 8]) as object), reference: true } as never],
    symbols: [],
  } as LaidDrawingSketch;

  it("stores itself as it is, kept fields included", () => {
    const stored = storedFrom(laid);
    expect(stored.entities).toEqual(entities);
    expect(stored.constraints).toEqual(laid.constraints);
    expect(stored.kept).toEqual({ references: laid.references, nextId: 30 });
  });

  it("moves the text of a dimension by its label, in the coordinates of the sketch: a view at 1:2 moves it twice as far", () => {
    const moved = movedLabel(laid, 10, [3, -1])!;
    expect(moved.constraints.find((one) => one.id === 10)?.label).toEqual([26, 18]);
    expect(moved.constraints.find((one) => one.id === 11)?.label).toBeUndefined();
    expect(laid.constraints[0]!.label).toEqual([20, 20]);
  });

  it("moves a reference dimension never placed from where the engine laid it", () => {
    const moved = movedLabel(laid, 20, [1, 1])!;
    expect(moved.kept.references?.[0]?.label).toEqual([32, 10]);
    expect(movedLabel(laid, 99, [1, 1])).toBeNull();
  });

  it("turns Display Constraint Symbols on and off", () => {
    expect(withConstraintSymbols(laid, true).kept.constraintSymbols).toBe(true);
    expect(withConstraintSymbols({ ...laid, constraintSymbols: true }, false).kept.constraintSymbols).toBeUndefined();
  });
});
