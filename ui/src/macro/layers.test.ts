// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { AssemblyComponent, DocumentState } from "../engine/types";
import { layersMethods, type LayersEngine } from "./layers";

const component = (id: number, path: number[], visible: boolean, children: AssemblyComponent[] = []) => ({ id, path, name: `c${id}`, partName: "pin", visible, children, attributes: { Supplier: "Acme" } }) as unknown as AssemblyComponent;

function fake() {
  const sent: [string, ...unknown[]][] = [];
  const state = {
    features: [{ id: 1, type: "block", layer: 1 }, { id: 2, type: "cylinder", layer: 1 }, { id: 3, type: "datumPlane", layer: 1 }, { id: 4, type: "sketch", layer: 1 }, { id: 5, type: "line", layer: 1 }],
    featureVisibility: { "3": false },
    csysDisplay: { "0": { hidden: ["XY"] } },
    bodies: [
      { name: "1", feature: 1, kind: "solid", layer: 1, attributes: { name: "Plate" } },
      { name: "2", feature: 2, kind: "solid", layer: 20, attributes: { visible: false } },
    ],
    layers: { work: 1, statuses: { "20": "invisible" }, defaults: { enabled: false, solid: 1, sketch: 1, curve: 1, datum: 1 } },
    userAttributes: { Mass: 2 },
  } as unknown as DocumentState;
  const components = [component(1, [1], true, [component(5, [1, 5], true), component(6, [1, 6], true)]), component(2, [2], false)];
  const record = (name: string) => async (...args: unknown[]) => void sent.push([name, ...args.slice(1)]);
  const engine = {
    documentState: async () => state,
    assemblyState: async () => ({ components }),
    setBodyAttributes: record("setBodyAttributes"),
    setWorkLayer: record("setWorkLayer"),
    setLayerStatus: record("setLayerStatus"),
    moveToLayer: record("moveToLayer"),
    setLayerDefaults: record("setLayerDefaults"),
    updateComponents: record("updateComponents"),
    showOccurrences: record("showOccurrences"),
    updateComponent: record("updateComponent"),
    setDocAttributes: record("setDocAttributes"),
    setFeatureVisibility: record("setFeatureVisibility"),
    setCsysDisplay: record("setCsysDisplay"),
  } as unknown as LayersEngine;
  return { sent, api: layersMethods(engine, () => 7) };
}

describe("the visibility and layer methods of part", () => {
  it("find a body by its name or its title, and say which body stays unseen on an invisible layer", async () => {
    const { sent, api } = fake();
    await api.hide("plate");
    expect(await api.show(["2"])).toEqual(["2"]);
    expect(sent).toEqual([
      ["setBodyAttributes", "1", { visible: false }],
      ["setBodyAttributes", "2", { visible: null }],
    ]);
    expect((await api.bodies()).map((each) => [each.name, each.title, each.visible, each.shown])).toEqual([["1", "Plate", true, true], ["2", undefined, false, false]]);
  });

  it("hide and show sketches, datums and curves as one request kept by the part", async () => {
    const { sent, api } = fake();
    await api.hide([{ feature: 4 }, { feature: 3 }, { feature: 5 }]);
    await api.show({ feature: 3 });
    await api.show({ feature: 4 });
    expect(sent).toEqual([
      ["setFeatureVisibility", { 4: false, 5: false }],
      ["setFeatureVisibility", { 3: null }],
      ["setFeatureVisibility", { 4: true }],
    ]);
    expect((await api.visibility()).features).toEqual({ shown: [5], hidden: [3], byDefault: [4] });
  });

  it("show all brings back the sketches, the datums hidden and the hidden parts of the absolute system", async () => {
    const { sent, api } = fake();
    await api.showAll();
    expect(sent.filter(([name]) => name !== "setBodyAttributes" && name !== "updateComponents")).toEqual([
      ["setFeatureVisibility", { 3: null, 4: true }],
      ["setCsysDisplay", 0, { hidden: null }],
    ]);
  });

  it("refuse an unknown feature, or one with nothing to hide, with the list", async () => {
    const { api } = fake();
    await expect(api.hide({ feature: 9 })).rejects.toThrow("the current part has no feature 9; sketches, datums, points, curves and images: 3 datumPlane, 4 sketch, 5 line");
    await expect(api.hide({ feature: 1 })).rejects.toThrow("feature 1 is a block, which has nothing to hide on its own");
  });

  it("refuse an unknown body with the list, and point a datum to { feature }", async () => {
    const { api } = fake();
    await expect(api.hide("Shaft")).rejects.toThrow('the current part has no body "Shaft"; bodies by name (title): 1 (Plate), 2');
    await expect(api.hide(3)).rejects.toThrow("3 is the datumPlane feature, not a body: give it as { feature: 3 }");
    await expect(api.hide({ component: 9 })).rejects.toThrow('the current part has no component 9; components: 1 "c1", 2 "c2"');
  });

  it("show a nested component alone: its siblings and the other top components hidden, its parents shown", async () => {
    const { sent, api } = fake();
    await api.showOnly({ component: [1, 5] });
    expect(sent).toEqual([
      ["setBodyAttributes", "1", { visible: false }],
      ["showOccurrences", [{ path: [1, 6], visible: false }]],
    ]);
  });

  it("check layers against 1 to 256 and keep the work layer selectable", async () => {
    const { sent, api } = fake();
    await expect(api.setWorkLayer(300)).rejects.toThrow("a layer is a whole number from 1 to 256; 300 is not one");
    await expect(api.setLayerStatus([1, 4], "invisible")).rejects.toThrow("layer 1 is the work layer, always selectable: part.setWorkLayer(another) first");
    await expect(api.setLayerStatus(4, "hidden" as never)).rejects.toThrow('a layer status is "selectable", "visibleOnly", "invisible"');
    await api.moveToLayer(20, ["Plate"]);
    expect(sent).toEqual([["moveToLayer", 20, { bodies: ["1"] }]]);
    expect((await api.layers()).used).toEqual({ "1": { bodies: ["1"], features: [1, 2, 3, 4, 5] }, "20": { bodies: ["2"], features: [] } });
  });

  it("merge attributes into those held, and refuse taking away one not held", async () => {
    const { sent, api } = fake();
    await api.setAttributes({ Material: "S235" });
    await api.removeAttributes("Supplier", 1);
    await expect(api.removeAttributes("Colour")).rejects.toThrow('no attribute "Colour"; attributes: "Mass"');
    await expect(api.setAttributes({ Mass: Number.NaN })).rejects.toThrow("the attribute Mass is a text, a finite number or true / false");
    expect(sent).toEqual([
      ["setDocAttributes", { Mass: 2, Material: "S235" }],
      ["updateComponent", 1, { attributes: {} }],
    ]);
  });
});
