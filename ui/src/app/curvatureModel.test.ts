// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { ContinuitySample, CurvatureAnalysis, CurvatureSample, EntityNames } from "../engine/types";
import type { CurvatureDrawing } from "../viewport/ViewportScene";
import {
  analysisLabel,
  continuityRows,
  continuityValue,
  DEFAULT_CONTINUITY,
  DEFAULT_DEVIATION,
  deviationColour,
  deviationSummary,
  STEPPED_COLOURS,
} from "./curvatureModel";
import { bandOf, combExtremes, draftAngles, draftBand, DEFAULT_DRAFT, DEFAULT_SECTION, DRAFT_COLOURS, combFactor, combLines, drawingOf, faceValues, inflections, legendLimits, needleTips, nextName, refsOf, settingsOf, shadeLegend, valueRange, DEFAULT_COMB, DEFAULT_REFLECTION, DEFAULT_SHADE } from "./curvatureModel";
import { WIRE_EDGE } from "./wire";

/** A circle of radius 5 about Z, as the engine samples it. */
const circle = (count: number): CurvatureSample[] =>
  Array.from({ length: count }, (_, index) => {
    const angle = (2 * Math.PI * index) / (count - 1);
    return { point: [5 * Math.cos(angle), 5 * Math.sin(angle), 0], normal: [-Math.cos(angle), -Math.sin(angle), 0], curvature: 0.2 };
  });

const blank = (): CurvatureDrawing => ({ lines: [], points: [], inflections: [], meshes: [], reflections: [] });

/** The curve y = x³ - x sampled from -1.5 to 1.5: it bends one way left of 0 and the other way right of it. */
const cubic = (count: number): CurvatureSample[] =>
  Array.from({ length: count }, (_, index) => {
    const x = -1.5 + (3 * index) / (count - 1);
    const slope = 3 * x * x - 1;
    const bend = 6 * x;
    const curvature = Math.abs(bend) / (1 + slope * slope) ** 1.5;
    const unit = Math.hypot(1, slope);
    const side = Math.sign(bend);
    return { point: [x, x * x * x - x, 0], normal: curvature > 0 ? [(-slope / unit) * side, (1 / unit) * side, 0] : [0, 0, 0], curvature };
  });

const face = (minimum: number[], maximum: number[]): Extract<CurvatureAnalysis, { kind: "face" }> => ({
  kind: "face",
  positions: minimum.flatMap((_, index) => [index, 0, 0]),
  normals: minimum.flatMap(() => [0, 0, 1]),
  triangles: [0, 1, 2],
  minimum,
  maximum,
  gaussian: minimum.map((low, index) => low * maximum[index]!),
  mean: minimum.map((low, index) => (low + maximum[index]!) / 2),
});

