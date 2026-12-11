// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DocumentState } from "../engine/types";
import { parametricLine } from "./describe";

const feature = (id: number, type: string, params: unknown, suppressed = false) => ({ id, type, params, suppressed, error: "" });
const part = (features: unknown[], names: string[] = []) =>
  ({ features, bodies: [], units: "mm", current: 0, expressions: names.map((name) => ({ name, formula: "1", value: 1, unit: "length", error: "" })) }) as unknown as DocumentState;

describe("the parametric line of describe_part", () => {
  it("counts the values driven by named expressions against fixed numbers, a sketch by its dimensions, and names patterns and mirrors", () => {
    const state = part(
      [
        feature(1, "sketch", { plane: { type: "datum", name: "XY" }, entities: [{ id: 1, type: "point", x: 12, y: 7 }], constraints: [{ type: "distance", value: "L / 2" }, { type: "radius", value: 4 }, { type: "coincident" }] }),
        feature(2, "extrude", { sketch: 1, end: "T", start: 0, boolean: "unite" }),
        feature(3, "cylinder", { point: [0, "w / 2", 0], axis: [1, 0, 0], diameter: "p4", height: "R + 3", direction: [0, 0, 1] }),
        feature(4, "pattern", { features: [3], layout: "circular", axis: { type: "datum", name: "Y" }, angular: { count: "N", pitch: "360 / N" } }),
        feature(5, "pattern", { features: [3], direction1: { direction: { type: "datum", name: "X" }, count: 3, pitch: 20 } }),
        feature(6, "mirrorFeature", { features: [2], plane: { type: "datum", name: "YZ" } }),
        feature(7, "cylinder", { diameter: 99, height: 99 }, true),
      ],
      ["L", "T", "w", "R", "N", "p4"],
    );
    expect(parametricLine(state)).toBe(
      "parametric: 6 feature values from named expressions, 4 fixed numbers; repetitions: 4 pattern circular count=N, 5 pattern linear count=3, 6 mirrorFeature",
    );
  });

  it("is absent from a part without features, and a name inside another or a function is not a use", () => {
    expect(parametricLine(part([]))).toBeNull();
    expect(parametricLine(part([feature(1, "block", { dx: "LL", dy: "sqrt(4)", dz: 2 })], ["L", "sqrt"]))).toBe("parametric: 0 feature values from named expressions, 2 fixed numbers; no pattern nor mirror");
  });
});
