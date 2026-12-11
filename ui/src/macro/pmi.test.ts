// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { ListedPmi, StoredPmi } from "../engine/types";
import { summarize, summaryText } from "../llm/describe";
import { addPmi, journalPmiOf, type JournalPmi, pmiRequestOf, removePmi, type PmiEngine } from "./pmi";

const top = { type: "face", name: "box:1:zmax" } as const;
const plane = { origin: [0, 0, 0], normal: [0, -1, 0], xAxis: [1, 0, 0], yAxis: [0, 0, 1] } as const;

function fakeEngine(kept: StoredPmi[] = []) {
  const laid: unknown[] = [];
  const engine: PmiEngine = {
    documentState: async () => ({ pmi: kept }),
    layPmi: async (_doc, request) => {
      laid.push(request);
      return { ...request, type: request.type === "rapid" ? "linear" : request.type, method: request.method ?? "inferred", plane, origin: [1, 2], views: [], allViews: false, value: 80, laid: { text: "80" } } as never;
    },
    layPmiAnnotation: async (_doc, request) => {
      laid.push(request);
      return { ...request, plane, origin: [3, 4], views: [], allViews: false, laid: { kind: request.type, origin: [3, 4], items: [] } } as never;
    },
    savePmi: async (_doc, pmi) => void kept.push(pmi),
    deletePmi: async (_doc, name) => void kept.splice(kept.findIndex((each) => each.name === name), 1),
    listPmi: async () => kept.map((each) => ({ ...each, ...("method" in each ? { value: 80, laid: { text: "80±0.1" } } : { laid: { items: [] } }) }) as ListedPmi),
  };
  return { engine, kept, laid };
}