describe("curvature comb", () => {
  it("draws needles of one length away from the centre of an arc, towards it reversed", () => {
    const samples = circle(9);
    const tips = needleTips(samples, 10, false);
    for (const tip of tips) expect(Math.hypot(tip[0], tip[1])).toBeCloseTo(7, 9);
    for (const tip of needleTips(samples, 10, true)) expect(Math.hypot(tip[0], tip[1])).toBeCloseTo(3, 9);
  });

  it("scales the longest needle to a quarter of the length analysed at 100 percent", () => {
    const samples = circle(201);
    const run = 2 * Math.PI * 5;
    expect(combFactor([samples], 100) * 0.2).toBeCloseTo(run / 4, 2);
    expect(combFactor([samples], 50) * 0.2).toBeCloseTo(run / 8, 2);
  });

  it("gives a needle per curved sample and the line through the tips", () => {
    const lines = combLines([circle(9)], DEFAULT_COMB);
    expect(lines.length).toBe((9 + 8) * 6);
    const straight: CurvatureSample[] = [0, 1, 2].map((x) => ({ point: [x, 0, 0], normal: [0, 0, 0], curvature: 0 }));
    expect(combLines([straight], DEFAULT_COMB).length).toBe(2 * 6);
  });

  it("finds the extremes and where they are", () => {
    const samples: CurvatureSample[] = [0.1, 0.5, 0.05, 0.3].map((curvature, index) => ({ point: [index, 0, 0], normal: [0, 1, 0], curvature }));
    expect(combExtremes([samples])).toEqual({ minimum: { value: 0.05, at: [2, 0, 0] }, maximum: { value: 0.5, at: [1, 0, 0] } });
    expect(combExtremes([])).toBeNull();
  });

  it("draws the extremes only when asked", () => {
    const results: CurvatureAnalysis[] = [{ kind: "edge", samples: circle(5) }];
    const shown = blank();
    drawingOf({ kind: "comb", settings: DEFAULT_COMB }, results, shown);
    expect(shown.points.length).toBe(6);
    const hidden = blank();
    drawingOf({ kind: "comb", settings: { ...DEFAULT_COMB, peaks: false } }, results, hidden);
    expect(hidden.points.length).toBe(0);
  });

  it("finds the inflection of a cubic where its curvature changes side, and none on a circle", () => {
    for (const count of [40, 41]) {
      const found = inflections(cubic(count));
      expect(found).toHaveLength(1);
      expect(Math.abs(found[0]![0])).toBeLessThan(3 / (count - 1));
    }
    expect(inflections(circle(5))).toEqual([]);
    expect(inflections(circle(200))).toEqual([]);
  });

  it("places the inflection in the middle of a straight run between two opposite bends", () => {
    const samples: CurvatureSample[] = [
      { point: [0, 0, 0], normal: [0, 1, 0], curvature: 0.5 },
      { point: [1, 0, 0], normal: [0, 0, 0], curvature: 0 },
      { point: [2, 0, 0], normal: [0, 0, 0], curvature: 0 },
      { point: [3, 0, 0], normal: [0, -1, 0], curvature: 0.5 },
    ];
    expect(inflections(samples)).toEqual([[1.5, 0, 0]]);
    expect(inflections(samples.map((sample) => ({ ...sample, normal: sample.curvature > 0 ? ([0, 1, 0] as [number, number, number]) : sample.normal })))).toEqual([]);
  });

  it("draws the inflections only when asked", () => {
    const results: CurvatureAnalysis[] = [{ kind: "edge", samples: cubic(41) }];
    const shown = blank();
    drawingOf({ kind: "comb", settings: DEFAULT_COMB }, results, shown);
    expect(shown.inflections).toHaveLength(3);
    const hidden = blank();
    drawingOf({ kind: "comb", settings: { ...DEFAULT_COMB, inflections: false } }, results, hidden);
    expect(hidden.inflections).toHaveLength(0);
  });
});

describe("face curvature", () => {
  it("reads the radius of the sharper curvature, infinite where flat", () => {
    const values = faceValues(face([0, -0.25, 0], [0.2, 0, 0]), "radius");
    expect(values[0]).toBeCloseTo(5, 12);
    expect(values[1]).toBeCloseTo(4, 12);
    expect(values[2]).toBe(Infinity);
    expect(faceValues(face([0.25], [0.25]), "gaussian")).toEqual([0.0625]);
  });

  it("widens the range of a single value so that it has bands on both sides", () => {
    const [low, high] = valueRange([[0.0625, 0.0625]]);
    expect(low).toBeLessThan(0.0625);
    expect(high).toBeGreaterThan(0.0625);
    expect(valueRange([[1, Infinity, -2]])).toEqual([-2, 1]);
  });

  it("puts each value in its band and the infinite radius in the last", () => {
    expect(bandOf(0, [0, 10], 5)).toBe(0);
    expect(bandOf(4.9, [0, 10], 5)).toBe(2);
    expect(bandOf(10, [0, 10], 5)).toBe(4);
    expect(bandOf(Infinity, [0, 10], 5)).toBe(4);
    expect(legendLimits([0, 10], 5)).toEqual([0, 2, 4, 6, 8, 10]);
  });

  it("colours every node of a face mesh", () => {
    const into = blank();
    const results = [face([0, 0, -0.5], [0.2, 0.1, 0])];
    drawingOf({ kind: "shade", settings: { measure: "mean", colours: 4, range: null } }, results, into);
    expect(into.meshes).toHaveLength(1);
    expect(into.meshes[0]!.colours.length).toBe(9);
    expect(shadeLegend(results, { measure: "mean", colours: 4, range: null }).limits).toHaveLength(5);
  });

  it("keeps a fixed range whatever the values, those beyond it in the end bands", () => {
    const results = [face([0, 0, -0.5], [0.2, 0.1, 0])];
    const fixed = shadeLegend(results, { measure: "maximum", colours: 4, range: [0, 1] });
    expect(fixed.range).toEqual([0, 1]);
    expect(fixed.limits).toEqual([0, 0.25, 0.5, 0.75, 1]);
    const into = blank();
    drawingOf({ kind: "shade", settings: { measure: "minimum", colours: 4, range: [0, 1] } }, results, into);
    const [r, g, b] = [...into.meshes[0]!.colours.slice(6, 9)];
    const [r0, g0, b0] = [...into.meshes[0]!.colours.slice(0, 3)];
    expect([r, g, b]).toEqual([r0, g0, b0]);
  });
});

