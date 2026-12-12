// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { decodePick, encodePick, pickCandidates, resolvePick, writePickColour, type Pick } from "./picking";

function window9(entries: [x: number, y: number, pick: Pick, outline?: boolean][]): Uint8Array {
  const rgba = new Uint8Array(9 * 9 * 4);
  for (const [x, y, pick, outline] of entries) {
    const colours = new Uint8Array(4);
    writePickColour(colours, 0, 1, pick, outline);
    rgba.set(colours, (y * 9 + x) * 4);
  }
  return rgba;
}

describe("picking", () => {
  it("round-trips every kind, including ids above one byte", () => {
    for (const kind of ["face", "edge", "datum", "sketch"] as const) {
      for (const id of [1, 70000, 3_000_000, (1 << 28) - 1]) expect(decodePick(encodePick({ kind, id }))).toEqual({ kind, id });
    }
    expect(decodePick(0)).toBeNull();
  });

  it("refuses ids that do not fit", () => {
    expect(() => encodePick({ kind: "face", id: 0 })).toThrow(RangeError);
    expect(() => encodePick({ kind: "face", id: 1 << 28 })).toThrow(RangeError);
  });

  it("returns the face under the cursor when nothing thin is near", () => {
    expect(resolvePick(window9([[4, 4, { kind: "face", id: 3 }]]), 9)).toEqual({ kind: "face", id: 3 });
  });

  it("prefers the nearest edge or sketch curve in the window over the face under the cursor", () => {
    const rgba = window9([
      [4, 4, { kind: "face", id: 3 }],
      [0, 0, { kind: "edge", id: 8 }],
      [6, 4, { kind: "sketch", id: 5 }],
    ]);
    expect(resolvePick(rgba, 9)).toEqual({ kind: "sketch", id: 5 });
  });

  it("takes a plane's outline near the cursor over the face under it, and its inside only under the cursor", () => {
    const plane: Pick = { kind: "datum", id: 40 };
    expect(resolvePick(window9([[4, 4, { kind: "face", id: 3 }], [6, 5, plane]]), 9)).toEqual({ kind: "face", id: 3 });
    expect(resolvePick(window9([[4, 4, { kind: "face", id: 3 }], [6, 5, plane, true]]), 9)).toEqual(plane);
  });

  it("takes a plane's outline anywhere in the window over the background, as a line seen edge-on", () => {
    const plane: Pick = { kind: "datum", id: 2 };
    const edgeOn = window9(Array.from({ length: 9 }, (_, x): [number, number, Pick, boolean] => [x, 0, plane, true]));
    expect(resolvePick(edgeOn, 9)).toEqual(plane);
    expect(resolvePick(edgeOn, 9, new Set(["face", "datum"]))).toEqual(plane);
    expect(resolvePick(edgeOn, 9, new Set(["face"]))).toBeNull();
  });

  it("takes the nearer of an outline and an axis, and lists the plane once for its outline and inside", () => {
    const plane: Pick = { kind: "datum", id: 2 };
    const axis: Pick = { kind: "axis", id: 1 };
    const both = window9([[4, 4, plane], [4, 2, plane, true], [7, 4, axis]]);
    expect(resolvePick(both, 9)).toEqual(plane);
    expect(pickCandidates(both, 9)).toEqual([plane, axis]);
  });

  it("keeps the kind and id of an outline code", () => {
    for (const kind of ["datum", "axis"] as const) expect(decodePick(encodePick({ kind, id: (1 << 28) - 1 }, true) | 0)).toEqual({ kind, id: (1 << 28) - 1 });
    expect(encodePick({ kind: "datum", id: 5 }, true)).toBeGreaterThan(0);
  });

  it("ignores what the filter excludes", () => {
    const rgba = window9([
      [4, 4, { kind: "face", id: 3 }],
      [5, 4, { kind: "edge", id: 8 }],
    ]);
    expect(resolvePick(rgba, 9, new Set(["face"]))).toEqual({ kind: "face", id: 3 });
    expect(resolvePick(rgba, 9, new Set(["datum"]))).toBeNull();
  });

  it("reads an id above 2^21 back as its kind, as the edges of a large assembly have", () => {
    expect(resolvePick(window9([[4, 4, { kind: "edge", id: 2_200_000 }]]), 9)).toEqual({ kind: "edge", id: 2_200_000 });
    expect(resolvePick(window9([[4, 4, { kind: "face", id: 9_000_000 }]]), 9)).toEqual({ kind: "face", id: 9_000_000 });
  });

  it("returns nothing over the background", () => {
    expect(resolvePick(new Uint8Array(9 * 9 * 4), 9)).toBeNull();
  });

  it("takes the curve over its end vertex when curves come first, and the vertex alone", () => {
    const edge: Pick = { kind: "edge", id: 7 };
    const vertex: Pick = { kind: "vertex", id: 9 };
    const corner = window9([[4, 6, edge], [6, 4, vertex]]);
    expect(resolvePick(corner, 9)).toEqual(vertex);
    expect(resolvePick(corner, 9, undefined, true)).toEqual(edge);
    const tied = window9([[6, 4, vertex], [2, 4, edge]]);
    expect(resolvePick(tied, 9, undefined, true)).toEqual(edge);
    expect(resolvePick(window9([[6, 4, vertex]]), 9, undefined, true)).toEqual(vertex);
  });
});
