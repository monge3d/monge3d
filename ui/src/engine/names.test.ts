// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { expandNames, facetNamesOf } from "./names";
import type { BodyRange, EntityNames } from "./types";

/** What `facetLists` in the engine writes: per name its count of faces, the first id, then zigzag differences. */
function lists(names: number[][]): string {
  const bytes: number[] = [];
  const put = (value: number) => {
    while (value >= 0x80) {
      bytes.push((value % 0x80) | 0x80);
      value = Math.floor(value / 0x80);
    }
    bytes.push(value);
  };
  for (const faces of names) {
    put(faces.length);
    let previous = 0;
    for (const face of faces) {
      const step = face - previous;
      put(step >= 0 ? 2 * step : -2 * step - 1);
      previous = face;
    }
  }
  return btoa(String.fromCharCode(...bytes));
}

const range = (name: string, firstFace: number, faceCount: number, firstEdge: number, edgeCount: number, firstVertex: number, vertexCount: number): BodyRange => ({
  name,
  feature: 1,
  firstFace,
  faceCount,
  firstEdge,
  edgeCount,
  firstVertex,
  vertexCount,
});

describe("facet names", () => {
  it("lists each edge and vertex by the faces around it, ids far apart and going back included", () => {
    expect(facetNamesOf(lists([[1, 2], [300, 2], [10, 200000, 3]]), "edge", "facet:t", 3)).toEqual(["edge(facet:t#1|facet:t#2)", "edge(facet:t#300|facet:t#2)", "edge(facet:t#10|facet:t#200000|facet:t#3)"]);
    expect(() => facetNamesOf(lists([[1, 2]]), "edge", "facet:t", 2)).toThrow("damaged");
  });

  it("writes out a facet body's names among the others, in the order of the ids, only when first read", () => {
    const sent = {
      faces: ["box:1:xmin", "box:1:xmax"],
      edges: ["edge(box:1:xmax|box:1:xmin)"],
      vertices: ["vertex(box:1:xmax|box:1:xmin)"],
      bodies: [range("1", 1, 1, 1, 0, 1, 1), range("2", 2, 3, 1, 3, 2, 2), range("3", 5, 1, 4, 1, 4, 0)],
      facets: [{ body: 1, prefix: "facet:2", edges: lists([[1, 2], [2, 3], [1, 3]]), vertices: lists([[1, 3, 2], [2]]) }],
    };
    const names: EntityNames = expandNames(sent);
    expect(names.faces).toEqual(["box:1:xmin", "facet:2#1", "facet:2#2", "facet:2#3", "box:1:xmax"]);
    expect(names.edges).toEqual(["edge(facet:2#1|facet:2#2)", "edge(facet:2#2|facet:2#3)", "edge(facet:2#1|facet:2#3)", "edge(box:1:xmax|box:1:xmin)"]);
    expect(names.vertices).toEqual(["vertex(box:1:xmax|box:1:xmin)", "vertex(facet:2#1|facet:2#3|facet:2#2)", "vertex(facet:2#2)"]);
    expect(names.edges).toBe(names.edges);
    expect({ ...names }.faces).toEqual(names.faces);
    expect(names.bodies).toBe(sent.bodies);
  });

  it("gives names sent whole as they are", () => {
    const sent = { faces: ["a"], edges: [], vertices: [], bodies: [range("1", 1, 1, 1, 0, 1, 0)] };
    expect(expandNames(sent)).toBe(sent);
  });
});