describe("reflection", () => {
  it("hands each face mesh to the page with its lines", () => {
    const into = blank();
    drawingOf({ kind: "reflection", settings: DEFAULT_REFLECTION }, [face([0, 0, 0], [0.1, 0.1, 0.1]), { kind: "edge", samples: circle(5) }], into);
    expect(into.reflections).toHaveLength(1);
    expect(into.reflections[0]!.indices).toEqual(new Uint32Array([0, 1, 2]));
    expect(into.reflections[0]!.settings).toEqual(DEFAULT_REFLECTION);
    expect(into.meshes).toHaveLength(0);
  });
});

describe("draft analysis", () => {
  it("reads the angle a face makes with the draw direction and puts it in one of four bands", () => {
    const s = Math.SQRT1_2;
    const normals = [0, 0, 1, 1, 0, 0, Math.sin(0.05), 0, Math.cos(0.05), 0, s, -s, 0, Math.sin(-0.02), -Math.cos(-0.02)];
    const angles = draftAngles(normals, DEFAULT_DRAFT);
    expect(angles[0]).toBeCloseTo(90, 12);
    expect(angles[1]).toBe(0);
    expect(angles[3]).toBeCloseTo(-45, 12);
    expect(angles.map((angle) => draftBand(angle, DEFAULT_DRAFT))).toEqual([0, 1, 0, 3, 3]);
    // Drawn along -X, the top is a wall and the side facing +X has a negative draft.
    const sideways = draftAngles([0, 0, 1, 1, 0, 0], { ...DEFAULT_DRAFT, direction: "-x" });
    expect(sideways[0]).toBe(0);
    expect(sideways[1]).toBeCloseTo(-90, 12);
    expect(draftAngles([0, 0, 1], { ...DEFAULT_DRAFT, reverse: true })[0]).toBeCloseTo(-90, 12);
    expect(draftBand(-3, DEFAULT_DRAFT)).toBe(2);
    expect(draftBand(-3, { ...DEFAULT_DRAFT, couple: false, negative: -2 })).toBe(3);
  });

  it("colours each node of the faces by its band", () => {
    const into = blank();
    drawingOf({ kind: "draft", settings: DEFAULT_DRAFT }, [face([0, 0, 0], [0, 0, 0])], into);
    expect(into.meshes).toHaveLength(1);
    expect(Array.from(into.meshes[0]!.colours.slice(0, 3))).toEqual(DRAFT_COLOURS[0]!.map((value) => Math.fround(value)));
  });
});

describe("section analysis", () => {
  it("draws each section, and its comb when shown", () => {
    const shown = blank();
    drawingOf({ kind: "section", settings: DEFAULT_SECTION }, [{ kind: "sections", sections: [circle(9), circle(5)] }], shown);
    const without = blank();
    drawingOf({ kind: "section", settings: { ...DEFAULT_SECTION, comb: false } }, [{ kind: "sections", sections: [circle(9), circle(5)] }], without);
    expect(without.lines).toHaveLength((8 + 4) * 6);
    expect(shown.lines.length).toBeGreaterThan(without.lines.length);
  });
});

describe("analysis objects as the part keeps them", () => {
  it("reads settings back, each value out of place taking its default", () => {
    expect(settingsOf("comb", { scale: 60, density: 12.4, reverse: true })).toEqual({ kind: "comb", settings: { ...DEFAULT_COMB, scale: 60, density: 12, reverse: true } });
    expect(settingsOf("comb", { scale: -3, peaks: "yes" })).toEqual({ kind: "comb", settings: DEFAULT_COMB });
    expect(settingsOf("shade", { measure: "maximum", colours: 6, range: [0, 0.2] })).toEqual({ kind: "shade", settings: { measure: "maximum", colours: 6, range: [0, 0.2] } });
    expect(settingsOf("shade", { measure: "wrong", range: [1, 0] })).toEqual({ kind: "shade", settings: DEFAULT_SHADE });
    expect(settingsOf("reflection", { lines: 8, direction: "vertical", thickness: 0.25 })).toEqual({ kind: "reflection", settings: { lines: 8, direction: "vertical", thickness: 0.25, image: "black" } });
    expect(settingsOf("reflection", { image: "colored" })).toEqual({ kind: "reflection", settings: { ...DEFAULT_REFLECTION, image: "colored" } });
    expect(settingsOf("draft", { direction: "-y", positive: 3, couple: false, negative: -7 })).toEqual({ kind: "draft", settings: { ...DEFAULT_DRAFT, direction: "-y", positive: 3, couple: false, negative: -7 } });
    expect(settingsOf("draft", { direction: "w", positive: 120, negative: 4 })).toEqual({ kind: "draft", settings: DEFAULT_DRAFT });
    expect(settingsOf("section", { direction: "z", spacing: 2, density: 1000 })).toEqual({ kind: "section", settings: { ...DEFAULT_SECTION, direction: "z", spacing: 2 } });
    expect(settingsOf("reflection", { lines: 500, direction: "diagonal" })).toEqual({ kind: "reflection", settings: DEFAULT_REFLECTION });
  });

  it("numbers a new object after the highest number of any object", () => {
    expect(nextName("Reflection", [])).toBe("Reflection 1");
    expect(nextName("Face Curvature", ["Curve Curvature 1", "Reflection 4", "Face Curvature 2"])).toBe("Face Curvature 5");
  });
});

