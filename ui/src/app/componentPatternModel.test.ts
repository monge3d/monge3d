// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { ComponentPattern } from "../engine/types";
import { mirrorRows, withComponent, withoutActive } from "./assemblyModel";
import { carriedPattern, defaultCarry, mirrorBrought, newPatternDialog, patternDialogOf, patternInputOf, patternMembers, patternsHolding, patternTitle, removalLines, valueOf } from "./componentPatternModel";

const label = (id: number) => `C${id}`;

// A row of 3 bolts (seed 1, instances 5 and 6), the row turned 4 times (pattern 2), and a mirror of the row (pattern 3).
const row: ComponentPattern = { id: 1, seed: 1, layout: "linear", instances: [5, 6].map((component) => ({ label: "", component })), components: [5, 6], error: "" };
const turns: ComponentPattern = { id: 2, seed: 5, of: 1, layout: "circular", instances: [7, 8, 9, 10, 11, 12, 13, 14, 15].map((component) => ({ label: "", component })), components: [7, 8, 9, 10, 11, 12, 13, 14, 15], error: "" };
const mirror: ComponentPattern = { id: 3, layout: "mirror", sources: [{ pattern: 1, hands: { bolt: { type: "reuse" } } }], instances: [16, 17, 18].map((component) => ({ label: "", component })), components: [16, 17, 18], error: "" } as unknown as ComponentPattern;
const nested = [row, turns, mirror];

