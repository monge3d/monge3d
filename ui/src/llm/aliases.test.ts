// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import types from "virtual:monge3d-journal-types";
import { describe, expect, it } from "vitest";

import type { JournalApi } from "../macro/api";
import { aliasesOf, withAliases } from "./aliases";
import { checkedApi, lenientParams } from "./checks";

const part = { names: async () => ({ faces: [], edges: [], vertices: [], bodies: [] }), features: async () => [] };

describe("the names of a parameter taken from a neighbouring feature", () => {
  it("read the point, the body and the axis by the name each feature gives them", () => {
    expect(aliasesOf("cylinder", types)).toEqual({ origin: "point", position: "point", location: "point", body: "target", direction: "axis", length: "height", depth: "height" });
    expect(aliasesOf("cone", types)).toMatchObject({ origin: "point", body: "target", direction: "axis", length: "height" });
    expect(aliasesOf("block", types)).toEqual({ point: "origin", position: "origin", location: "origin", body: "target" });
    expect(aliasesOf("sphere", types)).toEqual({ point: "center", origin: "center", position: "center", location: "center", body: "target" });
    for (const type of ["edgeBlend", "chamfer", "shell"]) expect(aliasesOf(type, types)).toMatchObject({ target: "body" });
    expect(aliasesOf("extrude", types)).toMatchObject({ body: "target", axis: "direction", distance: "end", depth: "end" });
    expect(aliasesOf("revolve", types)).toMatchObject({ body: "target", direction: "axis" });
    expect(aliasesOf("unite", types)).toMatchObject({ body: "target", tool: "tools" });
    expect(aliasesOf("tube", types)).toMatchObject({ diameter: "outerDiameter" });
  });

  it("are none where a feature has two parameters the name could stand for", () => {
    const datumPlane = aliasesOf("datumPlane", types);
    for (const name of ["axis", "direction", "origin"]) expect(datumPlane[name]).toBeUndefined();
    expect(aliasesOf("datumCsys", types).origin).toBeUndefined();
    expect(aliasesOf("datumCsys", types).point).toBeUndefined();
  });

  it("never shadow a parameter of the feature, never stand for its center unless it is its only point, and never make a radius a diameter", () => {
    for (const [type, keys] of Object.entries(types.features)) {
      const aliases = aliasesOf(type, types);
      const names = keys.map((key) => key.name);
      for (const [alias, meant] of Object.entries(aliases)) {
        expect([type, names.includes(alias)]).toEqual([type, false]);
        expect([type, names.includes(meant)]).toEqual([type, true]);
      }
      expect([type, aliases.center, aliases.radius]).toEqual([type, undefined, undefined]);
    }
  });

  it("rename an alias given alone, keep both when the parameter is also given, and make one tool a list", () => {
    expect(withAliases("cylinder", { origin: [1, 2, 3], body: "4", diameter: 5, length: 10 }, types)).toEqual({ point: [1, 2, 3], target: "4", diameter: 5, height: 10 });
    expect(withAliases("cylinder", { origin: [1, 2, 3], point: [0, 0, 0], diameter: 5, height: 1 }, types)).toEqual({ origin: [1, 2, 3], point: [0, 0, 0], diameter: 5, height: 1 });
    expect(withAliases("unite", { body: "1", tool: "2" }, types)).toEqual({ target: "1", tools: ["2"] });
    expect(withAliases("edgeBlend", { edges: ["e"], radius: 8, target: "81" }, types)).toEqual({ edges: ["e"], radius: 8, body: "81" });
    expect(withAliases("block", { point: [200, 0, 0], dx: 10, dy: 20, dz: 5 }, types)).toEqual({ origin: [200, 0, 0], dx: 10, dy: 20, dz: 5 });
  });

  it("pass the checks of a model's journal, which then sends the parameter by its own name", async () => {
    const sent: unknown[] = [];
    const api = { ...part, addFeature: async (_type: string, params: unknown) => (sent.push(params), 1) } as unknown as JournalApi;
    await checkedApi(api).addFeature("edgeBlend", { edges: [], radius: 8, target: "81" } as never);
    await checkedApi(api).addFeature("cylinder", { origin: [0, 0, 5], direction: [0, 1, 0], diameter: 10, depth: 20 } as never);
    expect(sent).toEqual([{ edges: [], radius: 8, body: "81" }, { point: [0, 0, 5], axis: [0, 1, 0], diameter: 10, height: 20 }]);
    expect(await lenientParams("extrude", { sketch: 1, distance: 12 }, part)).toEqual({ sketch: 1, end: 12 });
  });
});

describe("the refusals of a model's journal for want of a body", () => {
  const bodies = { names: async () => ({ faces: [], edges: [], vertices: [], bodies: [{ name: "2", feature: 2, firstFace: 0 }, { name: "4", feature: 4, firstFace: 6 }] }), features: async () => [{ id: 2, type: "extrude" }, { id: 4, type: "cylinder" }] };

  it("list the bodies measureBody may be given", async () => {
    const api = { ...bodies, measureBody: async () => Promise.reject(new Error("the body to measure must be named")) } as unknown as JournalApi;
    await expect(checkedApi(api).measureBody()).rejects.toThrow('the body to measure must be named: part.measureBody("<body name>"); bodies of the part: "2" (feature 2 extrude), "4" (feature 4 cylinder)');
  });

  it("say how to keep material that touches no body as a body of its own", async () => {
    const api = { ...bodies, addFeature: async () => Promise.reject(new Error("the new material does not touch the body: nothing to unite it with")) } as unknown as JournalApi;
    await expect(checkedApi(api).addFeature("cylinder", { diameter: 5, height: 5 } as never)).rejects.toThrow('nothing to unite it with; boolean: "none" (or "new") makes it a body of its own');
  });
});
