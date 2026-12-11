// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe as suite, expect, it } from "vitest";
import type { Feature } from "../engine/types";
import { commandFor, isCentroidPoint } from "./features";
import { inWcs } from "./massProperties";

suite("Center of mass", () => {
  it("lists the centre in the WCS when the WCS is not the absolute one", () => {
    const wcs = { origin: [10, 0, 0] as [number, number, number], x: [0, 1, 0] as [number, number, number], y: [-1, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] };
    expect(inWcs([23.75, 12.14, 9.76], wcs)).toEqual([12.14, -13.75, 9.76]);
  });

  it("leaves a centroid point to Measure Body and a plain point to Point", () => {
    const feature = { id: 5, type: "point", params: { type: "centroid", targets: ["2", "4"], densities: { "2": 2.7e-6, "4": 7.85e-6 } }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as unknown as Feature;
    expect(isCentroidPoint(feature)).toBe(true);
    expect(commandFor(feature)).toBeUndefined();
    const plain = { ...feature, params: { at: [1, 2, 3] } } as unknown as Feature;
    expect(isCentroidPoint(plain)).toBe(false);
    expect(commandFor(plain)?.kind).toBe("point");
  });
});
