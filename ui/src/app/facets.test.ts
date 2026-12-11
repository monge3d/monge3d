// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";

import type { EngineClient } from "../engine/client";
import { fnv1a64 } from "../engine/facets";
import { Writer } from "../engine/wire";
import { drawSavedPicture, dropSavedPicture, takeDecodedFacets } from "./facets";

// Both reach the controller, which needs a window.
vi.mock("./arrangements", () => ({ shownMesh: (shown: { doc: number }, parts: Map<number, unknown>) => parts.get(shown.doc) }));
vi.mock("../viewport/ViewportScene", () => ({ ViewportScene: { madeSoFar: () => 0, onContentDrawn: () => () => undefined } }));

const ENGINE = "Open CASCADE 7.9.1, facets 1";
const floats = (values: number[]): Uint32Array => new Uint32Array(new Float32Array(values).buffer);

function facetsText(model: string): string {
  const bytes = new Writer()
    .u32Array([1, 0, 3])
    .u32Array([1, 0, 2])
    .u32Array(floats([0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .u32Array(floats([0, 0, 1, 0, 0, 1, 0, 0, 1]))
    .u32Array([0, 1, 2])
    .u32Array(floats([0, 0, 0, 1, 0, 0]))
    .u32Array([1, 1, 1, 1])
    .string(JSON.stringify({ faces: ["F1"], edges: ["E1"], vertices: [], bodies: [{ name: "Body (1)" }] }))
    .finish();
  const body = btoa(String.fromCharCode(...new Uint8Array(bytes)));
  return `monge3d-facets 1\n${JSON.stringify({ model, engine: ENGINE, tolerance: [0.08, 0.0005, 0.5] })}\n${fnv1a64(body)}\n${body}`;
}

/** An engine whose saved file pictures part P with facets for `pictured`, while P's own file is now at `current`. */
function engineFor(pictured: string, current: string): EngineClient {
  const reply = {
    parts: { P: { model: current, facets: `facets-${current}` } },
    picture: { parts: [{ part: "P", model: pictured, facets: `facets-${pictured}` }], occurrences: [[0, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], null]] },
    texts: { [`facets-${pictured}`]: facetsText(pictured), [`facets-${current}`]: facetsText(current) },
    engine: ENGINE,
  };
  return {
    savedFacets: () => Promise.resolve(reply),
    textsOf: (keys: Iterable<string>, given?: Map<string, string>) => Promise.resolve(new Map([...keys].map((key) => [key, given!.get(key)!]))),
  } as unknown as EngineClient;
}

describe("the meshes a saved picture decodes", () => {
  it("are taken once by the part opened lightweight", async () => {
    expect(await drawSavedPicture(engineFor("m1", "m1"), "file")).toBe(true);
    expect([...(takeDecodedFacets("P")?.indices ?? [])]).toEqual([0, 1, 2]);
    expect(takeDecodedFacets("P")).toBeUndefined();
  });

  it("go with an opening that failed", async () => {
    expect(await drawSavedPicture(engineFor("m1", "m1"), "file")).toBe(true);
    dropSavedPicture();
    expect(takeDecodedFacets("P")).toBeUndefined();
  });

  it("never reach a later opening whose picture is older than the part", async () => {
    expect(await drawSavedPicture(engineFor("m1", "m1"), "first")).toBe(true);
    expect(await drawSavedPicture(engineFor("m1", "m2"), "second")).toBe(false);
    expect(takeDecodedFacets("P")).toBeUndefined();
    dropSavedPicture();
  });
});
