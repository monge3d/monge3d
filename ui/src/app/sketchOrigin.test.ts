// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Picked } from "../commands/model";
import { sketchOriginAccepts, sketchOriginSnaps, sketchOriginTaken } from "./sketchOrigin";
import type { SketchCommand } from "./store";

const command = (patch: Partial<SketchCommand>): SketchCommand => ({
  kind: "createSketch",
  plane: null,
  pickedAt: null,
  frame: null,
  reverse: false,
  orientation: "horizontal",
  reference: null,
  referenceReverse: false,
  originMethod: "inferred",
  originPoint: null,
  origin: [0, 0],
  step: "plane",
  error: "",
  ...patch,
});

describe("the Specify Point step of Create Sketch", () => {
  it("snaps only while it waits for the origin with the method Specify Point", () => {
    expect(sketchOriginSnaps(command({ originMethod: "point", step: "origin" }))).toBe(true);
    expect(sketchOriginSnaps(command({ originMethod: "point", step: "plane" }))).toBe(false);
    expect(sketchOriginSnaps(command({ originMethod: "point", step: "reference" }))).toBe(false);
    expect(sketchOriginSnaps(command({ originMethod: "inferred", step: "origin" }))).toBe(false);
    expect(sketchOriginSnaps(command({ originMethod: "workPart", step: "origin" }))).toBe(false);
  });

  const held = new Map<number, Picked>([[1_000_000, { kind: "pointFeature", id: 7 }]]);
  const take = (target: Parameters<typeof sketchOriginTaken>[0]) =>
    sketchOriginTaken(target, (id) => held.get(id), 1_000_000, (id) => (id === 1_500_003 ? { kind: "wireEdge", curve: 4, name: "e1" } : undefined), 1_500_000);

  it("takes a vertex of a body, a point it offers, and the edges whose points snap", () => {
    expect(take({ kind: "vertex", id: 12 })).toEqual({ kind: "vertex", id: 12 });
    expect(take({ kind: "vertex", id: 1_000_000 })).toEqual({ kind: "pointFeature", id: 7 });
    expect(take({ kind: "edge", id: 5 })).toEqual({ kind: "edge", id: 5 });
    expect(take({ kind: "edge", id: 1_500_003 })).toEqual({ kind: "wireEdge", curve: 4, name: "e1" });
  });

  it("takes nothing for a point it does not offer, a face or a plane", () => {
    expect(take({ kind: "vertex", id: 1_000_001 })).toBeUndefined();
    expect(take({ kind: "edge", id: 1_500_009 })).toBeUndefined();
    expect(take({ kind: "face", id: 3 })).toBeUndefined();
    expect(take({ kind: "datum", id: 1 })).toBeUndefined();
  });

  it("takes a whole edge as no origin, and an end, middle or centre of it, a location or a vertex as one", () => {
    expect(sketchOriginAccepts({ kind: "edge", id: 5 })).toBe(false);
    expect(sketchOriginAccepts({ kind: "wireEdge", curve: 4, name: "e1" })).toBe(false);
    expect(sketchOriginAccepts({ kind: "edge", id: 5, at: "middle" })).toBe(true);
    expect(sketchOriginAccepts({ kind: "wireEdge", curve: 4, name: "e1", at: "start" })).toBe(true);
    expect(sketchOriginAccepts({ kind: "location", at: [1, 2, 3] })).toBe(true);
    expect(sketchOriginAccepts({ kind: "vertex", id: 12 })).toBe(true);
  });
});
