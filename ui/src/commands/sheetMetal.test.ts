// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe as suite, expect, it } from "vitest";

import type { Feature } from "../engine/types";
import { COMMANDS, commandFor } from "./features";
import { describe, loadState, newState, steps, type CommandState, type Context, type Picked } from "./model";

const EDGE_NAME = "edge(tab:2:end|tab:2:side:13)";
const body = { feature: 2, firstFace: 1, faceCount: 6, firstEdge: 1, edgeCount: 12, firstVertex: 1, vertexCount: 8 };
const tab = { id: 2, type: "sheetTab", params: { sketch: 1 }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as unknown as Feature;
const context: Context = {
  features: [{ id: 1, type: "sketch", params: { plane: { type: "datum", name: "XY" }, entities: [], constraints: [] }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] }],
  names: { faces: [], edges: [EDGE_NAME], vertices: [], bodies: [{ name: "2", ...body }] },
  bodies: [{ name: "2", ...body }],
  expressions: {},
  hasSolid: false,
};
const withTab: Context = { ...context, features: [...context.features, tab], hasSolid: true };
const SKETCH: Picked = { kind: "sketch", id: 1 };
const EDGE: Picked = { kind: "edge", id: 1 };

function made(kind: string, values: Record<string, string>, picks: Record<string, Picked[]>, where = context) {
  const base = newState(COMMANDS[kind]!, where);
  const state: CommandState = { ...base, values: { ...base.values, ...values }, picks };
  return describe(COMMANDS[kind]!, state, where);
}

