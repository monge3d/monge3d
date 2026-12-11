// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { ATROUS_KERNEL, atrousSteps, colourSigma, edgeWeight } from "./denoise";

describe("guided denoiser", () => {
  it("filters with the B3 spline over taps 1, 2, 4 and 8 pixels apart", () => {
    expect(ATROUS_KERNEL.reduce((sum, k) => sum + k, 0)).toBeCloseTo(1);
    expect(ATROUS_KERNEL).toEqual([...ATROUS_KERNEL].reverse());
    expect(atrousSteps()).toEqual([1, 2, 4, 8]);
  });

  it("lets less colour through as the samples gather and the passes go on", () => {
    expect(colourSigma(4, 0)).toBeCloseTo(colourSigma(1, 0) / 2);
    expect(colourSigma(16, 1)).toBeCloseTo(colourSigma(16, 0) / 2);
    expect(colourSigma(0, 0)).toBe(colourSigma(1, 0));
  });

  it("keeps edges: another normal, depth or albedo weighs a tap down", () => {
    const flat = { normalCosine: 1, depth: 0, albedo: 0, colour: 0 };
    expect(edgeWeight(flat, 1, 1)).toBe(1);
    expect(edgeWeight({ ...flat, normalCosine: 0 }, 1, 1)).toBe(0);
    expect(edgeWeight({ ...flat, normalCosine: Math.cos(Math.PI / 4) }, 1, 1)).toBeLessThan(1e-9);
    expect(edgeWeight({ ...flat, depth: 0.05 }, 1, 1)).toBeLessThan(0.01);
    expect(edgeWeight({ ...flat, depth: 0.05 }, 8, 1)).toBeGreaterThan(0.5);
    expect(edgeWeight({ ...flat, albedo: 0.5 }, 1, 1)).toBeLessThan(0.1);
    expect(edgeWeight({ ...flat, colour: 0.1 }, 1, colourSigma(1, 0))).toBeGreaterThan(edgeWeight({ ...flat, colour: 0.1 }, 1, colourSigma(256, 0)));
  });
});
