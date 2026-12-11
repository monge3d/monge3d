// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CurveRef, ExtendedFeatureParams, Feature, Frame, Vec3 } from "../engine/types";
import type { StoredSketch } from "../sketch/model";
import { BASE, check, choice, number, plane, step, toggle, withPreview, type Block, type CommandDef, type CommandState, type Context, type Picked } from "./model";

// Rib, after the reference modeler. The cap and the draft apply to walls perpendicular
// to the section plane only; the engine refuses them on parallel walls.

type P = ExtendedFeatureParams["rib"];

const WALLS: [string, string][] = [
  ["perpendicular", "Perpendicular to Section Plane"],
  ["parallel", "Parallel to Section Plane"],
];

const DIMENSIONS: [string, string][] = [
  ["symmetric", "Symmetric"],
  ["asymmetric", "Asymmetric"],
];

const CAP_GEOMETRY: [string, string][] = [
  ["section", "From Section"],
  ["selected", "From Selected"],
];

const DRAFTS: [string, string][] = [
  ["none", "None"],
  ["useCap", "Use Cap"],
];

/**
 * The engine finds the target itself when the section is a sketch drawn on a face, or when the part
 * has one solid body: sheets do not count.
 */
function targetFound(context: Context, section: readonly Picked[] | undefined): boolean {
  if (context.bodies.filter((body) => body.kind !== "sheet").length <= 1) return true;
  const first = section?.[0];
  const id = first?.kind === "sketch" ? first.id : first && "sketch" in first ? (first as { sketch: number }).sketch : undefined;
  const sketch = context.features.find((feature) => feature.id === id && feature.type === "sketch");
  return (sketch?.params as { plane?: { type?: string } } | undefined)?.plane?.type === "face";
}

export const rib: CommandDef = {
  kind: "rib",
  title: "Rib",
  icon: "rib",
  type: "rib",
  ready: "Specify the thickness, then click OK or MB2",
  defaults: () => ({ ...BASE, walls: "perpendicular", dimension: "symmetric", thickness: "3", combine: "true", capFrom: "section", capOffset: "0", draft: "none", draftAngle: "2" }),
  blocks(state, context) {
    const asymmetric = state.values.dimension === "asymmetric";
    const perpendicular = state.values.walls !== "parallel";
    const capBlocks: Block[] = perpendicular
      ? [
          {
            title: "Cap",
            rows: [
              choice("capFrom", "Geometry", CAP_GEOMETRY),
              ...(state.values.capFrom === "selected" ? [plane("capPlane", "Select Plane", "Select the plane the rib starts from, parallel to the section plane")] : []),
              number("capOffset", "Offset", "mm", "any"),
            ],
          },
          { title: "Draft", rows: [choice("draft", "Draft", DRAFTS), ...(state.values.draft === "useCap" ? [number("draftAngle", "Angle", "deg")] : [])] },
        ]
      : [];
    return withPreview([
      { title: "Target", rows: [step("target", "Select Body", "Select the target body", ["body"], { optional: targetFound(context, state.picks.section) })] },
      {
        title: "Section",
        rows: [step("section", "Select Curve", "Select the section: open or closed curves of one plane, which may stop short of the walls", ["sketch", "curve", "wireEdge", "wireCurve"], { multiple: true, intent: "curve", rule: "infer" }), toggle("reverse")],
      },
      {
        title: "Walls",
        rows: [
          choice("walls", "Walls", WALLS),
          choice("dimension", "Dimension", DIMENSIONS),
          number("thickness", "Thickness", "mm"),
          ...(asymmetric ? [toggle("flipSide", "Reverse Rib Side")] : []),
          check("combine", "Combine Rib with Target"),
        ],
      },
      ...capBlocks,
    ]);
  },
  params(get) {
    const target = get.body("target");
    if (!target && !targetFound(get.context, get.picks("section"))) get.refuse("The part has several solid bodies: select the target body");
    const section = get.curves("section");
    if (section.length === 0) return { missing: "Select the section" };
    const walls = get.text("walls") === "parallel" ? "parallel" : "perpendicular";
    const asymmetric = get.text("dimension") === "asymmetric";
    const perpendicular = walls === "perpendicular";
    const capOffset = perpendicular ? get.num("capOffset") : 0;
    const params: P = {
      ...(target ? { target } : {}),
      section: section.length === 1 ? section[0]! : section,
      ...(walls === "parallel" ? { walls } : {}),
      ...(asymmetric ? { dimension: "asymmetric" as const } : {}),
      thickness: get.num("thickness"),
      ...(asymmetric && get.on("flipSide") ? { flipSide: true } : {}),
      ...(get.on("reverse") ? { reverse: true } : {}),
      ...(get.on("combine") ? {} : { combine: false }),
      ...(perpendicular && get.text("capFrom") === "selected" ? { capPlane: get.plane("capPlane") } : {}),
      ...(capOffset !== 0 ? { capOffset } : {}),
      ...(perpendicular && get.text("draft") === "useCap" ? { draftAngle: get.num("draftAngle") } : {}),
    };
    return { type: "rib", params };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as P;
    load.body("target", p.target);
    load.curves("section", p.section as CurveRef | CurveRef[]);
    load.set("walls", p.walls ?? "perpendicular");
    load.set("dimension", p.dimension ?? "symmetric");
    load.num("thickness", p.thickness);
    load.set("flipSide", p.flipSide ?? false);
    load.set("reverse", p.reverse ?? false);
    load.set("combine", p.combine ?? true);
    load.set("capFrom", p.capPlane ? "selected" : "section");
    load.plane("capPlane", p.capPlane);
    load.num("capOffset", p.capOffset ?? 0);
    load.set("draft", p.draftAngle === undefined ? "none" : "useCap");
    load.num("draftAngle", p.draftAngle ?? 2);
  },
};