function again(type: string, params: unknown, where = withTab) {
  const feature = { id: 20, type, params, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as unknown as Feature;
  const def = commandFor(feature)!;
  return describe(def, loadState(def, feature, where), where);
}

suite("Sheet metal Tab", () => {
  it("makes a base tab while the part has none, its thickness linked to the preferences until given a local value", () => {
    const linked = made("sheetTab", {}, { section: [SKETCH] });
    expect(linked).toMatchObject({ type: "sheetTab", params: { type: "base" } });
    expect("params" in linked && "thickness" in linked.params).toBe(false);
    expect(made("sheetTab", { "thickness.local": "true", thickness: "2", reverse: "true" }, { section: [SKETCH] })).toMatchObject({ params: { type: "base", thickness: 2, reverse: true } });
  });

  it("makes a secondary tab once the part has a base tab, without a thickness of its own", () => {
    const secondary = made("sheetTab", { "thickness.local": "true", thickness: "2" }, { section: [SKETCH] }, withTab);
    expect(secondary).toMatchObject({ type: "sheetTab", params: { type: "secondary" } });
    expect("params" in secondary && "thickness" in secondary.params).toBe(false);
  });

  it("opens a tab with a thickness of its own as it was made", () => {
    const params = { sketch: 1, type: "base", thickness: 3 };
    expect(again("sheetTab", params)).toMatchObject({ type: "sheetTab", params });
  });
});

suite("Sheet metal Flange", () => {
  it("asks for the edge first", () => {
    expect(made("sheetFlange", {}, {}, withTab)).toEqual({ missing: "Select a straight edge of the sheet metal body, on the side the flange bends toward" });
  });

  it("makes a full flange of 90 degrees, material inside, its bend values linked to the preferences", () => {
    expect(made("sheetFlange", {}, { edge: [EDGE] }, withTab)).toEqual({
      type: "sheetFlange",
      params: { edge: { type: "edge", name: EDGE_NAME }, length: 25, angle: 90, lengthReference: "inside", inset: "materialInside" },
    });
  });

  it("writes the width option, the offset, local bend values and a round extended relief, and reads them back", () => {
    const values = {
      widthOption: "fromBothEnds",
      distance: "5",
      distance2: "15",
      length: "30",
      angle: "45",
      lengthReference: "outside",
      inset: "bendOutside",
      flangeOffset: "2",
      reverseOffset: "true",
      "radius.local": "true",
      radius: "2",
      "neutralFactor.local": "true",
      neutralFactor: "0.4",
      relief: "round",
      "reliefDepth.local": "true",
      reliefDepth: "4",
      extendRelief: "true",
    };
    const result = made("sheetFlange", values, { edge: [EDGE] }, withTab);
    const params = {
      edge: { type: "edge", name: EDGE_NAME },
      widthOption: "fromBothEnds",
      distance: 5,
      distance2: 15,
      length: 30,
      angle: 45,
      lengthReference: "outside",
      inset: "bendOutside",
      flangeOffset: 2,
      reverseOffset: true,
      radius: 2,
      neutralFactor: 0.4,
      relief: "round",
      reliefDepth: 4,
      extendRelief: true,
    };
    expect(result).toEqual({ type: "sheetFlange", params });
    expect(again("sheetFlange", params)).toEqual({ type: "sheetFlange", params });
  });

  it("refuses an angle of 180 degrees or more", () => {
    expect(made("sheetFlange", { angle: "180" }, { edge: [EDGE] }, withTab)).toEqual({ error: "Angle: lies between 0 and 180 degrees" });
  });
});

suite("Sheet metal Contour Flange", () => {
  it("makes a base contour flange of a finite width while the part has none, its thickness and radius linked", () => {
    expect(made("sheetContourFlange", {}, { section: [SKETCH] })).toEqual({ type: "sheetContourFlange", params: { sketch: 1, type: "base", width: 50 } });
    const params = { sketch: 1, type: "base", thickness: 2, reverse: true, widthOption: "symmetric", width: 30, radius: 3 };
    const values = { "thickness.local": "true", thickness: "2", reverse: "true", widthOption: "symmetric", width: "30", reverseWidth: "true", "radius.local": "true", radius: "3" };
    expect(made("sheetContourFlange", values, { section: [SKETCH] })).toEqual({ type: "sheetContourFlange", params });
    expect(again("sheetContourFlange", params)).toEqual({ type: "sheetContourFlange", params });
    expect(made("sheetContourFlange", { reverseWidth: "true" }, { section: [SKETCH] })).toMatchObject({ params: { reverseWidth: true } });
  });

  it("makes a secondary one once the part has sheet metal, along the edge selected or found from the profile, with its relief", () => {
    expect(made("sheetContourFlange", { "thickness.local": "true", thickness: "2" }, { section: [SKETCH] }, withTab)).toEqual({ type: "sheetContourFlange", params: { sketch: 1, type: "secondary" } });
    const params = { sketch: 1, type: "secondary", edge: { type: "edge", name: EDGE_NAME }, relief: "round", extendRelief: true };
    expect(made("sheetContourFlange", { relief: "round", extendRelief: "true" }, { section: [SKETCH], edge: [EDGE] }, withTab)).toEqual({ type: "sheetContourFlange", params });
    expect(again("sheetContourFlange", params)).toEqual({ type: "sheetContourFlange", params });
  });
});

suite("Sheet metal Bend and Jog", () => {
  const FACE_NAME = "face(tab:2:end)";
  const withFace: Context = { ...withTab, names: { faces: [FACE_NAME], edges: [EDGE_NAME], vertices: [], bodies: [{ name: "2", ...body }] } };
  const FACE: Picked = { kind: "face", id: 1 };

  it("bends along the line selected, at 90 degrees, its line the outer mold line, its face found from the line", () => {
    expect(made("sheetBend", {}, { section: [SKETCH] }, withTab)).toEqual({ type: "sheetBend", params: { sketch: 1, angle: 90 } });
    expect(made("sheetBend", { angle: "180" }, { section: [SKETCH] }, withTab)).toEqual({ error: "Angle: lies between 0 and 180 degrees" });
  });

  it("sends the face, the directions, the inset, Extend Section and the bend values given, and reads them back", () => {
    const values = { angle: "45", reverse: "true", reverseSide: "true", inset: "bendCenterLine", extend: "true", "radius.local": "true", radius: "2", relief: "round" };
    const params = { sketch: 1, face: { type: "face", name: FACE_NAME }, angle: 45, reverse: true, reverseSide: true, extend: true, radius: 2, relief: "round", inset: "bendCenterLine" };
    expect(made("sheetBend", values, { section: [SKETCH], face: [FACE] }, withFace)).toEqual({ type: "sheetBend", params });
    expect(again("sheetBend", params, withFace)).toEqual({ type: "sheetBend", params });
  });

  it("jogs by its height, measured outside, its web material inside, and keeps the reference and inset chosen", () => {
    expect(made("sheetJog", {}, { section: [SKETCH] }, withTab)).toEqual({ type: "sheetJog", params: { sketch: 1, angle: 90, height: 10 } });
    const params = { sketch: 1, angle: 60, height: 8, heightReference: "inside", inset: "bendOutside", relief: "none" };
    const values = { angle: "60", height: "8", heightReference: "inside", inset: "bendOutside", relief: "none" };
    expect(made("sheetJog", values, { section: [SKETCH] }, withTab)).toEqual({ type: "sheetJog", params });
    expect(again("sheetJog", params)).toEqual({ type: "sheetJog", params });
  });
});

suite("Sheet metal Flat Solid and Flat Pattern", () => {
  it("lays out from the top of the base tab by default, kept last in the history unless fixed at its timestamp", () => {
    expect(made("sheetFlatSolid", {}, {}, withTab)).toEqual({ type: "sheetFlatSolid", params: {} });
    expect(made("sheetFlatPattern", { fixed: "true" }, {}, withTab)).toEqual({ type: "sheetFlatPattern", params: { fixed: true } });
    expect(again("sheetFlatPattern", { fixed: true })).toEqual({ type: "sheetFlatPattern", params: { fixed: true } });
  });

  it("orients by an edge once one is selected, and reads it back", () => {
    expect(made("sheetFlatSolid", { orientation: "edge" }, {}, withTab)).toEqual({ missing: "Select a straight edge of that face, laid along X" });
    const params = { orientation: "edge", edge: { type: "edge", name: EDGE_NAME } };
    expect(made("sheetFlatPattern", { orientation: "edge" }, { edge: [EDGE] }, withTab)).toEqual({ type: "sheetFlatPattern", params });
    expect(again("sheetFlatPattern", params)).toEqual({ type: "sheetFlatPattern", params });
  });
});

suite("Sheet metal Unbend and Rebend", () => {
  const BEND_FACE = "bend:3:bend";
  const withBend: Context = { ...withTab, names: { faces: [BEND_FACE, "tab:2:end"], edges: [EDGE_NAME], vertices: [], bodies: [{ name: "2", ...body }] } };
  const unbend = { id: 4, type: "sheetUnbend", params: { bends: [{ type: "face", name: BEND_FACE }] }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as unknown as Feature;

  it("unbends the bends selected by a curved face, the stationary face kept when given, and reads them back", () => {
    expect(made("sheetUnbend", {}, {}, withBend)).toEqual({ missing: "Select a curved face of each bend to unbend" });
    const params = { bends: [{ type: "face", name: BEND_FACE }] };
    expect(made("sheetUnbend", {}, { bends: [{ kind: "face", id: 1 }] }, withBend)).toEqual({ type: "sheetUnbend", params });
    const kept = { ...params, face: { type: "face", name: "tab:2:end" } };
    expect(made("sheetUnbend", {}, { bends: [{ kind: "face", id: 1 }], face: [{ kind: "face", id: 2 }] }, withBend)).toEqual({ type: "sheetUnbend", params: kept });
    expect(again("sheetUnbend", kept, withBend)).toEqual({ type: "sheetUnbend", params: kept });
  });

  it("rebends the last Unbend by default, or the one chosen among the part's", () => {
    const opened: Context = { ...withBend, features: [...withBend.features, unbend] };
    expect(made("sheetRebend", {}, {}, opened)).toEqual({ type: "sheetRebend", params: {} });
    expect(made("sheetRebend", { unbend: "4" }, {}, opened)).toEqual({ type: "sheetRebend", params: { unbend: 4 } });
    expect(again("sheetRebend", { unbend: 4 }, opened)).toEqual({ type: "sheetRebend", params: { unbend: 4 } });
  });
});

suite("Sheet metal Hem Flange", () => {
  it("asks for the edge, then makes an open hem, material inside, its bend values linked to the preferences", () => {
    expect(made("sheetHem", {}, {}, withTab)).toEqual({ missing: "Select a straight edge of the sheet metal body, on the side the hem folds toward" });
    expect(made("sheetHem", {}, { edge: [EDGE] }, withTab)).toEqual({ type: "sheetHem", params: { edge: { type: "edge", name: EDGE_NAME }, length: 10, inset: "materialInside" } });
  });

  it("sends a local bend radius and reopens as it was made", () => {
    const result = made("sheetHem", { "radius.local": "true", radius: "2", length: "6", inset: "bendOutside" }, { edge: [EDGE] }, withTab);
    const params = { edge: { type: "edge", name: EDGE_NAME }, length: 6, inset: "bendOutside", radius: 2 };
    expect(result).toEqual({ type: "sheetHem", params });
    expect(again("sheetHem", params)).toEqual({ type: "sheetHem", params });
  });
});

suite("Sheet metal Closed Corner", () => {
  const withBends: Context = { ...withTab, names: { faces: ["flange:3:bend", "flange:4:bend"], edges: [EDGE_NAME], vertices: [], bodies: [{ name: "2", ...body }] } };
  const two: Picked[] = [
    { kind: "face", id: 1 },
    { kind: "face", id: 2 },
  ];
  const bends = [
    { type: "face", name: "flange:3:bend" },
    { type: "face", name: "flange:4:bend" },
  ];

  it("closes two bends with a circular relief by default, and asks for both bends", () => {
    expect(made("sheetClosedCorner", {}, { bends: [two[0]!] }, withBends)).toEqual({ missing: "Select a curved face of each of two adjacent bends" });
    const params = { bends, type: "closeAndRelief", treatment: "circular", overlap: "none", gap: 0.1, diameter: 4 };
    expect(made("sheetClosedCorner", {}, { bends: two }, withBends)).toEqual({ type: "sheetClosedCorner", params });
    expect(again("sheetClosedCorner", params, withBends)).toEqual({ type: "sheetClosedCorner", params });
  });

  it("overlaps one side by its ratio, and sends only the values of the relief chosen", () => {
    const overlapped = made("sheetClosedCorner", { overlap: "side2", overlapRatio: "0.5", treatment: "v", angle1: "40" }, { bends: two }, withBends);
    const params = { bends, type: "closeAndRelief", treatment: "v", overlap: "side2", overlapRatio: 0.5, gap: 0.1, length: 2, angle1: 40, angle2: 45, offset: 0 };
    expect(overlapped).toEqual({ type: "sheetClosedCorner", params });
    expect(again("sheetClosedCorner", params, withBends)).toEqual({ type: "sheetClosedCorner", params });
    const slot = { bends, type: "closeAndRelief", treatment: "u", overlap: "none", gap: 0.1, diameter: 4, length: 2 };
    expect(made("sheetClosedCorner", { treatment: "u" }, { bends: two }, withBends)).toEqual({ type: "sheetClosedCorner", params: slot });
  });

  it("cuts a relief alone without closing, never an open one", () => {
    const params = { bends, type: "relief", treatment: "circular", diameter: 4 };
    expect(made("sheetClosedCorner", { type: "relief", treatment: "open" }, { bends: two }, withBends)).toEqual({ type: "sheetClosedCorner", params });
    const blocks = COMMANDS.sheetClosedCorner!.blocks({ ...newState(COMMANDS.sheetClosedCorner!, withBends), values: { ...newState(COMMANDS.sheetClosedCorner!, withBends).values, type: "relief" } }, withBends);
    const titles = blocks.map((block) => block.title);
    expect(titles).toContain("Relief Properties");
    const treatment = blocks.flatMap((block) => block.rows).find((row) => row.row === "choice" && row.id === "treatment");
    expect(treatment && "options" in treatment ? treatment.options.map(([value]) => value) : []).toEqual(["circular", "u", "v"]);
  });
});

suite("Sheet metal Break Corner", () => {
  it("blends the corners picked, or chamfers them, and reopens as it was made", () => {
    expect(made("sheetBreakCorner", {}, {}, withTab)).toEqual({ missing: "Select corner edges across the thickness of the sheet metal body" });
    const edges = [{ type: "edge", name: EDGE_NAME }];
    expect(made("sheetBreakCorner", {}, { edges: [EDGE] }, withTab)).toEqual({ type: "sheetBreakCorner", params: { edges, radius: 5 } });
    const params = { edges, method: "chamfer", distance: 2 };
    expect(made("sheetBreakCorner", { method: "chamfer", distance: "2" }, { edges: [EDGE] }, withTab)).toEqual({ type: "sheetBreakCorner", params });
    expect(again("sheetBreakCorner", params)).toEqual({ type: "sheetBreakCorner", params });
  });

  it("takes each corner clicked as one edge, whatever curve rule another command left", () => {
    const def = COMMANDS.sheetBreakCorner!;
    expect(steps(def, newState(def, withTab), withTab).find((row) => row.id === "edges")?.rule).toBe("single");
  });
});