describe("the PMI of a journal", () => {
  it("are asked with the fields of their type, the method of a dimension and the letter of a datum by default", () => {
    expect(pmiRequestOf("radial", { refs: [top] }, [])).toEqual({ type: "radial", refs: [top], method: "diameter" });
    expect(pmiRequestOf("datumFeature", { refs: [top] }, ["A", "B"])).toEqual({ type: "datumFeature", refs: [top], letter: "C" });
    expect(pmiRequestOf("featureControlFrame", { refs: [top], characteristic: "position", tolerance: 0.2, datums: ["A", { letter: "B", modifier: "M" }] }, [])).toEqual({
      type: "featureControlFrame",
      refs: [top],
      characteristic: "position",
      tolerance: "0.2",
      datums: [{ letter: "A" }, { letter: "B", modifier: "M" }],
    });
    expect(pmiRequestOf("surfaceFinish", { refs: [top], ra: 1.6, name: "Ra", alternate: 1 }, [])).toEqual({ type: "surfaceFinish", refs: [top], ra: "1.6", alternate: 1 });
  });

  it("number a datum target after the targets of its letter, and lay a PMI on the plane of a face", () => {
    expect(pmiRequestOf("datumTarget", { refs: [top], target: "area", area: "circle", width: 6 }, [], [{ letter: "A", number: 1 }, { letter: "B", number: 4 }])).toEqual({ type: "datumTarget", refs: [top], target: "area", area: "circle", width: "6", letter: "A", number: 2 });
    expect(pmiRequestOf("note", { text: "X", planeOn: top }, [])).toEqual({ type: "note", refs: [], text: "X", planeOn: top });
  });

  it("refuse a type, a field or a note that the program has not, saying what it takes", () => {
    expect(() => pmiRequestOf("target", {}, [])).toThrow(/^a PMI type is linear, radial, angular, chamfer, thickness, arcLength, ordinate, holeCallout, datumFeature, datumTarget, featureControlFrame, note, surfaceFinish$/);
    expect(() => pmiRequestOf("datumTarget", {}, [])).toThrow('a datum target is on one face: refs: [{ type: "face", name }]');
    expect(() => pmiRequestOf("linear", { refs: [top], value: 80 }, [])).toThrow("a linear PMI takes refs, method, tolerance, precision, name, views, alternate, planeOn, not value");
    expect(() => pmiRequestOf("note", { text: "X", planeOn: top, alternate: 1 }, [])).toThrow("planeOn and alternate both choose the plane: give one");
    expect(() => pmiRequestOf("note", { text: "X", planeOn: "top" }, [])).toThrow(/^planeOn is a planar face/);
    expect(() => pmiRequestOf("note", {}, [])).toThrow(/^a note has a text/);
    expect(() => pmiRequestOf("linear", { refs: top }, [])).toThrow(/^refs is a list/);
    expect(() => pmiRequestOf("linear", { refs: [top], alternate: -1 }, [])).toThrow(/^alternate is a whole number/);
  });

  it("are kept named in order and shown in every view, then read back as laid out", async () => {
    const { engine, kept } = fakeEngine();
    expect(await addPmi(engine, 1, "linear", { refs: [top, top], tolerance: { type: "equalBilateral", upper: 0.1 } })).toEqual({
      name: "Linear (1)",
      type: "linear",
      on: ["box:1:zmax", "box:1:zmax"],
      method: "inferred",
      tolerance: { type: "equalBilateral", upper: 0.1 },
      value: 80,
      text: "80±0.1",
    });
    expect(kept[0]).toMatchObject({ name: "Linear (1)", plane: { origin: [0, 0, 0], normal: [0, -1, 0], xAxis: [1, 0, 0] }, origin: [1, 2], views: ["Trimetric"], allViews: true });
    expect(await addPmi(engine, 1, "datumFeature", { refs: [top], views: ["Top"] })).toEqual({ name: "Datum Feature Symbol (1)", type: "datumFeature", on: ["box:1:zmax"], letter: "A" });
    expect(kept[1]).toMatchObject({ views: ["Top"], allViews: false });
    await expect(addPmi(engine, 1, "note", { text: "X", views: [] })).rejects.toThrow(/^views is a list of model view names/);
    await expect(removePmi(engine, 1, "nope")).rejects.toThrow('no PMI nope; the PMI are "Linear (1)", "Datum Feature Symbol (1)"');
    await removePmi(engine, 1, "linear (1)");
    expect(kept.map((each) => each.name)).toEqual(["Datum Feature Symbol (1)"]);
  });

  it("read a frame's datums, a retained PMI's reason and one not laid out", () => {
    const frame = { name: "F", type: "featureControlFrame", refs: [], dimension: "Radial (1)", plane, origin: [0, 0], characteristic: "position", zone: "diameter", tolerance: "0.2", material: "M", datums: [{ letter: "A" }, { letter: "B", modifier: "M" }], views: [], allViews: true, laid: { kind: "featureControlFrame", origin: [0, 0], items: [] }, retained: "the dimension is gone" } as unknown as ListedPmi;
    expect(journalPmiOf(frame)).toEqual({ name: "F", type: "featureControlFrame", on: [], dimension: "Radial (1)", characteristic: "position", tolerance: "0.2", zone: "diameter", material: "M", datums: ["A", "BM"], retained: "the dimension is gone" });
    const lost = { name: "L", type: "linear", method: "inferred", refs: [top], plane, origin: [0, 0], views: [], allViews: true, error: "no face box:1:zmax" } as unknown as ListedPmi;
    expect(journalPmiOf(lost)).toEqual({ name: "L", type: "linear", on: ["box:1:zmax"], method: "inferred", error: "no face box:1:zmax" });
  });

  it("are described with what each reads when the listing is given", () => {
    const pmi = [{ name: "D1", type: "linear", refs: [top] }, { name: "N", type: "note", refs: [], text: "A\nB" }];
    const state = { features: [], bodies: [], expressions: [], units: "mm", current: 0, pmi } as never;
    const reading: JournalPmi[] = [
      { name: "D1", type: "linear", on: ["box:1:zmax"], method: "inferred", value: 80, text: "80±0.1" },
      { name: "N", type: "note", on: [], text: "A\nB" },
    ];
    const text = summaryText(summarize("p", state, null, [], { pmi: reading }));
    expect(text).toContain('pmi (3):\n  1 linear, 1 note\n  "D1" linear value 80 reads "80±0.1" on face box:1:zmax\n  "N" note "A\\nB" on nothing');
  });
});