const along = (frame: Frame, u: number, v: number): Vec3 => [
  frame.origin[0] + frame.x[0] * u + frame.y[0] * v,
  frame.origin[1] + frame.x[1] * u + frame.y[1] * v,
  frame.origin[2] + frame.x[2] * u + frame.y[2] * v,
];

type Uv = readonly [number, number];

/** Points along a line or an arc of a sketch, from its first point to its last. */
function samples(curve: StoredSketch["entities"][number], points: Map<number, Uv>): Uv[] {
  const a = points.get(curve.p1 ?? -1) ?? [0, 0];
  const b = points.get(curve.p2 ?? -1) ?? [0, 0];
  if (curve.type === "line") return [a, b];
  const c = points.get(curve.center ?? -1) ?? [0, 0];
  const r = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const a0 = Math.atan2(a[1] - c[1], a[0] - c[0]);
  let a1 = Math.atan2(b[1] - c[1], b[0] - c[0]);
  while (a1 <= a0) a1 += 2 * Math.PI;
  return Array.from({ length: 17 }, (_, k) => [c[0] + r * Math.cos(a0 + ((a1 - a0) * k) / 16), c[1] + r * Math.sin(a0 + ((a1 - a0) * k) / 16)] as const);
}

/**
 * The outline of the closed chain of lines and arcs through `start`, as a polygon; null when the chain
 * is open or branches. A circle is a loop of its own.
 */
function loopThrough(start: StoredSketch["entities"][number], curves: StoredSketch["entities"], points: Map<number, Uv>): Uv[] | null {
  if (start.type === "circle") {
    const c = points.get(start.center ?? -1) ?? [0, 0];
    const r = start.radius ?? 1;
    return Array.from({ length: 32 }, (_, k) => [c[0] + r * Math.cos((k * Math.PI) / 16), c[1] + r * Math.sin((k * Math.PI) / 16)] as const);
  }
  const outline: Uv[] = [...samples(start, points)];
  let at = start.p2;
  let previous = start;
  for (let guard = 0; guard < curves.length; ++guard) {
    if (at === start.p1) return outline;
    const next = curves.filter((curve) => curve !== previous && curve.type !== "circle" && (curve.p1 === at || curve.p2 === at));
    if (next.length !== 1 || curves.filter((curve) => curve.p1 === at || curve.p2 === at).length !== 2) return null;
    const curve = next[0]!;
    const along = samples(curve, points);
    outline.push(...(curve.p1 === at ? along : along.reverse()));
    at = curve.p1 === at ? curve.p2 : curve.p1;
    previous = curve;
  }
  return null;
}

