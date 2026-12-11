// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { LayerSettings } from "../engine/types";
import { featureShowHideType, layerDrawn, layerRows, layerSelectable, layerState, parseLayer } from "./visibility";

const SETTINGS: LayerSettings = { work: 1, statuses: { "21": "invisible", "61": "visibleOnly" }, defaults: { enabled: true, solid: 1, sketch: 21, curve: 41, datum: 61 } };

describe("layerState", () => {
  it("reads the work layer, the statuses and selectable for the rest", () => {
    expect(layerState(SETTINGS, 1)).toBe("work");
    expect(layerState(SETTINGS, 21)).toBe("invisible");
    expect(layerState(SETTINGS, 61)).toBe("visibleOnly");
    expect(layerState(SETTINGS, 41)).toBe("selectable");
  });

  it("puts everything on the work layer 1 for a part saved before layers", () => {
    expect(layerState(undefined, undefined)).toBe("work");
    expect(layerState(undefined, 5)).toBe("selectable");
  });

  it("draws all but invisible layers and designates only work and selectable ones", () => {
    expect(["work", "selectable", "visibleOnly", "invisible"].map((state) => layerDrawn(state as never))).toEqual([true, true, true, false]);
    expect(["work", "selectable", "visibleOnly", "invisible"].map((state) => layerSelectable(state as never))).toEqual([true, true, false, false]);
  });
});

describe("layerRows", () => {
  const features = [
    { id: 1, layer: 61 },
    { id: 2, layer: 21 },
    { id: 3, layer: 1 },
    { id: 4, layer: 1 },
  ];

  it("counts features, and bodies only when they left the layer of their feature", () => {
    const rows = layerRows(SETTINGS, features, [{ feature: 3, layer: 1 }, { feature: 4, layer: 7 }]);
    expect(rows).toEqual([
      { layer: 1, state: "work", count: 2 },
      { layer: 7, state: "selectable", count: 1 },
      { layer: 21, state: "invisible", count: 1 },
      { layer: 61, state: "visibleOnly", count: 1 },
    ]);
  });

  it("keeps an empty layer that has a status, and the work layer", () => {
    const rows = layerRows({ ...SETTINGS, work: 5 }, [{ id: 1, layer: 1 }], []);
    expect(rows.map((row) => [row.layer, row.count])).toEqual([[1, 1], [5, 0], [21, 0], [61, 0]]);
  });

  it("lists the 256 layers on demand", () => {
    const rows = layerRows(SETTINGS, features, [], true);
    expect(rows).toHaveLength(256);
    expect(rows[255]).toEqual({ layer: 256, state: "selectable", count: 0 });
  });
});

describe("parseLayer", () => {
  it("takes a whole number from 1 to 256 only", () => {
    expect(parseLayer(" 41 ")).toBe(41);
    expect(["0", "257", "2.5", "", "a"].map(parseLayer)).toEqual([null, null, null, null, null]);
  });
});

describe("featureShowHideType", () => {
  it("sorts the objects of features as Show and Hide does", () => {
    expect(["sketch", "point", "datumCsys", "datumPlane", "datumAxis", "line", "helix", "extrude"].map(featureShowHideType)).toEqual(["sketch", "point", "csys", "datumPlane", "datumAxis", "curve", "curve", null]);
  });
});
