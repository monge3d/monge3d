// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Frame, Mesh, Vec3 } from "../engine/types";
import { answerToDraw, prismOf, stretchPrism, type Prism, type PrismDialog } from "./previewStretch";

/** A block on the plane z = `base`, `width` by `depth`, from `low` to `high` along `direction` (+z or -z), every corner given once per face. */
function block(width: number, depth: number, low: number, high: number, base = 0): Mesh {
  const corners: Vec3[] = [];
  for (const z of [low, high]) for (const [x, y] of [[0, 0], [width, 0], [width, depth], [0, depth]] as const) corners.push([x, y, base + z]);
  const faces = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const faceRanges: number[] = [];
  faces.forEach((face, f) => {
    const first = positions.length / 3;
    for (const corner of face) {
      positions.push(...corners[corner]!);
      normals.push(0, 0, f === 0 ? -1 : f === 1 ? 1 : 0);
    }
    faceRanges.push(f + 1, indices.length, 6);
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  });
  const edgePositions = [...corners[0]!, ...corners[4]!];
  return {
    faceRanges: new Uint32Array(faceRanges),
    edgeRanges: new Uint32Array([1, 0, 2]),
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    edgePositions: new Float32Array(edgePositions),
    bodyRanges: new Uint32Array([1, 6, 1, 1]),
  };
}

function extentAlong(values: Float32Array, axis: number): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (let k = axis; k < values.length; k += 3) {
    low = Math.min(low, values[k]!);
    high = Math.max(high, values[k]!);
  }
  return [low, high];
}

const up = (start: number, end: number, base = 0): Prism => ({ origin: [10, 10, base], direction: [0, 0, 1], start, end });

describe("stretchPrism", () => {
  it("makes the tessellation of an extrusion into that of another length, vertex for vertex", () => {
    const mesh = block(50, 80, 0, 30);
    const stretched = stretchPrism(mesh, up(0, 30), up(0, 45))!;
    expect(stretched.positions.length).toBe(mesh.positions.length);
    expect(stretched.indices).toBe(mesh.indices);
    expect(stretched.normals).toBe(mesh.normals);
    expect(extentAlong(stretched.positions, 2)).toEqual([0, 45]);
    expect(extentAlong(stretched.positions, 0)).toEqual([0, 50]);
    expect(extentAlong(stretched.positions, 1)).toEqual([0, 80]);
    expect(extentAlong(stretched.edgePositions, 2)).toEqual([0, 45]);
  });

  it("moves the start limit, follows a reversed direction and a section off the origin", () => {
    const mesh = block(50, 80, 5, 30, 12);
    expect(extentAlong(stretchPrism(mesh, up(5, 30, 12), up(-10, 30, 12))!.positions, 2)).toEqual([2, 42]);
    const down: Prism = { origin: [0, 0, 12], direction: [0, 0, -1], start: -30, end: -5 };
    expect(extentAlong(stretchPrism(mesh, down, { ...down, end: 0 })!.positions, 2)).toEqual([12, 42]);
  });

  it("stretches a symmetric extrusion about its plane", () => {
    const mesh = block(50, 80, -10, 10);
    expect(extentAlong(stretchPrism(mesh, up(-10, 10), up(-25, 25))!.positions, 2)).toEqual([-25, 25]);
  });

  it("refuses what it cannot stretch exactly", () => {
    const mesh = block(50, 80, 0, 30);
    expect(stretchPrism(mesh, up(0, 30), up(0, -10))).toBeNull();
    expect(stretchPrism(mesh, up(0, 30), up(0, 0))).toBeNull();
    expect(stretchPrism(mesh, up(0, 30), up(0, 40, 3))).toBeNull();
    expect(stretchPrism(mesh, up(0, 30), { ...up(0, 40), direction: [1, 0, 0] })).toBeNull();
  });
});

describe("answerToDraw", () => {
  it("draws an answer for an older value at the length the handle has reached, not behind it", () => {
    const answer = block(50, 80, 0, 31);
    expect(extentAlong(answerToDraw(answer, up(0, 31), up(0, 38)).positions, 2)).toEqual([0, 38]);
  });

  it("draws the answer as it is when it is for the latest value or nothing can be stretched", () => {
    const answer = block(50, 80, 0, 31);
    expect(answerToDraw(answer, up(0, 31), up(0, 31))).toBe(answer);
    expect(answerToDraw(answer, up(0, 31), null)).toBe(answer);
    expect(answerToDraw(answer, null, up(0, 40))).toBe(answer);
  });
});

describe("prismOf", () => {
  const frame: Frame = { origin: [0, 0, 5], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] };
  const dialog = (values: Record<string, string>, more: Partial<PrismDialog> = {}): PrismDialog => ({
    kind: "extrude",
    values: { startType: "value", endType: "value", start: "0", end: "10", ...values },
    directionPicked: false,
    inWorkPart: false,
    place: { frame, centre: [2, 3, 5] },
    read: (field) => Number(values[field] ?? { start: 0, end: 10 }[field] ?? 0),
    ...more,
  });

  it("gives the extrusion of a section in one sketch along its normal, turned by Reverse", () => {
    expect(prismOf(dialog({}))).toEqual({ origin: [2, 3, 5], direction: [0, 0, 1], start: 0, end: 10 });
    expect(prismOf(dialog({ "direction.reverse": "true", start: "-2" }))).toEqual({ origin: [2, 3, 5], direction: [-0, -0, -1], start: -2, end: 10 });
  });

  it("takes a symmetric value as the same distance on both sides", () => {
    expect(prismOf(dialog({ endType: "symmetricValue", end: "4" }))).toMatchObject({ start: -4, end: 4 });
  });

  it("is none for what is not a straight prism, or not the tool body drawn", () => {
    expect(prismOf(dialog({}, { kind: "revolve" }))).toBeNull();
    expect(prismOf(dialog({ draft: "fromStartLimit" }))).toBeNull();
    expect(prismOf(dialog({}, { directionPicked: true }))).toBeNull();
    expect(prismOf(dialog({ "direction.type": "vector" }))).toBeNull();
    expect(prismOf(dialog({}, { inWorkPart: true }))).toBeNull();
    expect(prismOf(dialog({ endType: "untilNext" }))).toBeNull();
    expect(prismOf(dialog({ startType: "throughAll" }))).toBeNull();
    expect(prismOf(dialog({ showResult: "true" }))).toBeNull();
    expect(prismOf(dialog({}, { place: null }))).toBeNull();
  });
});
