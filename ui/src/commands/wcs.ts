// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { framePlacement } from "../app/wcsFrame";
import type { Frame, Vector, WcsPlacement } from "../engine/types";
import { choice, number, plane, point, step, vector, toggle, type Block, type CommandDef } from "./model";

// Format > WCS commands. The work coordinate system is not a feature: these dialogs place it
// through `wcs.set`, which resolves what is selected once and keeps numbers.

const none = () => undefined;

const ORIENT_TYPES: [string, string][] = [
  ["originXY", "Origin, X-Point, Y-Point"],
  ["xAxisYAxisOrigin", "X-Axis, Y-Axis, Origin"],
  ["plane", "Plane or Planar Face"],
  ["csys", "CSYS of Object"],
  ["absolute", "Absolute CSYS"],
];

const wcsOrient: CommandDef = {
  kind: "wcsOrient",
  title: "WCS Orient",
  icon: "wcs",
  type: [],
  ready: "Click OK or MB2 to orient the WCS",
  defaults: () => ({ type: "originXY" }),
  blocks(state) {
    const typed: Record<string, Block[]> = {
      originXY: [
        { title: "Origin", rows: [point("origin", { free: true, label: "Specify Origin", cue: "Specify the origin" })] },
        { title: "X-Axis Point", rows: [point("xPoint", { free: true, label: "Specify X-Axis Point", cue: "Specify a point on the XC axis" })] },
        { title: "Point on XC-YC Plane", rows: [point("yPoint", { free: true, label: "Specify Y Point", cue: "Specify a point on the side of the YC axis" })] },
      ],
      xAxisYAxisOrigin: [
        { title: "Origin", rows: [point("origin", { free: true, label: "Specify Origin", cue: "Specify the origin" })] },
        { title: "X-Axis", rows: [vector("xAxis", { label: "Specify X-Axis", cue: "Select an object to infer the XC axis" }), toggle("xAxis.reverse", "Reverse X-Axis")] },
        { title: "Y-Axis", rows: [vector("yAxis", { label: "Specify Y-Axis", cue: "Select an object to infer the YC axis" }), toggle("yAxis.reverse", "Reverse Y-Axis")] },
      ],
      plane: [{ title: "Plane", rows: [plane("plane", "Select Planar Object", "Select the planar face or the plane the WCS lies on"), toggle("reverse", "Reverse Normal")] }],
      csys: [{ title: "Reference CSYS", rows: [step("csys", "Select CSYS", "Select a datum coordinate system", ["csysFeature"])] }],
      absolute: [],
    };
    return [{ title: "Type", rows: [choice("type", "Type", ORIENT_TYPES)] }, ...(typed[state.values.type ?? "originXY"] ?? [])];
  },
  params(get) {
    const type = get.text("type");
    const need = (id: string, what: string) => get.point(id) ?? get.refuse(`Specify ${what}`);
    let wcs: WcsPlacement;
    if (type === "absolute") wcs = { absolute: true };
    else if (type === "csys") {
      const picked = get.one("csys");
      // The absolute datum coordinate system is picked as id 0.
      if (picked?.kind === "datumFeature" && picked.id === 0) return { wcs: { absolute: true } };
      wcs = { csys: { type: "feature", id: picked?.kind === "datumFeature" ? picked.id : get.refuse("Select a datum coordinate system") } };
    } else if (type === "plane") wcs = { plane: get.plane("plane", "reverse") };
    else if (type === "xAxisYAxisOrigin") wcs = { origin: need("origin", "the origin"), xAxis: get.axis("xAxis") ?? get.refuse("Specify the X axis"), yAxis: get.axis("yAxis") ?? get.refuse("Specify the Y axis") };
    else wcs = { points: [need("origin", "the origin"), need("xPoint", "the X-axis point"), need("yPoint", "the point on the XC-YC plane")] };
    return { wcs };
  },
  load: none,
};

const wcsOrigin: CommandDef = {
  kind: "wcsOrigin",
  title: "WCS Origin",
  icon: "wcs",
  type: [],
  ready: "Click OK or MB2 to move the origin of the WCS",
  defaults: () => ({}),
  blocks: () => [{ title: "Origin", rows: [point("origin", { free: true, label: "Specify Origin", cue: "Specify the new origin of the WCS" })] }],
  params: (get) => ({ wcs: { origin: get.point("origin") ?? get.refuse("Specify the origin") } }),
  load: none,
};