describe("patterns of patterns", () => {
  it("counts the seed, what a carried pattern repeats, and the instances; a mirror counts its copies", () => {
    expect(patternMembers(nested, 1)).toEqual([1, 5, 6]);
    expect(patternMembers(nested, 2)).toEqual([1, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(patternMembers(nested, 3)).toEqual([16, 17, 18]);
    expect(patternsHolding(nested, 6).map((each) => each.id)).toEqual([1, 2]);
    expect(patternsHolding(nested, 9).map((each) => each.id)).toEqual([2]);
    expect(defaultCarry(nested, 1)).toBeNull();
    expect(defaultCarry(nested, 5)).toBe(2);
    expect(defaultCarry(nested, 17)).toBe(3);
    expect(defaultCarry(nested, 40)).toBeNull();
  });

  it("sends the pattern carried, or null for the seed alone; an edit carries only what was made before it", () => {
    expect(patternInputOf(newPatternDialog(5), nested)).toMatchObject({ seed: 5, of: 2 });
    expect(patternInputOf({ ...newPatternDialog(5), of: 1 }, nested)).toMatchObject({ seed: 5, of: 1 });
    expect(patternInputOf({ ...newPatternDialog(5), of: null }, nested)).toMatchObject({ seed: 5, of: null });
    expect(carriedPattern({ ...newPatternDialog(5), pattern: 2 }, nested)).toBe(1);
    expect(patternDialogOf(turns)).toMatchObject({ seed: 5, of: 1, layout: "circular" });
    expect(patternDialogOf(row).of).toBeNull();
  });

  it("names a pattern of a pattern after it and the number of places, and a mirror by its copies", () => {
    expect(patternTitle(turns, "bolt", nested)).toBe("Circular Pattern of [Linear Pattern of bolt x 3] x 4");
    expect(patternTitle(mirror, "a component", nested)).toBe("Mirror of 3 components");
  });

  it("carries by default the row an instance stands in, not a pattern seeded on the instance alone", () => {
    // Pattern 4 repeats instance 5 alone, made after the others.
    const column: ComponentPattern = { id: 4, seed: 5, layout: "linear", instances: [{ label: "1,0", component: 20 }], components: [20], error: "" } as ComponentPattern;
    const withColumn = [...nested, column];
    expect(patternsHolding(withColumn, 5).map((each) => each.id)).toEqual([1, 2, 4]);
    expect(defaultCarry(withColumn, 5)).toBe(2);
    expect(defaultCarry(withColumn, 20)).toBe(4);
    expect(defaultCarry(withColumn, 1)).toBeNull();
  });

  it("lists what each button of the delete confirmation takes", () => {
    const deleting = { deleted: [5, 6, 20], kept: [], patterns: [1, 4] };
    const keeping = { deleted: [], kept: [5, 6], patterns: [1] };
    expect(removalLines(1, deleting, keeping, (id) => `P${id}`)).toEqual(["Delete Instances deletes P4, deletes 3 components", "Keep Instances keeps 2 components where they are"]);
  });

  it("tells which rows of Mirror Setup another row brings, as the engine reads carry", () => {
    const column: ComponentPattern = { id: 4, seed: 5, layout: "linear", instances: [{ label: "1,0", component: 20 }], components: [20], error: "" } as ComponentPattern;
    const withColumn = [...nested, column];
    // The row is in the turned row: only the turned row is mirrored, with the row of 6.
    expect(mirrorBrought([5, 6], { 5: 1, 6: 2 }, withColumn)).toEqual({ 5: 6 });
    // Two that share instance 5: both kept, 5 copied once by the engine.
    expect(mirrorBrought([5, 20], { 5: 1, 20: 4 }, withColumn)).toEqual({});
    expect(mirrorBrought([5, 1], { 5: 1 }, withColumn)).toEqual({ 1: 5 });
    expect(mirrorBrought([5, 1], { 5: 1 }, withColumn, (id) => id === 5)).toEqual({});
  });

  it("gives a brought row the type of the row that brings it for the same part, and its default for another", () => {
    const setup = { 5: { component: 5, symmetric: true, type: "reuse", partName: "bolt", name: "mirror_bolt" }, 1: { component: 1, symmetric: true, type: "reuse", partName: "bolt", name: "mirror_bolt" } } as never;
    const dialog = { components: [5, 1], types: { 5: "associative" as const }, setup, prefix: "mirror_" };
    const same = mirrorRows(dialog, () => "bolt", { 1: 5 }, () => "bolt");
    expect(same[1]).toMatchObject({ component: 1, broughtBy: 5, type: "associative", newPart: "mirror_bolt" });
    const other = mirrorRows(dialog, () => "bolt", { 1: 5 }, (id) => (id === 1 ? "pin" : "bolt"));
    expect(other[1]).toMatchObject({ broughtBy: 5, type: "reuse", newPart: null });
    expect(mirrorRows(dialog, () => "bolt")[1]!.broughtBy).toBeUndefined();
  });
});

describe("patternInputOf", () => {
  it("asks for the component first, then sends the linear fields and clears the others", () => {
    expect(patternInputOf(newPatternDialog(null))).toBe("Select the Component to Pattern");
    const input = patternInputOf(newPatternDialog(2));
    expect(input).toEqual({ seed: 2, layout: "linear", direction1: { direction: [1, 0, 0], count: 3, spacing: "countAndPitch", pitch: 50 }, direction2: null, axis: null, angular: null, reference: null, of: null });
  });

  it("reverses a vector by its sign and a picked face by its flag, and keeps an expression as text", () => {
    const dialog = newPatternDialog(2);
    const reversed = patternInputOf({ ...dialog, direction1: { ...dialog.direction1, reverse: true, pitch: "2*15" } });
    expect(reversed).toMatchObject({ direction1: { direction: [-1, 0, 0], pitch: "2*15" } });
    const picked = patternInputOf({ ...dialog, direction1: { ...dialog.direction1, ref: { kind: "face", id: 12, label: "Face of plate" }, reverse: true } });
    expect(picked).toMatchObject({ direction1: { direction: { type: "face", assemblyId: 12, reverse: true } } });
  });

  it("sends a second direction only when it is used, and says what is missing", () => {
    const dialog = { ...newPatternDialog(2), useDirection2: true };
    expect(patternInputOf(dialog)).toMatchObject({ direction2: { direction: [0, 1, 0], count: 2, pitch: 50 } });
    expect(patternInputOf({ ...dialog, direction2: { ...dialog.direction2, spacing: "countAndSpan" } })).toBe("Type the Span Distance of Direction 2");
  });

  it("sends a circular pattern round an axis of the list through a point typed, or round a picked edge", () => {
    const dialog = { ...newPatternDialog(2), layout: "circular" as const };
    expect(patternInputOf({ ...dialog, axis: { ...dialog.axis, point: ["50", "50", ""] } })).toEqual({
      seed: 2,
      layout: "circular",
      axis: { point: [50, 50, 0], direction: [0, 0, 1] },
      angular: { count: 4, spacing: "countAndSpan", span: 360 },
      direction1: null,
      direction2: null,
      reference: null,
      of: null,
    });
    expect(patternInputOf({ ...dialog, axis: { ...dialog.axis, ref: { kind: "edge", id: 7, label: "Edge of plate" } } })).toMatchObject({ axis: { type: "edge", assemblyId: 7 } });
  });

  it("needs a pattern feature for a reference pattern", () => {
    const dialog = { ...newPatternDialog(2), layout: "reference" as const };
    expect(patternInputOf(dialog)).toBe("Select the pattern feature the components follow");
    expect(patternInputOf({ ...dialog, reference: { occurrence: [1], feature: 3, label: "Pattern" } })).toMatchObject({ layout: "reference", reference: { occurrence: [1], feature: 3 }, direction1: null });
  });
});

describe("patternDialogOf", () => {
  const stored: ComponentPattern = {
    id: 4,
    seed: 2,
    layout: "linear",
    direction1: { direction: { occurrence: [1], ref: { type: "face", name: "box:1:xmax" }, reverse: true } as never, count: 3, pitch: 30 },
    direction2: { direction: [0, -1, 0], count: 2, spacing: "countAndSpan", span: 40 },
    instances: [],
    components: [5, 6, 7, 8, 9],
    error: "",
  };

  it("sends back a stored reference as it is until another direction is chosen", () => {
    const dialog = patternDialogOf(stored);
    expect(dialog).toMatchObject({ pattern: 4, seed: 2, useDirection2: true, direction1: { reverse: true, count: "3", pitch: "30" }, direction2: { vector: "-Y", kept: null, spacing: "countAndSpan", span: "40" } });
    expect(patternInputOf({ ...dialog, direction1: { ...dialog.direction1, count: "5" } })).toMatchObject({
      direction1: { direction: { occurrence: [1], ref: { type: "face", name: "box:1:xmax" }, reverse: true }, count: 5, pitch: 30 },
      direction2: { direction: [0, -1, 0], count: 2, span: 40 },
    });
  });

  it("keeps a stored axis direction that the list does not hold when the point is edited", () => {
    const tilted: ComponentPattern = { id: 5, seed: 2, layout: "circular", axis: { point: [1, 2, 3], direction: [0, 0.6, 0.8] }, angular: { count: 4, pitch: 30 }, instances: [], components: [6, 7, 8], error: "" };
    const dialog = patternDialogOf(tilted);
    expect(dialog.axis).toMatchObject({ custom: [0, 0.6, 0.8], kept: null, point: ["1", "2", "3"] });
    expect(patternInputOf({ ...dialog, axis: { ...dialog.axis, point: ["5", "2", "3"] } })).toMatchObject({ axis: { point: [5, 2, 3], direction: [0, 0.6, 0.8] } });
  });

  it("names the pattern by its layout, its component and how many it makes", () => {
    expect(patternTitle(stored, "bolt")).toBe("Linear Pattern of bolt x 6");
  });
});

describe("the component and the steps of Pattern Component", () => {
  it("takes the component, then goes to the direction or the axis; a click in the background empties the active step", () => {
    const dialog = newPatternDialog(null);
    expect(withComponent(dialog, 3, label)).toMatchObject({ seed: 3, step: "direction1" });
    expect(withComponent({ ...dialog, layout: "circular" }, 3, label)).toMatchObject({ seed: 3, step: "axis" });
    expect(withComponent({ ...dialog, step: "direction1" }, 3, label)).toBeNull();
    expect(withoutActive({ ...dialog, seed: 3 })).toMatchObject({ seed: null });
    const picked = { ...newPatternDialog(3), direction1: { ...newPatternDialog(3).direction1, ref: { kind: "edge" as const, id: 2, label: "Edge" } } };
    expect(withoutActive(picked)).toMatchObject({ direction1: { ref: null } });
    expect(withoutActive(newPatternDialog(3))).toBeNull();
  });

  it("takes an instance of a pattern as the component to pattern, carrying by default the latest pattern it belongs to; the original stands for itself", () => {
    const chosen = withComponent({ ...newPatternDialog(null), of: null }, 5, label) as ReturnType<typeof newPatternDialog>;
    expect(chosen).toMatchObject({ seed: 5, step: "direction1" });
    expect(chosen.of).toBeUndefined();
    expect(carriedPattern(chosen, nested)).toBe(2);
    expect(carriedPattern(newPatternDialog(1), nested)).toBeNull();
    expect(carriedPattern({ ...newPatternDialog(1), of: 2 }, nested)).toBe(2);
  });

  it("reads numbers and keeps anything else as an expression", () => {
    expect(valueOf(" 12 ")).toBe(12);
    expect(valueOf("n*2")).toBe("n*2");
    expect(valueOf("  ")).toBeNull();
  });
});
