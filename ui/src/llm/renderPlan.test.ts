// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { chooseLabels, edgeSegments, fitCamera, highlightIds, legendText, placedMeshes, projectPoint, vertexFaceIds, viewAxes } from "./renderPlan";

const box = [0, 0, 0, 10, 0, 0, 0, 20, 0, 0, 0, 5, 10, 20, 5];
const close = (actual: ArrayLike<number>, expected: readonly number[]) => Array.from(actual).forEach((value, k) => expect(value).toBeCloseTo(expected[k]!, 9));

describe("the camera of a standard view", () => {
  it("looks along the axes of the third-angle views and from +x -y +z in iso", () => {
    close(viewAxes("front").towards, [0, -1, 0]);
    close(viewAxes("top").towards, [0, 0, 1]);
    close(viewAxes("bottom").towards, [0, 0, -1]);
    close(viewAxes("right").towards, [1, 0, 0]);
    close(viewAxes("left").towards, [-1, 0, 0]);
    close(viewAxes("back").towards, [0, 1, 0]);
    close(viewAxes("iso").towards, [1 / Math.sqrt(3), -1 / Math.sqrt(3), 1 / Math.sqrt(3)]);
    close(viewAxes("iso").up, [-1 / Math.sqrt(6), 1 / Math.sqrt(6), 2 / Math.sqrt(6)]);
  });

  it("frames the part with a margin, in the shape of the image", () => {
    const front = fitCamera(box, "front", 4 / 3);
    close(front.centre, [5, 10, 2.5]);
    expect(front.halfWidth).toBeCloseTo(5.4, 9);
    expect(front.halfHeight).toBeCloseTo(4.05, 9);
    expect(front.halfDepth).toBeCloseTo(10, 9);
    const top = fitCamera(box, "top", 4 / 3);
    expect(top.halfHeight).toBeCloseTo(10.8, 9);
    expect(top.halfWidth).toBeCloseTo(14.4, 9);
  });

  it("projects the middle of the part to the middle of the image, +x to the right and +z up in front", () => {
    const front = fitCamera(box, "front", 4 / 3);
    close(projectPoint(front, [5, 10, 2.5], 768, 576), [384, 288]);
    const [x, y] = projectPoint(front, [10, 0, 5], 768, 576);
    expect(x).toBeCloseTo(384 + (5 / 5.4) * 384, 6);
    expect(y).toBeCloseTo(288 - (2.5 / 4.05) * 288, 6);
  });
});

describe("the entities highlighted", () => {
  it("are found by name among faces then edges, the others reported", () => {
    const found = highlightIds({ faces: ["a", "b"], edges: ["e1"], vertices: [], bodies: [] }, ["b", "e1", "zz"]);
    expect([...found.faces]).toEqual([2]);
    expect([...found.edges]).toEqual([1]);
    expect(found.unknown).toEqual(["zz"]);
  });

  it("split the edge polylines into segments, and colour faces through the face id of each vertex", () => {
    const mesh = { edgeRanges: new Uint32Array([1, 0, 3, 2, 3, 2]), edgePositions: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 5, 5, 5, 6, 6, 6]) };
    expect(edgeSegments(mesh, new Set([2]))).toEqual({ plain: [0, 0, 0, 1, 0, 0, 1, 0, 0, 2, 0, 0], marked: [5, 5, 5, 6, 6, 6] });
    const faces = { faceRanges: new Uint32Array([7, 0, 3, 9, 3, 3]), indices: new Uint32Array([0, 1, 2, 2, 3, 4]), positions: new Float32Array(18) };
    expect([...vertexFaceIds(faces)]).toEqual([7, 7, 9, 9, 9, 0]);
  });
});

describe("the labels of the faces seen", () => {
  const buffer = (width: number, height: number, idAt: (x: number, y: number) => number) => {
    const ids = new Uint32Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) ids[y * width + x] = idAt(x, y);
    return ids;
  };

  it("label the faces seen the most first, at the pixel nearest the middle of what is seen", () => {
    const ids = buffer(60, 10, (x, y) => (x < 30 ? (y < 9 ? 2 : 4) : x < 58 ? 1 : 3));
    const labels = chooseLabels(ids, 60, 10, ["one", "two", "three"]);
    expect(labels).toEqual([
      { tag: "F1", name: "one", x: 43, y: 4 },
      { tag: "F2", name: "two", x: 14, y: 4 },
    ]);
    expect(legendText(labels)).toBe("F1 one\nF2 two");
    expect(chooseLabels(ids, 60, 10, ["one", "two"], 1).map((each) => each.name)).toEqual(["one"]);
  });

  it("leave out a face hidden or too small, one without a name, and a label overlapping one placed", () => {
    expect(chooseLabels(buffer(20, 10, () => 0), 20, 10, ["a"])).toEqual([]);
    expect(chooseLabels(buffer(60, 10, (x) => (x < 30 ? 1 : 2)), 60, 10, ["", "b"]).map((each) => each.name)).toEqual(["b"]);
    expect(chooseLabels(buffer(20, 10, (x) => (x < 12 ? 1 : 2)), 20, 10, ["a", "b"]).map((each) => each.name)).toEqual(["a"]);
    expect(legendText([])).toBe("no face labelled");
  });
});

describe("the components of an assembly drawn in one mesh", () => {
  // Two bodies of one triangle each, the second body's face 2 and edge 2.
  const mesh = {
    faceRanges: new Uint32Array([1, 0, 3, 2, 3, 3]),
    edgeRanges: new Uint32Array([1, 0, 2, 2, 2, 2]),
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
    edgePositions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1]),
    bodyRanges: new Uint32Array([1, 1, 1, 1, 2, 1, 2, 1]),
  };
  const moved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 30, 1];
  const turned = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  it("places each occurrence by its matrix, its normals turned, and tags its vertices with its id", () => {
    const drawn = placedMeshes([
      { mesh, matrix: moved, id: 1, colour: [1, 0, 0] },
      { mesh, matrix: turned, id: 2, colour: [0, 0, 1] },
    ]);
    expect(drawn.positions.length).toBe(36);
    close(drawn.positions.slice(3, 6), [11, 0, 30]);
    close(drawn.positions.slice(18 + 3, 18 + 6), [0, 1, 0]);
    close(drawn.normals.slice(18, 21), [0, 0, 1]);
    expect([...drawn.ids]).toEqual([1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2]);
    expect([...drawn.indices]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    close(drawn.colours.slice(0, 3), [1, 0, 0]);
    close(drawn.colours.slice(33, 36), [0, 0, 1]);
    close(drawn.plain.slice(0, 6), [10, 0, 30, 11, 0, 30]);
  });

  it("draws only the bodies the occurrence shows, each in its own colour unless the component gives one, highlighted edges apart", () => {
    const drawn = placedMeshes([{ mesh, matrix: moved, id: 1, bodies: [1], colour: [0.5, 0.5, 0.5], bodyColours: [[1, 0, 0], [0, 1, 0]], highlighted: true }]);
    expect([...drawn.indices]).toEqual([3, 4, 5]);
    close(drawn.colours.slice(9, 12), [0, 1, 0]);
    expect(drawn.plain).toEqual([]);
    close(drawn.marked, [10, 0, 31, 11, 0, 31]);
  });

  it("labels components with their own tag", () => {
    const ids = new Uint32Array(100).fill(1);
    expect(chooseLabels(ids, 10, 10, ["1 \"frame\" (part \"cadre\")"], undefined, "C")[0]?.tag).toBe("C1");
  });
});