/** Six ways of turning the WCS: the axis turned about, and its sense. */
export const WCS_ROTATIONS: [string, string, 0 | 1 | 2, 1 | -1][] = [
  ["+zc", "+ZC Axis: XC --> YC", 2, 1],
  ["-zc", "-ZC Axis: YC --> XC", 2, -1],
  ["+yc", "+YC Axis: ZC --> XC", 1, 1],
  ["-yc", "-YC Axis: XC --> ZC", 1, -1],
  ["+xc", "+XC Axis: YC --> ZC", 0, 1],
  ["-xc", "-XC Axis: ZC --> YC", 0, -1],
];

const wcsRotate: CommandDef = {
  kind: "wcsRotate",
  title: "Rotate WCS about",
  icon: "wcs",
  type: [],
  ready: "Click OK or MB2 to rotate the WCS",
  defaults: () => ({ about: "+zc", angle: "90" }),
  blocks: () => [{ title: "Rotate", rows: [choice("about", "About", WCS_ROTATIONS.map(([key, label]) => [key, label])), number("angle", "Angle", "deg", "any")] }],
  params(get) {
    const [, , axis, sense] = WCS_ROTATIONS.find(([key]) => key === get.text("about")) ?? WCS_ROTATIONS[0]!;
    const angle = get.num("angle");
    const turned = sense === 1 ? angle : typeof angle === "number" ? -angle : `-(${angle})`;
    return { wcs: { rotation: [0, 1, 2].map((k) => (k === axis ? turned : 0)) as [number, number, number] } };
  },
  load: none,
};

/** What a click in the graphics window gives WCS Dynamics: a new origin, or the direction of one axis. */
export const PICKING_CUES: Record<string, string> = {
  origin: "Select the new origin: a vertex, the centre of a circle, a point on an edge or a face",
  "0": "Select a straight or circular edge or a face: XC takes its direction or its normal",
  "1": "Select a straight or circular edge or a face: YC takes its direction or its normal",
  "2": "Select a straight or circular edge or a face: ZC takes its direction or its normal",
};

const PICKING_NOTES: Record<string, string> = { origin: "Select Origin", "0": "Select Object for XC", "1": "Select Object for YC", "2": "Select Object for ZC" };

const wcsDynamics: CommandDef = {
  kind: "wcsDynamics",
  title: "WCS Dynamics",
  icon: "wcs",
  type: [],
  ready: "Drag an arrow or a ball, or type the distances and the angles, then click OK or MB2",
  transient: ["dx", "dy", "dz", "rx", "ry", "rz", "base", "picking", "ball"],
  defaults: () => ({ dx: "0", dy: "0", dz: "0", rx: "0", ry: "0", rz: "0", snap: "1", angleSnap: "45" }),
  blocks: (state) => [
    {
      title: "Manipulator",
      rows: [
        { row: "action", id: "origin", label: "Specify Origin" },
        ...[PICKING_NOTES[state.values.picking ?? ""]].flatMap((text) => (text ? [{ row: "note" as const, text }] : [])),
      ],
    },
    { title: "Translation", rows: [number("dx", "Distance XC", "mm", "any"), number("dy", "Distance YC", "mm", "any"), number("dz", "Distance ZC", "mm", "any"), number("snap", "Snap", "mm", "nonNegative")] },
    { title: "Rotation", rows: [number("rx", "Angle XC", "deg", "any"), number("ry", "Angle YC", "deg", "any"), number("rz", "Angle ZC", "deg", "any"), number("angleSnap", "Angle Snap", "deg", "nonNegative")] },
  ],
  action(state, id) {
    const picking = id === "origin" ? "origin" : "";
    return { ...state, values: { ...state.values, picking: state.values.picking === picking ? "" : picking } };
  },
  params(get) {
    const base = get.text("base");
    const moved = ["dx", "dy", "dz", "rx", "ry", "rz"].some((id) => get.value(id) !== 0);
    if (!moved && !base) return { missing: "Drag an arrow or a ball of the WCS, or type a distance or an angle" };
    const motion: { translation: Vector; rotation: Vector } = { translation: [get.num("dx"), get.num("dy"), get.num("dz")], rotation: [get.num("rx"), get.num("ry"), get.num("rz")] };
    return { wcs: base ? { ...framePlacement(JSON.parse(base) as Frame), ...motion } : motion };
  },
  load: none,
};

export const WCS_COMMANDS: CommandDef[] = [wcsOrient, wcsOrigin, wcsRotate, wcsDynamics];
