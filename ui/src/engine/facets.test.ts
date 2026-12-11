// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { fnv1a64, readFacets } from "./facets";
import { optionalTextKeys } from "./optionalTexts";
import { Writer } from "./wire";

const floats = (values: number[]): Uint32Array => new Uint32Array(new Float32Array(values).buffer);

/** Facets as the engine writes them: one triangle, one edge, one body. */
function written(indices = [0, 1, 2], faceRange = [1, 0, 3]): string {
  const bytes = new Writer()
    .u32Array(faceRange)
    .u32Array([1, 0, 2])
    .u32Array(floats([0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .u32Array(floats([0, 0, 1, 0, 0, 1, 0, 0, 1]))
    .u32Array(indices)
    .u32Array(floats([0, 0, 0, 1, 0, 0]))
    .u32Array([1, 1, 1, 1])
    .string(JSON.stringify({ faces: ["F1"], edges: ["E1"], vertices: [], bodies: [{ name: "Body (1)" }] }))
    .finish();
  const body = btoa(String.fromCharCode(...new Uint8Array(bytes)));
  return `monge3d-facets 1\n${JSON.stringify({ model: "12:abc", engine: "Open CASCADE 7.9.1, facets 1", tolerance: [0.08, 0.0005, 0.5] })}\n${fnv1a64(body)}\n${body}`;
}

describe("saved facets", () => {
  it("hashes as the engine does", () => {
    expect(fnv1a64("")).toBe("cbf29ce484222325");
    expect(fnv1a64("a")).toBe("af63dc4c8601ec8c");
    expect(fnv1a64("foobar")).toBe("85944171f73967e8");
  });

  it("reads back the mesh and the names", () => {
    const read = readFacets(written());
    expect(read?.model).toBe("12:abc");
    expect(read?.engine).toBe("Open CASCADE 7.9.1, facets 1");
    expect([...read!.mesh.indices]).toEqual([0, 1, 2]);
    expect([...read!.mesh.positions]).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect([...read!.mesh.bodyRanges]).toEqual([1, 1, 1, 1]);
    expect(read!.names.faces).toEqual(["F1"]);
  });

  it("refuses facets altered, cut or of another format", () => {
    const text = written();
    const last = text.length - 6;
    expect(readFacets(text.slice(0, last) + (text[last] === "A" ? "B" : "A") + text.slice(last + 1))).toBeNull();
    expect(readFacets(text.slice(0, text.length / 2))).toBeNull();
    expect(readFacets(text.replace("monge3d-facets 1", "monge3d-facets 2"))).toBeNull();
  });

  it("reads facets written under the working name", () => {
    const read = readFacets(written().replace("monge3d-facets 1", "forge3d-facets 1"));
    expect(read?.model).toBe(readFacets(written())?.model);
    expect([...read!.mesh.bodyRanges]).toEqual([1, 1, 1, 1]);
  });

  it("refuses a consistent text whose mesh does not hold together", () => {
    expect(readFacets(written([0, 1, 3]))).toBeNull();
    expect(readFacets(written([0, 1]))).toBeNull();
    expect(readFacets(written([0, 1, 2], [1, 1, 3]))).toBeNull();
    expect(readFacets(written([0, 1, 2], [1, 0]))).toBeNull();
  });

  it("names the facets and picture keys a file can do without, not its imported files", () => {
    const part = JSON.stringify({ format: "monge3d-part", facets: { key: "9:f1", model: "3:m" }, features: [{ pooledContent: "40:step" }] });
    expect([...optionalTextKeys(part)]).toEqual(["9:f1"]);
    const assembly = JSON.stringify({
      format: "monge3d-assembly",
      parts: [
        { id: "a", content: { picture: { key: "7:p" }, facets: { key: "9:f2" } } },
        { id: "b", content: { features: [{ pooledContent: "40:step" }] } },
      ],
    });
    expect([...optionalTextKeys(assembly)].sort()).toEqual(["7:p", "9:f2"]);
    expect(optionalTextKeys("not json").size).toBe(0);
  });
});
