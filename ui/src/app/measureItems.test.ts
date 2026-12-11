// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { axisSpan, bodiesToMeasure, componentBodyKey, componentBodyOfKey, distanceToSegment, inFrame, isPickItem, keysOfMeasured, liesOn, measuredPairs, MEASURE_LIST_LIMIT, movedUp, nearAxis, pointMeasures, takeBody, verticesOf, withBody, withMeasured, withSetMember, type MeasuredAxis, type MeasuredBody, type MeasuredPoint, type MeasureItem } from "./measureItems";

const point = (x: number): MeasuredPoint => ({ kind: "location", at: [x, 0, 0], label: "Point on Face" });

describe("the List of Measure", () => {
  it("takes objects and points together, a third item starting again", () => {
    const face = { kind: "face" as const, id: 3 };
    const two = withMeasured(withMeasured([], point(1)), face);
    expect(two).toEqual([point(1), face]);
    expect(withMeasured(two, point(5))).toEqual([point(5)]);
  });
  it("lets an object listed go when it is picked again, never a point", () => {
    const edge = { kind: "edge" as const, id: 2 };
    expect(withMeasured([edge], edge)).toEqual([]);
    expect(withMeasured([point(1)], point(1))).toEqual([point(1), point(1)]);
  });
});

describe("the measures of points", () => {
  it("gives the coordinates of one point", () => {
    const found = pointMeasures([1.23456, -2, 0]);
    expect(found.results).toEqual([{ label: "Point", value: "1.2346, -2, 0 mm" }]);
    expect(found.at).toEqual([1.23456, -2, 0]);
    expect(found.lines).toEqual([]);
  });
  it("gives the distance and the delta between two, with the line between them", () => {
    const found = pointMeasures([0, 0, 0], [3, 4, -12]);
    expect(found.results).toEqual([
      { label: "Distance", value: "13 mm" },
      { label: "Delta X, Y, Z", value: "3, 4, -12 mm" },
    ]);
    expect(found.at).toEqual([1.5, 2, -6]);
    expect(found.lines).toEqual([0, 0, 0, 3, 4, -12]);
  });
});

describe("the axis an object offers to Measure", () => {
  const axis = (id: number): MeasuredAxis => ({ kind: "inferredAxis", of: { kind: "face", id }, label: "Axis of Face", point: [0, 0, 0], direction: [0, 0, 1], span: [[0, 0, -2], [0, 0, 12]] });

  it("is listed apart from its face, and a second click on it takes it out", () => {
    const face = { kind: "face" as const, id: 4 };
    const both = withMeasured(withMeasured([], face), axis(4));
    expect(both).toEqual([face, axis(4)]);
    expect(both.filter(isPickItem)).toEqual([face]);
    expect(withMeasured(both, axis(4))).toEqual([face]);
  });

  it("spans the object along the axis, a little longer on both ends", () => {
    const span = axisSpan([1, 0, 0, -1, 0, 10, 0, 1, 5], [0, 0, 0], [0, 0, 1]);
    expect(span).toEqual([[0, 0, -2], [0, 0, 12]]);
    expect(axisSpan([], [0, 0, 0], [0, 0, 1])).toBeNull();
  });

  it("is taken by the cursor near its dashes, or near the centre of a sphere", () => {
    const project = (at: readonly number[]): [number, number] => [100 + 10 * at[0]!, 100 - 10 * at[2]!];
    expect(nearAxis(axis(1), [105, 50], project)).toBe(true);
    expect(nearAxis(axis(1), [120, 50], project)).toBe(false);
    expect(nearAxis({ point: [1, 0, 1], span: null }, [113, 92], project)).toBe(true);
    expect(nearAxis({ point: [1, 0, 1], span: null }, [130, 92], project)).toBe(false);
    expect(distanceToSegment([0, 5], [0, 0], [0, 0])).toBe(5);
  });

  it("is none for a straight edge, which lies on its own axis", () => {
    expect(liesOn([0, 0, 0, 0, 0, 10], [0, 0, 3], [0, 0, 1])).toBe(true);
    expect(liesOn([5, 0, 0, 0, 5, 0], [0, 0, 0], [0, 0, 1])).toBe(false);
  });

  it("reads the vertices of a face through its indices and of an edge directly", () => {
    const mesh = {
      faceRanges: Uint32Array.from([7, 0, 3]),
      indices: Uint32Array.from([2, 0, 1]),
      positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      edgeRanges: Uint32Array.from([3, 1, 1]),
      edgePositions: Float32Array.from([9, 9, 9, 4, 5, 6]),
    };
    expect(verticesOf(mesh, { kind: "face", id: 7 })).toEqual([0, 1, 0, 0, 0, 0, 1, 0, 0]);
    expect(verticesOf(mesh, { kind: "edge", id: 3 })).toEqual([4, 5, 6]);
  });
});