describe("what is analysed", () => {
  const names: EntityNames = { faces: ["f1", "f2"], edges: ["e1"], vertices: [], bodies: [{ name: "2", feature: 2, firstFace: 1, faceCount: 2, firstEdge: 1, edgeCount: 1, firstVertex: 1, vertexCount: 0 }] };

  it("takes faces for shading and edges and curves for a comb, by name", () => {
    const selection = [
      { kind: "face" as const, id: 2 },
      { kind: "edge" as const, id: 1 },
      { kind: "edge" as const, id: WIRE_EDGE + 3 },
      { kind: "feature" as const, id: 7 },
    ];
    expect(refsOf(selection, "shade", names, 10)).toEqual([{ type: "face", name: "f2", body: "2" }]);
    expect(refsOf(selection, "reflection", names, 10)).toEqual([{ type: "face", name: "f2", body: "2" }]);
    expect(refsOf(selection, "comb", names, 10)).toEqual([{ type: "edge", name: "e1", body: "2" }, { type: "edge", id: 13 }, { type: "curve", id: 7 }]);
  });

  it("takes every face of a body designated by its feature for shading, and no curve of it for a comb", () => {
    expect(refsOf([{ kind: "feature", id: 2 }], "shade", names, null)).toEqual([
      { type: "face", name: "f1", body: "2" },
      { type: "face", name: "f2", body: "2" },
    ]);
    expect(refsOf([{ kind: "feature", id: 2 }], "comb", names, null)).toEqual([]);
  });
});