function inside(point: Uv, polygon: readonly Uv[]): boolean {
  let within = false;
  for (let k = 0, j = polygon.length - 1; k < polygon.length; j = k++) {
    const [ax, ay] = polygon[k]!;
    const [bx, by] = polygon[j]!;
    if (ay > point[1] !== by > point[1] && point[0] < ((bx - ax) * (point[1] - ay)) / (by - ay) + ax) within = !within;
  }
  return within;
}

/**
 * Where the Thickness handle of a rib stands: at the middle of the first line or arc of the
 * section sketch, across the curve in its plane for walls perpendicular to it, along the normal of
 * the plane for parallel walls. The arrow spans the material: from the curve to the side the engine
 * puts an asymmetric rib (the right of an open chain, outside a loop, the other side with Reverse
 * Rib Side), or centred on the curve when symmetric. Null when the sketch has no curve.
 */
export function ribHandle(state: CommandState, sketch: StoredSketch, frame: Frame, thickness: number): { origin: Vec3; direction: Vec3; length: number } | null {
  const points = new Map(sketch.entities.filter((entity) => entity.type === "point").map((entity) => [entity.id, [entity.x ?? 0, entity.y ?? 0] as const]));
  const picked = state.picks.section?.[0];
  const entityId = picked && "entity" in picked ? (picked as { entity?: number }).entity : undefined;
  const curves = sketch.entities.filter((entity) => !entity.construction && (entity.type === "line" || entity.type === "arc" || entity.type === "circle"));
  const curve = curves.find((entity) => entity.id === entityId) ?? curves[0];
  if (!curve) return null;
  let middle: Uv;
  let tangent: Uv;
  if (curve.type === "line") {
    const a = points.get(curve.p1 ?? -1) ?? [0, 0];
    const b = points.get(curve.p2 ?? -1) ?? [0, 0];
    middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    tangent = [b[0] - a[0], b[1] - a[1]];
  } else {
    const c = points.get(curve.center ?? -1) ?? [0, 0];
    const start = curve.type === "arc" ? (points.get(curve.p1 ?? -1) ?? [c[0] + 1, c[1]]) : [c[0] + (curve.radius ?? 1), c[1]];
    const end = curve.type === "arc" ? (points.get(curve.p2 ?? -1) ?? start) : start;
    const r = Math.hypot(start[0] - c[0], start[1] - c[1]) || 1;
    let a0 = Math.atan2(start[1] - c[1], start[0] - c[0]);
    let a1 = Math.atan2(end[1] - c[1], end[0] - c[0]);
    if (curve.type === "circle") a1 = a0 + 2 * Math.PI;
    while (a1 <= a0) a1 += 2 * Math.PI;
    a0 = (a0 + a1) / 2;
    middle = [c[0] + r * Math.cos(a0), c[1] + r * Math.sin(a0)];
    tangent = [-Math.sin(a0), Math.cos(a0)];
  }
  const symmetric = state.values.dimension !== "asymmetric";
  const flipped = !symmetric && state.values.flipSide === "true";
  const toward = (direction: Vec3): { origin: Vec3; direction: Vec3; length: number } => {
    const shift = symmetric ? -thickness / 2 : 0;
    const centre = along(frame, middle[0], middle[1]);
    const sense = flipped ? -1 : 1;
    const turned: Vec3 = [direction[0] * sense, direction[1] * sense, direction[2] * sense];
    return { origin: [centre[0] + turned[0] * shift, centre[1] + turned[1] * shift, centre[2] + turned[2] * shift], direction: turned, length: thickness };
  };
  if (state.values.walls === "parallel") return toward(frame.normal);
  const size = Math.hypot(tangent[0], tangent[1]) || 1;
  let right: Uv = [tangent[1] / size, -tangent[0] / size];
  const loop = loopThrough(curve, curves, points);
  if (loop) {
    const step = 1e-4 * Math.max(...loop.map(([u, v]) => Math.hypot(u - middle[0], v - middle[1])), 1);
    if (inside([middle[0] + right[0] * step, middle[1] + right[1] * step], loop)) right = [-right[0], -right[1]];
  }
  return toward([frame.x[0] * right[0] + frame.y[0] * right[1], frame.x[1] * right[0] + frame.y[1] * right[1], frame.x[2] * right[0] + frame.y[2] * right[1]]);
}