describe("the methods of Measure", () => {
  const faces = (count: number) => Array.from({ length: count }, (_, k) => ({ kind: "face" as const, id: k + 1 }));

  it("grow the List beyond two items, but for Free, up to a limit", () => {
    let list: MeasureItem[] = [];
    for (const face of faces(3)) list = withMeasured(list, face, "chain");
    expect(list).toEqual(faces(3));
    for (const face of faces(MEASURE_LIST_LIMIT + 2)) list = withMeasured(list, { ...face, id: face.id + 10 }, "pairs");
    expect(list).toHaveLength(MEASURE_LIST_LIMIT);
  });

  it("measure the items in pairs, along a chain, or each against the first", () => {
    expect(measuredPairs(1, "free")).toEqual([]);
    expect(measuredPairs(2, "free")).toEqual([[0, 1]]);
    expect(measuredPairs(5, "pairs")).toEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(measuredPairs(4, "chain")).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
    expect(measuredPairs(4, "reference")).toEqual([
      [0, 1],
      [0, 2],
      [0, 3],
    ]);
  });
});

describe("the sets of Measure", () => {
  const edge = (id: number) => ({ kind: "edge" as const, id });
  const body: MeasuredBody = { kind: "body", name: "b1", label: "Body 1" };

  it("take members into the open set, and a second click lets one go", () => {
    let list = withSetMember([], edge(1), false, false, "free");
    list = withSetMember(list, edge(2), false, true, "free");
    list = withSetMember(list, body, false, true, "free");
    expect(list).toEqual([{ kind: "set", points: false, members: [edge(1), edge(2), body] }]);
    expect(withSetMember(list, edge(2), false, true, "free")).toEqual([{ kind: "set", points: false, members: [edge(1), body] }]);
  });

  it("start another set once New Set closed the last, and drop a set left empty", () => {
    const one = withSetMember([], edge(1), false, false, "free");
    const two = withSetMember(one, edge(2), false, false, "free");
    expect(two).toHaveLength(2);
    expect(withSetMember(one, edge(1), false, true, "free")).toEqual([]);
  });

  it("keep points apart from objects, the same point twice included", () => {
    const list = withSetMember(withSetMember([], point(1), true, false, "free"), point(1), true, true, "free");
    expect(list).toEqual([{ kind: "set", points: true, members: [point(1), point(1)] }]);
    expect(withSetMember(list, edge(3), false, true, "free")).toHaveLength(2);
  });
});

describe("the components of a delta in the WCS", () => {
  it("are read along the axes of its frame", () => {
    expect(inFrame([1, 2, 3], null)).toEqual([1, 2, 3]);
    expect(inFrame([1, 2, 3], { x: [0, 1, 0], y: [-1, 0, 0], normal: [0, 0, 1] })).toEqual([2, -1, 3]);
    expect(pointMeasures([0, 0, 0], [3, 4, 0], undefined, { x: [0, 1, 0], y: [-1, 0, 0], normal: [0, 0, 1] }).results[1]).toEqual({ label: "Delta X, Y, Z", value: "4, -3, 0 mm" });
  });
});

describe("editing the List and the bodies of Measure Body", () => {
  it("moves an item one place up, the first staying first", () => {
    expect(movedUp(["a", "b", "c"], 2)).toEqual(["a", "c", "b"]);
    expect(movedUp(["a", "b", "c"], 0)).toEqual(["a", "b", "c"]);
    expect(movedUp(["a", "b"], 5)).toEqual(["a", "b"]);
  });

  it("adds a body clicked, takes out one clicked again or with Shift", () => {
    expect(withBody(["1"], "2", false)).toEqual(["1", "2"]);
    expect(withBody(["1", "2"], "1", false)).toEqual(["2"]);
    expect(withBody(["1", "2"], "2", true)).toEqual(["1"]);
    expect(withBody(["1"], "3", true)).toEqual(["1"]);
  });

  it("keeps the only body taken on opening when it is clicked, then toggles as any other", () => {
    expect(takeBody(["1"], "1", false, "1")).toEqual(["1"]);
    expect(takeBody(["1"], "1", true, "1")).toEqual([]);
    expect(takeBody(["1"], "2", false, "1")).toEqual(["1", "2"]);
    expect(takeBody(["1"], "1", false, null)).toEqual([]);
    expect(takeBody(["1", "2"], "1", false, "1")).toEqual(["2"]);
  });

  it("measures the bodies of components as occurrences, the part's own beside them at the empty path", () => {
    const key = componentBodyKey([2, 5], "3:1");
    expect(componentBodyOfKey(key)).toEqual({ path: [2, 5], body: "3:1" });
    expect(componentBodyOfKey("3:1")).toBeNull();
    expect(bodiesToMeasure(["1", "2"])).toEqual({ bodies: ["1", "2"] });
    expect(bodiesToMeasure(["1", key])).toEqual({ occurrences: [{ occurrence: [], body: "1" }, { occurrence: [2, 5], body: "3:1" }] });
    expect(keysOfMeasured(bodiesToMeasure(["1", key]) as { occurrences: { occurrence: number[]; body: string }[] })).toEqual(["1", key]);
    expect(keysOfMeasured({ targets: ["1", "2"] })).toEqual(["1", "2"]);
  });
});
