// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Geometric checks read from the engine, and the requirements a model writes as plain JSON before it
// builds, compiled to them. The evaluation bench scores its cases with the same checks.
import type { EngineClient } from "../engine/client";
import type { AssemblyComponent, Body, DocumentState, Mesh, PartDocumentState, Vec3 } from "../engine/types";
import type { JournalApi } from "../macro/api";
import { meshBoxes } from "./describe";

export type CheckEngine = Pick<EngineClient, "selectQuery" | "entityNames" | "measureAxis" | "documentState" | "interference">;

/** What a check reads: the document, its state, a journal session on it and its mesh at a chord error of 0.01 mm. */
export interface CheckContext {
  client: CheckEngine;
  doc: number;
  state: DocumentState;
  api: Pick<JournalApi, "findFaces" | "measureArea" | "flex">;
  mesh(): Promise<Mesh>;
  reread(): Promise<DocumentState>;
  forget(): void;
}

/** True, or the text of why it fails, with the numbers found. */
export type CheckAnswer = true | string;

export interface GeometricCheck {
  name: string;
  /** It changes the part and sets it back: it runs after the others. */
  mutates?: boolean;
  test(context: CheckContext): CheckAnswer | Promise<CheckAnswer>;
}

type Axis = { point: Vec3; direction: Vec3 };
type XY = readonly [number, number];

export const solids = (state: Pick<DocumentState, "bodies">): Body[] => state.bodies.filter((each) => (each.kind ?? "solid") === "solid");
const sum = (state: Pick<DocumentState, "bodies">, key: "volume" | "area" | "faces" | "edges") => solids(state).reduce((total, each) => total + each.stats[key], 0);
const near = (value: number, expected: number, tolerance: number) => Math.abs(value - expected) <= tolerance * Math.abs(expected);
const fixed = (value: number) => Number(value).toFixed(2);
const span = ([low, high]: readonly [number, number]) => `[${low}, ${high}]`;
const dot = (a: readonly number[], b: readonly number[]) => (a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0);
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};
const XYZ = [0, 1, 2] as const;
const alongZ = (axis: Axis) => Math.abs(unit(axis.direction)[2]) > 0.999;
const placesText = (places: readonly XY[]) => places.map(([x, y]) => `(${fixed(x)}, ${fixed(y)})`).join(" ") || "none";
const missingFrom = (places: readonly XY[], wanted: readonly XY[], tolerance = 0.05) => wanted.filter(([x, y]) => !places.some((each) => Math.hypot(each[0] - x, each[1] - y) <= tolerance));

/** The box of the solids' mesh, as [low, high] corners. */
async function boxOf(context: CheckContext): Promise<[Vec3, Vec3] | null> {
  const boxes = [...meshBoxes(await context.mesh()).values()];
  if (boxes.length === 0) return null;
  const low = XYZ.map((axis) => Math.min(...boxes.map((each) => each[0][axis]))) as Vec3;
  const high = XYZ.map((axis) => Math.max(...boxes.map((each) => each[1][axis]))) as Vec3;
  return [low, high];
}

/** The sizes of the box of the solids along X, Y and Z. */
export async function sizesOf(context: CheckContext): Promise<Vec3 | null> {
  const box = await boxOf(context);
  return box && [box[1][0] - box[0][0], box[1][1] - box[0][1], box[1][2] - box[0][2]];
}

export async function middleOf(context: CheckContext): Promise<Vec3 | null> {
  const box = await boxOf(context);
  return box && [(box[0][0] + box[1][0]) / 2, (box[0][1] + box[1][1]) / 2, (box[0][2] + box[1][2]) / 2];
}

/**
 * Whether a cylindrical face of the mesh is a hole about `axis`: its normals, outward of the material, point to the
 * axis, and, when `whole`, its vertices go round it with no gap above a quarter turn, which leaves out fillets and
 * the ends of a slot.
 */