describe("surface continuity and the deviation gauge", () => {
  /** Ten samples along X of an edge whose faces fold by `angle` degrees, the second face bent by `bend` across it. */
  const fold = (angle: number, bend: number): ContinuitySample[] =>
    Array.from({ length: 10 }, (_, index) => ({ point: [index, 0, 0], normal: [0, 0, 1], gap: index === 4 ? 0.02 : 0, angle, sectional: [0, bend], gaussian: [0, 0], mean: [0, bend / 2], absolute: [0, bend] }));
  const continuity = (edges: ContinuitySample[][]): CurvatureAnalysis => ({ kind: "continuity", edges: edges.map((samples, index) => ({ edge: `e${index}`, samples })) });

  it("reads its settings back with a default for each value out of place", () => {
    expect(settingsOf("continuity", {})).toEqual({ kind: "continuity", settings: DEFAULT_CONTINUITY });
    const read = settingsOf("continuity", { g2: true, check: "mean", density: 7.4, angleTolerance: 500, markup: "yes" });
    expect(read.settings).toMatchObject({ g2: true, check: "mean", density: 7, angleTolerance: DEFAULT_CONTINUITY.angleTolerance, markup: false });
    expect(settingsOf("deviation", { split: 2, colours: "stepped", inner: 0.3, outer: 0.1 }).settings).toEqual({ split: 2, absolute: false, colours: "stepped", inner: 0.3, outer: 0.3 });
    expect(settingsOf("deviation", { colours: "rainbow" }).settings).toEqual(DEFAULT_DEVIATION);
  });

  it("gives the largest gap, angle and curvature jump of each edge, and where, against the tolerances", () => {
    const settings = { ...DEFAULT_CONTINUITY, g2: true };
    const rows = continuityRows([continuity([fold(0, 1 / 3), fold(30, 0)])], settings);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.maxima.g0).toEqual({ value: 0.02, at: [4, 0, 0] });
    expect(rows[0]!.maxima.g1!.value).toBe(0);
    expect(rows[0]!.maxima.g2!.value).toBeCloseTo(1 / 3, 12);
    expect(rows[0]!.within).toBe(false);
    expect(rows[1]!.maxima.g1!.value).toBe(30);
    expect(rows[1]!.maxima.g2!.value).toBe(0);
    expect(continuityValue(fold(0, 0.4)[0]!, "g2", "mean")).toBeCloseTo(0.2, 12);
    expect(continuityRows([continuity([fold(0.1, 0)])], { ...DEFAULT_CONTINUITY, g0: false })[0]).toMatchObject({ within: true, maxima: { g1: { value: 0.1 } } });
  });

  it("draws one comb per check in its colour, scaled on its largest value, and skips edges within tolerance when asked", () => {
    const results = [continuity([fold(30, 0), fold(0.1, 0)])];
    const drawing = blank();
    drawingOf({ kind: "continuity", settings: { ...DEFAULT_CONTINUITY, g0: false, label: false } }, results, drawing);
    expect(drawing.coloured).toHaveLength(1);
    const lines = drawing.coloured![0]!.lines;
    // Ten needles and nine pieces of the line through their tips, per edge; the longest a quarter of the 18 analysed.
    expect(lines.length).toBe(2 * 19 * 6);
    expect(Math.max(...lines.filter((_, index) => index % 3 === 2))).toBeCloseTo(4.5, 9);
    const only = blank();
    drawingOf({ kind: "continuity", settings: { ...DEFAULT_CONTINUITY, g0: false, label: false, outOfToleranceOnly: true } }, results, only);
    expect(only.coloured![0]!.lines.length).toBe(19 * 6);
    const marked = blank();
    drawingOf({ kind: "continuity", settings: { ...DEFAULT_CONTINUITY, showNeedles: false, markup: true } }, results, marked);
    expect(marked.coloured!.map((set) => set.lines.length)).toEqual([9 * 6, 9 * 6]);
    expect(marked.points.length).toBe(2 * 2 * 3);
  });

  it("sums up a deviation, colours it by its sign and size, and counts the nodes in each tolerance", () => {
    const gauge: CurvatureAnalysis = { kind: "deviation", positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], triangles: [0, 1, 2, 1, 3, 2], distances: [0.05, 0.3, -1, 2], signed: true };
    const summary = deviationSummary([gauge], DEFAULT_DEVIATION)!;
    expect(summary.maximum).toEqual({ value: 2, at: [1, 1, 0] });
    expect(summary.minimum).toEqual({ value: -1, at: [0, 1, 0] });
    expect(summary.mean).toBeCloseTo(0.3375, 12);
    expect([summary.inner, summary.outer, summary.beyond]).toEqual([1, 1, 2]);
    expect(deviationSummary([gauge], { ...DEFAULT_DEVIATION, absolute: true })!.minimum.value).toBe(0.05);
    const close = (actual: number[], expected: number[]) => actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 12));
    close(deviationColour(2, DEFAULT_DEVIATION, 2), STEPPED_COLOURS.positive[2]!);
    close(deviationColour(-2, DEFAULT_DEVIATION, 2), STEPPED_COLOURS.negative[2]!);
    expect(deviationColour(0, DEFAULT_DEVIATION, 2)).toEqual(STEPPED_COLOURS.positive[0]);
    const stepped = { ...DEFAULT_DEVIATION, colours: "stepped" as const };
    expect(deviationColour(-0.3, stepped, 2)).toEqual(STEPPED_COLOURS.negative[1]);
    const drawing = blank();
    drawingOf({ kind: "deviation", settings: stepped }, [gauge], drawing);
    expect(Array.from(drawing.meshes[0]!.colours)).toEqual([0.05, 0.3, -1, 2].flatMap((value) => deviationColour(value, stepped, 2)).map((value) => Math.fround(value)));
  });

  it("takes edges and faces for a continuity, and curves and datum planes as well for a reference", () => {
    const names: EntityNames = { faces: ["f1", "f2"], edges: ["e1"], bodies: [{ name: "B", feature: 2, firstFace: 1, faceCount: 2, firstEdge: 1, edgeCount: 1 }] } as EntityNames;
    const selection = [
      { kind: "edge", id: 1 },
      { kind: "face", id: 2 },
      { kind: "curve", id: 7 },
      { kind: "datum", id: 1 },
    ] as Parameters<typeof refsOf>[0];
    expect(refsOf(selection, "continuity", names, null)).toEqual([
      { type: "edge", name: "e1", body: "B" },
      { type: "face", name: "f2", body: "B" },
    ]);
    expect(refsOf(selection, "reference", names, null)).toEqual([
      { type: "edge", name: "e1", body: "B" },
      { type: "face", name: "f2", body: "B" },
      { type: "curve", id: 7 },
      { type: "datum", name: "XY" },
    ]);
    expect(analysisLabel({ kind: "deviation", settings: DEFAULT_DEVIATION })).toBe("Deviation Gauge");
  });
});
