// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ saved: [] as unknown[] }));

vi.mock("./controller", () => ({
  engine: {
    saveMeasurement: async (_doc: number, measurement: unknown) => void h.saved.push(measurement),
    deleteMeasurement: async () => undefined,
    listMeasurements: async () => [],
  },
  changeViews: async (change: (doc: number) => Promise<void>) => {
    await change(1);
    return true;
  },
}));

import { keepMeasurement, keptFormat, keptOf, keptRowText, nextMeasurementName, segmentsOf, withLeaderDeltas } from "./keptMeasurements";
import { store, type Measure } from "./store";
import type { Vec3 } from "../engine/types";

const between = { what: "between" as const, params: { a: { type: "face", name: "block:1:top" }, b: { type: "face", name: "block:1:bottom" } } };
const shown: Pick<Measure, "results" | "at" | "associative" | "drawn"> = {
  results: [
    { label: "Minimum Distance", value: "20 mm", measure: { unit: "length", terms: [{ ...between, key: "/minimum/distance" }] } },
    { label: "Delta X, Y, Z", value: "0, 0, 20 mm" },
    { label: "Centroid (Absolute)", value: "0, 0, 10 mm", measure: { unit: "length", terms: [{ what: "body", params: {}, key: "/centroid" }], type: "point" } },
  ],
  at: [0, 0, 10],
  associative: true,
  drawn: { lines: [0, 0, 0, 0, 0, 20], leader: { ...between, a: "/minimum/pointA", b: "/minimum/pointB" } },
};

describe("kept measurements", () => {
  it("reads Delta X, Y, Z again from the line its leader moved, in the WCS", () => {
    const kept = keptOf(shown, "Measure (1)")!;
    const listed = [{ ...kept, lines: [0, 0, 0, 20, 0, 0], rows: kept.rows.map(({ label, text }) => ({ label, text })) }];
    const turned = { x: [0, 1, 0] as Vec3, y: [-1, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3 };
    expect(withLeaderDeltas(listed, [kept], null, "mm")[0]!.rows[1]!.text).toBe("20, 0, 0 mm");
    expect(withLeaderDeltas(listed, [kept], turned, "mm")[0]!.rows[1]!.text).toBe("0, -20, 0 mm");
    expect(withLeaderDeltas(listed, [{ ...kept, associative: false }], null, "mm")[0]!.rows[1]!.text).toBe("0, 0, 20 mm");
    expect(withLeaderDeltas([{ ...listed[0]!, error: "gone" }], [kept], null, "mm")[0]!.rows[1]!.text).toBe("0, 0, 20 mm");
  });

  it("reads a value by the pointer it was measured at", () => {
    expect(keptFormat("/minimum/distance")).toBe("length");
    expect(keptFormat("/angle/outer")).toBe("angle");
    expect(keptFormat("/area")).toBe("area");
    expect(keptFormat("/volume")).toBe("volume");
    expect(keptFormat("/mass")).toBe("mass");
    expect(keptFormat("/count")).toBe("number");
    expect(keptRowText({ label: "Minimum Distance", text: "20 mm", value: 30 }, "/minimum/distance", "mm")).toBe("30 mm");
    expect(keptRowText({ label: "Minimum Distance", text: "20 mm", value: 25.4 }, "/minimum/distance", "in")).toBe("1 in");
    expect(keptRowText({ label: "Area", text: "1 mm²", value: 314.159265 }, "/area", "mm")).toBe("314.1593 mm²");
    expect(keptRowText({ label: "Angle", text: "1 deg", value: 90 }, "/angle/inner", "mm")).toBe("90 deg");
    expect(keptRowText({ label: "Minimum Distance", text: "20 mm", error: "gone" }, "/minimum/distance", "mm")).toBe("20 mm");
  });

  it("names the next one after the highest kept", () => {
    expect(nextMeasurementName([])).toBe("Measure (1)");
    expect(nextMeasurementName([{ name: "Measure (1)" }, { name: "measure (4)" }, { name: "Other" }])).toBe("Measure (5)");
  });

  it("keeps every result shown, the measured numbers with their terms and the leader when associative", () => {
    const kept = keptOf(shown, "Measure (1)")!;
    expect(kept.rows.map((row) => row.label)).toEqual(["Minimum Distance", "Delta X, Y, Z", "Centroid (Absolute)"]);
    expect(kept.rows[0]!.terms).toEqual(shown.results[0]!.measure!.terms);
    expect(kept.rows[1]!.terms).toBeUndefined();
    expect(kept.rows[2]!.terms).toBeUndefined();
    expect(kept.leader?.a).toBe("/minimum/pointA");
    expect(kept.lines).toEqual([0, 0, 0, 0, 0, 20]);
    expect(kept.visible).toBe(true);

    const frozen = keptOf({ ...shown, associative: false }, "Measure (2)")!;
    expect(frozen.rows.every((row) => row.terms === undefined)).toBe(true);
    expect(frozen.leader).toBeUndefined();
    expect(frozen.associative).toBe(false);
    expect(keptOf({ ...shown, results: [] }, "Measure (3)")).toBeNull();
    expect(keptOf({ ...shown, at: null }, "Measure (3)")).toBeNull();
  });

  it("cuts the lines into segments", () => {
    expect(segmentsOf([0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual([
      [
        [0, 0, 0],
        [1, 2, 3],
      ],
      [
        [4, 5, 6],
        [7, 8, 9],
      ],
    ]);
    expect(segmentsOf([1, 2, 3])).toEqual([]);
  });

  it("keeps the measurement shown under the next free name", async () => {
    store.set({ doc: 1, document: { measurements: [{ name: "Measure (1)" }] } as never, measure: { ...shown } as Measure });
    expect(await keepMeasurement()).toBe(true);
    expect((h.saved.at(-1) as { name: string }).name).toBe("Measure (2)");
  });
});