export function isHole(mesh: Mesh, face: number, { point, direction }: Axis, whole = true): boolean {
  const d = unit(direction);
  const e1 = unit(cross(d, Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const e2 = cross(d, e1);
  const vertices = new Set<number>();
  for (let at = 0; at + 2 < mesh.faceRanges.length; at += 3) {
    if (mesh.faceRanges[at] !== face) continue;
    const first = mesh.faceRanges[at + 1] ?? 0;
    for (let index = first; index < first + (mesh.faceRanges[at + 2] ?? 0); index++) vertices.add(mesh.indices[index] ?? 0);
  }
  let inward = 0;
  const angles: number[] = [];
  for (const vertex of vertices) {
    const p = XYZ.map((axis) => (mesh.positions[vertex * 3 + axis] ?? 0) - point[axis]);
    const along = dot(p, d);
    const radial = XYZ.map((axis) => (p[axis] ?? 0) - along * d[axis]);
    const length = Math.hypot(...radial);
    if (length < 1e-9) continue;
    inward -= dot(XYZ.map((axis) => mesh.normals[vertex * 3 + axis] ?? 0), radial) / length;
    angles.push(Math.atan2(dot(radial, e2), dot(radial, e1)));
  }
  if (angles.length < 3 || inward / angles.length < 0.5) return false;
  if (!whole) return true;
  angles.sort((a, b) => a - b);
  let gap = (angles[0] ?? 0) + 2 * Math.PI - (angles[angles.length - 1] ?? 0);
  for (let at = 1; at < angles.length; at++) gap = Math.max(gap, (angles[at] ?? 0) - (angles[at - 1] ?? 0));
  return gap < Math.PI / 2;
}

/** The axes of the holes whose diameter is in [low, high], one per cylindrical face, or of the concave cylinders when not `whole`. */
export async function holeAxes(context: CheckContext, [low, high]: readonly [number, number], whole = true): Promise<Axis[]> {
  const { client, doc } = context;
  const { ids } = await client.selectQuery({ doc, kind: "face", surface: ["cylinder"], radius: { min: low / 2, max: high / 2 } });
  if (ids.length === 0) return [];
  const [names, mesh] = await Promise.all([client.entityNames(doc), context.mesh()]);
  const axes: Axis[] = [];
  for (const id of ids) {
    const axis = await client.measureAxis(doc, { type: "face", name: names.faces[id - 1] ?? "" });
    if ("point" in axis && isHole(mesh, id, axis, whole)) axes.push(axis);
  }
  return axes;
}

/** One axis per line: the faces of one hole split at a seam, or the steps of a counterbore, count once. */
function distinctAxes(axes: readonly Axis[]): Axis[] {
  const kept: Axis[] = [];
  for (const axis of axes) {
    const d = unit(axis.direction);
    const same = kept.some((each) => {
      const e = unit(each.direction);
      if (Math.abs(dot(d, e)) < 0.999) return false;
      const between = XYZ.map((at) => axis.point[at] - each.point[at]);
      const along = dot(between, e);
      return Math.hypot(...XYZ.map((at) => (between[at] ?? 0) - along * e[at])) < 0.01;
    });
    if (!same) kept.push(axis);
  }
  return kept;
}

/** The axes along Z through the faces named, as [x, y] from `origin`, each place once. */
async function placesOf(context: CheckContext, faceNames: readonly string[], origin: Vec3 | null): Promise<XY[]> {
  const places: XY[] = [];
  for (const name of faceNames) {
    const axis = await context.client.measureAxis(context.doc, { type: "face", name });
    if (!("point" in axis) || !alongZ(axis) || !origin) continue;
    const place: XY = [axis.point[0] - origin[0], axis.point[1] - origin[1]];
    if (!places.some((each) => Math.hypot(each[0] - place[0], each[1] - place[1]) < 0.01)) places.push(place);
  }
  return places;
}

const threadsOf = (state: DocumentState) => solids(state).flatMap((each) => each.threads ?? []).filter((each) => each.internal);
const calloutOf = (designation: string) => new RegExp(`^${designation.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9.,])`, "i");

/** As many holes, whole cylinders the material surrounds, of a diameter in [low, high]. */
export const holes = (count: number, diameters: readonly [number, number]): GeometricCheck => ({
  name: `${count} hole${count === 1 ? "" : "s"} of diameter in ${span(diameters)}`,
  test: async (context) => {
    const found = (await holeAxes(context, diameters)).length;
    return found === count || `${found} found`;
  },
});

/**
 * A hole of a diameter in [low, high] along Z through each [x, y], within 0.05 mm; with `{ whole: false }` a concave
 * cylinder, such as the end of a slot.
 */
export const holesAt = (places: readonly XY[], diameters: readonly [number, number], { whole = true } = {}): GeometricCheck => ({
  name: `${whole ? "holes" : "concave cylinders"} along Z at ${places.map(([x, y]) => `(${x}, ${y})`).join(" ")}`,
  test: async (context) => {
    const axes = (await holeAxes(context, diameters, whole)).filter(alongZ);
    const missing = missingFrom(axes.map(({ point }) => [point[0], point[1]] as const), places);
    return missing.length === 0 || `holes at ${placesText(axes.map(({ point }) => [point[0], point[1]]))}`;
  },
});

/** Tapped holes of a designation, "M6", whose thread the engine carries, at these [x, y] from the middle of the part and nowhere else. */
export const threadedHolesAt = (designation: string, offsets: readonly XY[]): GeometricCheck => ({
  name: `${designation} tapped holes at ${offsets.map(([x, y]) => `(${x}, ${y})`).join(" ")} from the middle`,
  test: async (context) => {
    const threads = threadsOf(context.state).filter((each) => calloutOf(designation).test(each.callout));
    if (threads.length === 0) return `no ${designation} thread; threads ${solids(context.state).flatMap((each) => each.threads ?? []).map((each) => each.callout).join(" ") || "none"}`;
    const places = await placesOf(context, threads.flatMap((each) => each.faces), await middleOf(context));
    return (missingFrom(places, offsets).length === 0 && places.length === offsets.length) || `${designation} threads at ${placesText(places)}`;
  },
});

/** Flat chamfers of `distance` at 45 degrees on the corners of a plate: one face looking along each diagonal of XY, as tall as the plate. */
export const cornerChamfers = (distance: number, count = 4): GeometricCheck => ({
  name: `${count === 4 ? "four" : count} corners chamfered ${distance} along the thickness`,
  test: async (context) => {
    const sizes = await sizesOf(context);
    if (!sizes) return "no solid";
    const wanted = distance * Math.SQRT2 * sizes[2];
    const found: number[] = [];
    for (const [x, y] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const { names } = await context.api.findFaces({ normal: [x, y, 0] });
      for (const name of names) found.push(await context.api.measureArea({ type: "face", name }));
    }
    if (found.length === count && found.every((each) => near(each, wanted, 0.005))) return true;
    const sizesFound = found.map((each) => fixed(each / (Math.SQRT2 * sizes[2]))).join(" ");
    return found.length === 0 ? "no 45 degree face along the diagonals of XY" : `${found.length} faces along the diagonals of XY, chamfer ${sizesFound} (areas ${found.map(fixed).join(" ")})`;
  },
});

/** The corners of a plate rounded `radius`: four quarter cylinders along Z, convex, as tall as the plate. */
export const cornerRounds = (radius: number, count = 4): GeometricCheck => ({
  name: `${count === 4 ? "four" : count} corners rounded ${radius} along the thickness`,
  test: async (context) => {
    const sizes = await sizesOf(context);
    if (!sizes) return "no solid";
    const { names } = await context.api.findFaces({ surface: ["cylinder"], radius: { min: radius - 0.01, max: radius + 0.01 } });
    const quarter = (Math.PI / 2) * radius * sizes[2];
    const areas = await Promise.all(names.map((name) => context.api.measureArea({ type: "face", name })));
    const places = await placesOf(context, names, await middleOf(context));
    return (areas.length === count && areas.every((each) => near(each, quarter, 0.005)) && places.length === count) || `cylinders of radius ${radius}: ${areas.map(fixed).join(" ") || "none"}`;
  },
});

type Shape = { solids?: number; faces?: number; edges?: number; volume?: number };

/**
 * Tries design values with `part.flex` and checks the solids follow them: something changes, nothing fails, and
 * the measures given (`solids`, `faces`, `edges`, `volume` within 0.5 %) are those of the new values. Copies laid
 * out by a JavaScript loop fail it: the count they came from is a number of the loop, not the expression.
 */
export const follows = (values: Readonly<Record<string, number | string>>, expected: Shape = {}): GeometricCheck => {
  const tried = Object.entries(values).map(([name, value]) => `${name} = ${value}`).join(", ");
  return {
    name: `${tried} is followed`,
    mutates: true,
    test: async ({ api }) => {
      const flexed = await api.flex({ ...values });
      if (flexed.failed.length > 0) return `${tried}: feature ${flexed.failed[0]}`;
      if (!flexed.followed) return `${tried} changes nothing`;
      if (!flexed.after.valid) return `${tried}: invalid`;
      for (const [key, want] of Object.entries(expected) as [keyof Shape, number][]) {
        const got = flexed.after[key];
        if (key === "volume" ? !near(got, want, 0.005) : got !== want) return `${tried}: ${key} ${key === "volume" ? fixed(got) : got}, expected ${key === "volume" ? fixed(want) : want}`;
      }
      return true;
    },
  };
};

export const linked = (name: string, value: number | string, expected: Shape = {}): GeometricCheck => follows({ [name]: value }, expected);

const assemblyOf = (state: DocumentState) => (state as Partial<PartDocumentState>).assembly;
const top = (state: DocumentState): AssemblyComponent[] => assemblyOf(state)?.components ?? [];
const listed = (values: readonly string[]) => [...values].sort().join(" ") || "none";
const translation = (component: AssemblyComponent): Vec3 => [component.matrix[12] ?? 0, component.matrix[13] ?? 0, component.matrix[14] ?? 0];

/** At least one assembly constraint, and every one solved. */
export const allSolved = (): GeometricCheck => ({
  name: "every constraint solved",
  test: ({ state }) => {
    const found = assemblyOf(state)?.constraints ?? [];
    if (found.length === 0) return "no constraint";
    const failing = found.find((each) => each.status !== "solved");
    return !failing || `constraint ${failing.id} ${failing.type} ${failing.status}`;
  },
});

/** The degrees of freedom the assembly has left. */
export const freedom = (dof: number): GeometricCheck => ({
  name: `${dof} degrees of freedom left`,
  test: ({ state }) => assemblyOf(state)?.dof === dof || `dof ${assemblyOf(state)?.dof ?? "unknown"}`,
});

/** The origin of the component named at [x, y, z] in the assembly, within `tolerance` mm. */
export const placedAt = (name: string, [x, y, z]: Vec3, tolerance = 0.01): GeometricCheck => ({
  name: `${name} at (${x}, ${y}, ${z})`,
  test: ({ state }) => {
    const found = top(state).find((each) => each.name === name);
    if (!found) return `no component ${name}; components ${listed(top(state).map((each) => each.name))}`;
    const [px, py, pz] = translation(found);
    return Math.hypot(px - x, py - y, pz - z) <= tolerance || `${name} at (${fixed(px)}, ${fixed(py)}, ${fixed(pz)})`;
  },
});

/** Two components of the assembly apart by at least `min` mm, neither overlapping nor touching. */
export const clearanceBetween = (a: string, b: string, min: number): GeometricCheck => ({
  name: `${a} and ${b} at least ${min} apart`,
  test: async ({ client, doc, state }) => {
    const [first, second] = [a, b].map((name) => top(state).find((each) => each.name === name));
    if (!first || !second) return `no component ${first ? b : a}; components ${listed(top(state).map((each) => each.name))}`;
    const pair = await client.interference(doc, first.path, second.path);
    if (pair.type === "hard" || pair.type === "contained") return `${a} and ${b} overlap by ${fixed(pair.volume)} mm3`;
    return pair.distance >= min - 1e-6 || `gap ${fixed(pair.distance)} mm (${pair.type})`;
  },
});

// The requirements a model writes: one key per entry, values it reads off the request, none it computes.

/** One requirement as the model wrote it, its check, and whether it reads the displayed assembly rather than the work part. */
export interface Requirement {
  key: string;
  given: unknown;
  check: GeometricCheck;
  assembly: boolean;
}

type Builder = (value: unknown) => GeometricCheck;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const wrong = (what: string) => {
  throw new Error(what);
};
const numberOf = (value: unknown, what: string): number => (isNumber(value) ? value : wrong(`${what} is a number`));
const countOf = (value: unknown, what: string): number => (Number.isInteger(value) && (value as number) >= 0 ? (value as number) : wrong(`${what} is a whole number`));
const placeList = (value: unknown, what: string): XY[] =>
  Array.isArray(value) && value.length > 0 && value.every((each) => Array.isArray(each) && each.length === 2 && each.every(isNumber)) ? (value as XY[]) : wrong(`${what} is a list of [x, y]`);
const pointOf = (value: unknown, what: string): Vec3 => (Array.isArray(value) && value.length === 3 && value.every(isNumber) ? (value as Vec3) : wrong(`${what} is [x, y, z]`));
const keysOnly = (value: Record<string, unknown>, keys: readonly string[], what: string) => {
  const extra = Object.keys(value).filter((each) => !keys.includes(each));
  if (extra.length > 0) wrong(`${what} takes ${keys.join(", ")}; not ${extra.join(", ")}`);
};

/** A tolerance "1%" relative, or a number in the unit of the value; `fallback` relative. */
function withinOf(value: unknown, fallback: number): (found: number, wanted: number) => boolean {
  if (value === undefined) return (found, wanted) => near(found, wanted, fallback);
  if (typeof value === "string" && /^\d+(\.\d+)?\s*%$/.test(value.trim())) {
    const ratio = Number.parseFloat(value) / 100;
    return (found, wanted) => near(found, wanted, ratio);
  }
  if (isNumber(value) && value >= 0) return (found, wanted) => Math.abs(found - wanted) <= value;
  return wrong('tolerance is "1%" or a number in the unit of the value');
}

const valueAndTolerance = (value: unknown, what: string) => {
  if (isNumber(value)) return { wanted: value, within: withinOf(undefined, 0.005), shown: "0.5%" };
  if (!isObject(value)) return wrong(`${what} is a number or { value, tolerance? }`);
  keysOnly(value, ["value", "tolerance"], what);
  return { wanted: numberOf(value.value, `${what}.value`), within: withinOf(value.tolerance, 0.005), shown: String(value.tolerance ?? "0.5%") };
};

function holesCheck(value: unknown): GeometricCheck {
  if (!isObject(value)) return wrong("holes is an object");
  keysOnly(value, ["count", "diameter", "thread", "at", "from"], "holes");
  const at = value.at === undefined ? undefined : placeList(value.at, "holes.at");
  const count = value.count === undefined ? at?.length : countOf(value.count, "holes.count");
  if (count === undefined) wrong("holes needs count or at");
  if (value.thread !== undefined && typeof value.thread !== "string") wrong('holes.thread is a designation, "M6"');
  if (value.from !== undefined && value.from !== "middle" && value.from !== "origin") wrong('holes.from is "middle" (of the part\'s box, the default) or "origin"');
  const diameter =
    value.diameter === undefined
      ? ([0.2, 1000] as const)
      : isNumber(value.diameter)
        ? ([value.diameter - 0.05, value.diameter + 0.05] as const)
        : Array.isArray(value.diameter) && value.diameter.length === 2 && value.diameter.every(isNumber)
          ? (value.diameter as [number, number])
          : wrong("holes.diameter is a number or [low, high]");
  const thread = value.thread as string | undefined;
  const from = value.from === "origin" ? "origin" : "middle";
  const wanted = `${count}${thread ? ` ${thread} tapped` : ""}`;
  return {
    name: `${wanted} hole${count === 1 ? "" : "s"}${at ? ` at ${at.map(([x, y]) => `(${x}, ${y})`).join(" ")} from the ${from}` : ""}`,
    test: async (context) => {
      if (solids(context.state).length === 0) return `no solid, wanted ${wanted} hole${count === 1 ? "" : "s"}`;
      const origin: Vec3 | null = from === "origin" ? [0, 0, 0] : await middleOf(context);
      const plain = distinctAxes(await holeAxes(context, thread ? [0.2, 1000] : diameter));
      let axes = plain;
      if (thread) {
        const all = threadsOf(context.state);
        const matching = all.filter((each) => calloutOf(thread).test(each.callout));
        if (matching.length === 0) {
          if (all.length > 0) return `${plain.length} found, threads ${[...new Set(all.map((each) => each.callout))].join(" ")}, wanted ${thread}`;
          return plain.length === 0 ? `no hole, wanted ${wanted}` : `${plain.length} found but plain, wanted ${wanted}`;
        }
        const faces = matching.flatMap((each) => each.faces);
        const names = (await context.client.entityNames(context.doc)).faces;
        const axesOf: Axis[] = [];
        for (const name of faces) {
          if (!names.includes(name)) continue;
          const axis = await context.client.measureAxis(context.doc, { type: "face", name });
          if ("point" in axis) axesOf.push(axis);
        }
        axes = distinctAxes(axesOf);
      }
      const places = axes.filter(alongZ).map(({ point }): XY => [point[0] - (origin?.[0] ?? 0), point[1] - (origin?.[1] ?? 0)]);
      if (axes.length !== count) return `${axes.length} found${thread ? ` ${thread} tapped` : ""}, wanted ${count}${places.length > 0 ? `; along Z at ${placesText(places)} from the ${from}` : ""}`;
      if (at) {
        const missing = missingFrom(places, at);
        if (missing.length > 0) return `along Z at ${placesText(places)} from the ${from}; none at ${placesText(missing)}`;
      }
      return true;
    },
  };
}

const edgesCheck = (what: "chamfer" | "round", size: "distance" | "radius", make: (size: number, count: number) => GeometricCheck): Builder => (value) => {
  if (!isObject(value)) return wrong(`${what} is an object`);
  keysOnly(value, ["edges", size, "count"], what);
  if (value.edges !== "thickness") wrong(`${what}.edges is "thickness": the edges along the thickness of a plate lying on XY, its corners`);
  const check = make(numberOf(value[size], `${what}.${size}`), value.count === undefined ? 4 : countOf(value.count, `${what}.count`));
  return { ...check, test: (context) => (solids(context.state).length === 0 ? "no solid" : check.test(context)) };
};

const trialValues = (value: unknown): { values: Record<string, number | string>; expected: Shape } => {
  if (!isObject(value) || Object.keys(value).length === 0) return wrong("follows holds the values to try by expression name: { N: 12 }");
  const { expect, ...values } = value;
  for (const [name, each] of Object.entries(values)) if (!isNumber(each) && typeof each !== "string") wrong(`follows.${name} is a number or a formula`);
  if (Object.keys(values).length === 0) wrong("follows holds at least one expression name");
  const expected: Shape = {};
  if (expect !== undefined) {
    if (!isObject(expect)) wrong("follows.expect is { solids?, faces?, edges?, volume? }");
    const given = expect as Record<string, unknown>;
    keysOnly(given, ["solids", "faces", "edges", "volume"], "follows.expect");
    for (const [key, each] of Object.entries(given)) expected[key as keyof Shape] = numberOf(each, `follows.expect.${key}`);
  }
  return { values: values as Record<string, number | string>, expected };
};

const BUILDERS: Record<string, { form: string; assembly?: boolean; build: Builder }> = {
  solids: {
    form: "{ solids: 1 }",
    build: (value) => {
      const count = countOf(value, "solids");
      return { name: `${count} solid${count === 1 ? "" : "s"}`, test: ({ state }) => solids(state).length === count || `${solids(state).length} solids` };
    },
  },
  valid: {
    form: "{ valid: true }",
    build: (value) => {
      if (value !== true) wrong("valid is true");
      return {
        name: "valid, no failed feature",
        test: ({ state }) => {
          const failed = state.features.find((each) => each.error && !each.suppressed);
          if (failed) return `feature ${failed.id} ${failed.type}: ${failed.error}`;
          const invalid = solids(state).filter((each) => !each.stats.valid).length;
          return solids(state).length === 0 ? "no solid" : invalid === 0 || `${invalid} invalid`;
        },
      };
    },
  },
  box: {
    form: "{ box: [100, 80, 10] } sizes along X, Y, Z within 0.1, null for a size left free",
    build: (value) => {
      const sizes = Array.isArray(value) && value.length === 3 && value.every((each) => each === null || isNumber(each)) ? (value as (number | null)[]) : wrong("box is [x, y, z], each a size or null");
      return {
        name: `box ${sizes.map((each) => each ?? "any").join(" x ")}`,
        test: async (context) => {
          if (solids(context.state).length === 0) return "no solid";
          const found = await sizesOf(context);
          if (!found) return "no solid";
          return sizes.every((each, axis) => each === null || Math.abs(found[axis as 0 | 1 | 2] - each) <= 0.1) || `box ${found.map(fixed).join(" x ")}`;
        },
      };
    },
  },
  volume: {
    form: '{ volume: 76000 } or { volume: { value: 76000, tolerance: "1%" } } in mm3, 0.5% by default',
    build: (value) => {
      const { wanted, within, shown } = valueAndTolerance(value, "volume");
      return { name: `volume ${wanted} within ${shown}`, test: ({ state }) => within(sum(state, "volume"), wanted) || `volume ${fixed(sum(state, "volume"))}` };
    },
  },
  mass: {
    form: '{ mass: 0.6 } or { mass: { value: 0.6, tolerance: "1%" } } in kg, from each body\'s density',
    build: (value) => {
      const { wanted, within, shown } = valueAndTolerance(value, "mass");
      return {
        name: `mass ${wanted} kg within ${shown}`,
        test: ({ state }) => {
          const kg = solids(state).reduce((total, each) => total + each.stats.volume * (each.material?.density ?? 7830.64) * 1e-9, 0);
          return within(kg, wanted) || `mass ${kg.toPrecision(4)} kg`;
        },
      };
    },
  },
  material: {
    form: '{ material: "Steel" }, part of the name of every solid\'s material',
    build: (value) => {
      if (typeof value !== "string" || value.trim() === "") wrong("material is a part of a material's name");
      const wanted = (value as string).toLowerCase();
      return {
        name: `every solid of a material ${value as string}`,
        test: ({ state }) => {
          if (solids(state).length === 0) return "no solid";
          const other = solids(state).find((each) => !each.material?.name?.toLowerCase().includes(wanted));
          return !other || `${other.name} is ${other.material?.name ?? "of no material"}`;
        },
      };
    },
  },
  expressions: {
    form: "{ expressions: { L: 100, N: 12 } } their values",
    build: (value) => {
      if (!isObject(value) || Object.keys(value).length === 0) return wrong("expressions holds values by name: { L: 100 }");
      const wanted = Object.entries(value).map(([name, each]) => [name, numberOf(each, `expressions.${name}`)] as const);
      return {
        name: `expressions ${wanted.map(([name, each]) => `${name} = ${each}`).join(", ")}`,
        test: ({ state }) => {
          for (const [name, each] of wanted) {
            const found = state.expressions.find((one) => one.name.toLowerCase() === name.toLowerCase());
            if (!found) return `no expression ${name}; expressions ${state.expressions.map((one) => one.name).join(" ") || "none"}`;
            if (Math.abs(found.value - each) > 1e-6 * Math.max(1, Math.abs(each))) return `${found.name} = ${found.value}`;
          }
          return true;
        },
      };
    },
  },
  holes: {
    form: '{ holes: { count: 4, diameter?: 6.6 | [6.4, 7], thread?: "M6", at?: [[15, 15], [-15, 15], ...], from?: "middle" | "origin" } }, at along Z',
    build: holesCheck,
  },
  chamfer: { form: '{ chamfer: { edges: "thickness", distance: 2, count?: 4 } }', build: edgesCheck("chamfer", "distance", cornerChamfers) },
  round: { form: '{ round: { edges: "thickness", radius: 5, count?: 4 } }', build: edgesCheck("round", "radius", cornerRounds) },
  follows: {
    form: "{ follows: { N: 12 } } values tried by part.flex, optional expect: { solids, faces, edges, volume }",
    build: (value) => {
      const { values, expected } = trialValues(value);
      return follows(values, expected);
    },
  },
  placed: {
    form: '{ placed: { component: "axle", at: [0, 0, 20], tolerance?: 0.01 } } its origin in the assembly',
    assembly: true,
    build: (value) => {
      if (!isObject(value)) return wrong("placed is an object");
      keysOnly(value, ["component", "at", "tolerance"], "placed");
      if (typeof value.component !== "string") wrong("placed.component is a component's name");
      return placedAt(value.component as string, pointOf(value.at, "placed.at"), value.tolerance === undefined ? 0.01 : numberOf(value.tolerance, "placed.tolerance"));
    },
  },
  clearance: {
    form: '{ clearance: { between: ["plate", "axle"], min: 0.5 } } in mm',
    assembly: true,
    build: (value) => {
      if (!isObject(value)) return wrong("clearance is an object");
      keysOnly(value, ["between", "min"], "clearance");
      const between = Array.isArray(value.between) && value.between.length === 2 && value.between.every((each) => typeof each === "string") ? (value.between as [string, string]) : wrong("clearance.between is two component names");
      return clearanceBetween(between[0], between[1], numberOf(value.min ?? 0, "clearance.min"));
    },
  },
  solved: {
    form: "{ solved: true } every assembly constraint solved",
    assembly: true,
    build: (value) => (value === true ? allSolved() : wrong("solved is true")),
  },
  dof: { form: "{ dof: 0 } degrees of freedom the assembly has left", assembly: true, build: (value) => freedom(countOf(value, "dof")) },
};

/** Every form of requirement, one per line, for the tool's description and the refusals. */
export const REQUIREMENT_FORMS = Object.values(BUILDERS).map((each) => each.form);

/** The requirements compiled, or a refusal that says which entry is wrong and the forms expected. */
export function compileRequirements(given: unknown): Requirement[] | string {
  const forms = `forms: ${Object.keys(BUILDERS).join(", ")}; api_reference({topic: "requirements"})`;
  if (!Array.isArray(given) || given.length === 0) return `checks is a list of requirements, each an object of one key: [{ "solids": 1 }, { "box": [100, 80, null] }]; ${forms}`;
  const compiled: Requirement[] = [];
  for (const [at, entry] of given.entries()) {
    const keys = isObject(entry) ? Object.keys(entry) : [];
    if (keys.length !== 1) return `checks[${at}]: ${JSON.stringify(entry) ?? "nothing"} is not an object of one key; ${forms}`;
    const key = keys[0] as string;
    const builder = BUILDERS[key];
    if (!builder) return `checks[${at}]: no requirement ${key}; ${forms}`;
    try {
      compiled.push({ key, given: (entry as Record<string, unknown>)[key], check: builder.build((entry as Record<string, unknown>)[key]), assembly: builder.assembly === true });
    } catch (error) {
      return `checks[${at}]: ${error instanceof Error ? error.message : String(error)}; expected ${builder.form}`;
    }
  }
  return compiled;
}

export interface RequirementResult {
  key: string;
  name: string;
  pass: boolean;
  detail?: string;
}

/** Runs each requirement on the context its kind reads; those that change the part last, the state read again after each. */
export async function evaluateRequirements(requirements: readonly Requirement[], contextOf: (assembly: boolean) => Promise<CheckContext>): Promise<RequirementResult[]> {
  const contexts = new Map<boolean, CheckContext>();
  const results = new Map<Requirement, RequirementResult>();
  const ordered = [...requirements.filter((each) => !each.check.mutates), ...requirements.filter((each) => each.check.mutates)];
  for (const each of ordered) {
    const context = contexts.get(each.assembly) ?? (await contextOf(each.assembly));
    contexts.set(each.assembly, context);
    let answer: CheckAnswer;
    try {
      answer = await each.check.test(context);
    } catch (error) {
      answer = error instanceof Error ? error.message : String(error);
    }
    results.set(each, { key: each.key, name: each.check.name, pass: answer === true, ...(answer === true ? {} : { detail: answer }) });
    if (each.check.mutates) {
      context.state = await context.reread();
      context.forget();
    }
  }
  return requirements.map((each) => results.get(each) as RequirementResult);
}

/** One line: how many pass, then each failure by its key and why. */
export function verdictLine(results: readonly RequirementResult[]): string {
  const passed = results.filter((each) => each.pass).length;
  const failed = results.filter((each) => !each.pass).map((each) => `${each.key}: ${each.detail ?? "fails"}`);
  return `requirements: ${passed}/${results.length} pass${failed.length > 0 ? `; ${failed.join("; ")}` : ""}`;
}

/** Each requirement on its line, pass or fail, with what was found. */
export function verdictText(results: readonly RequirementResult[]): string {
  return [verdictLine(results), ...results.map((each) => `${each.pass ? "pass" : "FAIL"} ${each.key}: ${each.name}${each.pass ? "" : ` -> ${each.detail ?? ""}`}`)].join("\n");
}
