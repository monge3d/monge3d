// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The methods of `part` for the history and the part as a whole: the order of the features, the current
// one, groups, copying bodies, saved views and sections, part families, IGES and DXF imports, 3MF,
// radius and curvature, and measures kept as expressions. Each argument is checked before the engine
// sees it, so that a refusal names what is expected and what the part holds.
import type { BodyClipboard, EngineClient } from "../engine/client";
import type {
  AnyMeasureRef,
  FamilyRow,
  FamilyTable,
  FeatureGroup,
  MeasuredAxisGeometry,
  NamedViewSettings,
  ViewSectionSettings,
  Vec3,
} from "../engine/types";

export type JournalStandardView = "trimetric" | "isometric" | "top" | "front" | "right" | "back" | "bottom" | "left";

export interface JournalViewInput {
  /** A standard view, or a quaternion [x, y, z, w]; isometric by default. */
  orientation?: JournalStandardView | [number, number, number, number];
  /** The point in the middle of the view, mm; the origin by default. */
  centre?: Vec3;
  /** Half the height the view shows, mm; 100 by default. */
  half?: number;
}

export interface JournalSectionInput {
  /** one: a plane cutting the model; two: a slab; box: a box. One by default. */
  type?: ViewSectionSettings["type"];
  /** A point of the active plane; the origin by default. */
  origin?: Vec3;
  /** The side this points to is cut away; [0, 0, 1] by default. */
  normal?: Vec3;
  /** A direction in the plane, square to `normal`; [1, 0, 0] by default. */
  xAxis?: Vec3;
  /** The plane passes through origin + offset * normal, mm; 0 by default. */
  offset?: number;
  /** The slab of two and box behind the plane, mm; 10 by default. */
  thickness?: number;
  /** The box along xAxis and the third axis, mm; [100, 100] by default. */
  size?: [number, number];
  cap?: ViewSectionSettings["cap"];
  curves?: ViewSectionSettings["curves"];
  manipulator?: boolean;
}

export interface JournalFamilyInput {
  /** Expression names, one value per column in each row. */
  columns: string[];
  /** Feature ids whose state a row sets (Yes or No), in the order of each row's `features`. */
  features?: number[];
  rows: { name: string; description?: string; values: string[]; features?: string[] }[];
  /** The folder the member files go to; empty by default. */
  folder?: string;
}

export interface JournalFamilyMember extends FamilyRow {
  /** The identity of the member's part. */
  part: string;
  /** The document of the member when it is open in the session. */
  doc: number | null;
}

export interface JournalFamilyMade {
  members: ({ name: string; valid: false; message: string } | { name: string; valid: true; doc: number; part: string })[];
  /** Update only: the members already current, and those whose row is gone. */
  current?: string[];
  orphans?: string[];
}

export interface JournalCurvature {
  kind: "edge" | "face";
  /** An edge: points along it with the curvature (1/mm) and the unit normal towards the centre, null where straight. */
  samples?: { point: Vec3; curvature: number; normal: Vec3 | null }[];
  /** An edge: the extremes of the curvature, 1/mm; the smallest radius is 1 / maximum. */
  minimum?: number;
  maximum?: number;
  /** A face: nodes measured, and the range of each curvature over them, 1/mm, positive where the face bends away from its outward normal. */
  nodes?: number;
  gaussian?: { min: number; max: number };
  mean?: { min: number; max: number };
  principal?: { min: number; max: number };
}

export type MeasuredKind = "length" | "radius" | "diameter" | "distance" | "angle" | "centroid";

export interface MeasuredExpressionInput {
  /** length of an edge or curve; radius or diameter of a cylindrical or spherical face or a circular edge; distance or angle between `of` and `to`; centroid of a body (a point expression). */
  measure: MeasuredKind;
  /** A face or edge name as part.names() gives them, or a reference object; a body name for centroid (one body: left out). */
  of?: string | AnyMeasureRef;
  to?: string | AnyMeasureRef;
  /** p1, p2... by default. */
  name?: string;
  /** True by default: the expression is measured again when the part changes; false keeps the value measured now. */
  associative?: boolean;
}

export interface Export3mfOptions {
  /** Chordal tolerance of the mesh, mm; 0.1 by default. */
  tolerance?: number;
  /** Angular tolerance, degrees; 28 by default. */
  angle?: number;
  /** mm, in or m; mm by default. */
  unit?: "mm" | "in" | "m";
}

export interface HistoryApi {
  /** Moves a feature to just before or just after another: `{ before: id }` or `{ after: id }`; refused when a feature would come before what it depends on. */
  reorderFeature(id: number, where: { before: number } | { after: number }): Promise<void>;
  /** Rolls the part back to just after a feature (the ones after it stay unbuilt, and a new feature is inserted there); 0 makes the last feature current again. */
  makeCurrent(id: number): Promise<void>;
  /** The ids of every feature that depends on one, directly or not, in history order: what removing it would break. */
  dependents(id: number): Promise<number[]>;
  /** The groups of features of the history. */
  groups(): Promise<FeatureGroup[]>;
  /** Groups features, and other groups by id or name, under a name; made inside `parent`, it takes from it the members listed. Answers the id of the group. */
  groupFeatures(name: string, features: number[], options?: { groups?: (number | string)[]; parent?: number | string }): Promise<number>;
  /** Renames a group, by its id or name, and/or gives it other features or groups. */
  editGroup(group: number | string, changes: { name?: string; features?: number[]; groups?: (number | string)[] }): Promise<void>;
  /** Ungroups a group, by its id or name; its features and groups move up into the group that held it. */
  ungroup(group: number | string): Promise<void>;
  /** Copies bodies by name (every body without names) into the clipboard of this journal; answers the names copied. */
  copyBodies(bodies?: string[]): Promise<string[]>;
  /** Pastes the bodies copied, as a body feature each in the current part, which may be another one since; answers their feature ids. */
  pasteBodies(): Promise<number[]>;
  /** The views saved with the part, by name. */
  namedViews(): Promise<NamedViewSettings[]>;
  /** Saves a view under a name, replacing the one of that name. */
  saveView(name: string, view?: JournalViewInput): Promise<void>;
  /** Deletes a saved view by its name. */
  deleteView(name: string): Promise<void>;
  /** The view sections saved with the part. */
  sections(): Promise<ViewSectionSettings[]>;
  /** Saves a view section under a name, replacing the one of that name. */
  saveSection(name: string, section?: JournalSectionInput): Promise<void>;
  /** Renames a saved view section. */
  renameSection(name: string, to: string): Promise<void>;
  /** Deletes a saved view section by its name. */
  deleteSection(name: string): Promise<void>;
  /** The family table of the part as a template, or null. */
  family(): Promise<FamilyTable | null>;
  /** Keeps a family table in the part (null takes it away): constant expressions as columns, a row per member. */
  setFamily(family: JournalFamilyInput | null): Promise<void>;
  /** The members of the family, all or the rows named: values, part identity, and the open document. */
  familyMembers(rows?: string[]): Promise<JournalFamilyMember[]>;
  /** Builds each member in the engine without keeping it: valid, or the feature that fails and why. */
  verifyFamily(rows?: string[]): Promise<{ name: string; valid: boolean; message: string; feature: number | null }[]>;
  /** Makes the members of the rows named (all without names); the part files are written by the window, not by a journal. */
  createFamilyParts(rows?: string[]): Promise<JournalFamilyMade>;
  /** Makes again the members open whose template or row changed (the rows named whatever their state). */
  updateFamilyParts(rows?: string[]): Promise<JournalFamilyMade>;
  /** Imports an IGES file given as its text, as bodies without history; answers the id of the feature. */
  importIges(content: string): Promise<number>;
  /** Adds a sketch of the curves of a DXF file given as its text, in mm: `layers` to take (all by default), `unitLength` mm per unit of the file (the file's own by default), `plane` of the sketch (the XY plane by default); answers the id of the sketch. */
  importDxf(content: string, options?: { layers?: string[]; unitLength?: number; plane?: { type: "datum"; name: "XY" | "XZ" | "YZ" } }): Promise<number>;
  /** Exports every body as one 3MF package; answers the size of the file in bytes. */
  export3mf(fileName?: string, options?: Export3mfOptions): Promise<number>;
  /** The radius and the diameter of a cylindrical or spherical face or a circular edge, by name. */
  measureRadius(entity: string | AnyMeasureRef): Promise<{ radius: number; diameter: number }>;
  /** The axis of a cylindrical or conical face or a straight or circular edge: a point and a direction; a sphere gives its centre. */
  measureAxis(entity: string | AnyMeasureRef): Promise<MeasuredAxisGeometry>;
  /** The curvature along an edge (`samples` points, 40 by default), or over a face (its ranges). */
  measureCurvature(entity: string | AnyMeasureRef, options?: { samples?: number }): Promise<JournalCurvature>;
  /** Keeps a measure as an expression of the part; answers its name. */
  addMeasuredExpression(measure: MeasuredExpressionInput): Promise<string>;
}

export const HISTORY_METHODS: readonly (keyof HistoryApi)[] = [
  "reorderFeature", "makeCurrent", "dependents", "groups", "groupFeatures", "editGroup", "ungroup", "copyBodies", "pasteBodies",
  "namedViews", "saveView", "deleteView", "sections", "saveSection", "renameSection", "deleteSection",
  "family", "setFamily", "familyMembers", "verifyFamily", "createFamilyParts", "updateFamilyParts",
  "importIges", "importDxf", "export3mf", "measureRadius", "measureAxis", "measureCurvature", "addMeasuredExpression",
];

export type HistoryEngine = Pick<
  EngineClient,
  | "documentState" | "entityNames" | "addFeature" | "reorderFeature" | "makeCurrentFeature" | "featureDependents" | "addGroup" | "updateGroup" | "removeGroup" | "copyBodies" | "pasteBodies"
  | "saveView" | "deleteView" | "saveSection" | "renameSection" | "deleteSection" | "setFamily" | "familyMembers" | "verifyFamily" | "createFamilyParts" | "updateFamilyParts"
  | "importStepFile" | "readDxf" | "export3mf" | "measureRadius" | "measureAxis" | "measureCurvature" | "measureExpression"
>;

/** How a journal hands an exported file to the user: the same door as `exportStl`. */
export type HandFile = (fileName: unknown, extension: string, content: Uint8Array<ArrayBuffer>, type: string) => number;

const SHOWN = 12;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, what: string): string => {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${what} is a string`);
  return value;
};
const whole = (value: unknown, what: string): number => {
  if (!Number.isInteger(value) || (value as number) < 0) throw new Error(`${what} is a whole number`);
  return value as number;
};
const finite = (value: unknown, what: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${what} is a number`);
  return value;
};
const triple = (value: unknown, what: string): Vec3 => {
  if (!Array.isArray(value) || value.length !== 3 || value.some((each) => typeof each !== "number" || !Number.isFinite(each))) throw new Error(`${what} is three numbers [x, y, z]`);
  return value as Vec3;
};
const strings = (value: unknown, what: string): string[] => {
  if (!Array.isArray(value) || value.some((each) => typeof each !== "string")) throw new Error(`${what} is a list of names`);
  return value as string[];
};
/** An options object, empty when left out. */
const optionsOf = <T>(value: unknown, what: string): T => {
  if (value === undefined) return {} as T;
  if (!isObject(value)) throw new Error(`${what} is an object`);
  return value as T;
};
const listed = (items: readonly string[]) => (items.length === 0 ? "none" : items.length > SHOWN ? `${items.slice(0, SHOWN).join(", ")}, ...` : items.join(", "));
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v);
  return [v[0] / length, v[1] / length, v[2] / length];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Which absolute directions point to the right and up on screen in each standard view, as the window's Orient View does. */
const SCREEN: Record<JournalStandardView, { right: Vec3; up: Vec3 }> = {
  top: { right: [1, 0, 0], up: [0, 1, 0] },
  front: { right: [1, 0, 0], up: [0, 0, 1] },
  right: { right: [0, 1, 0], up: [0, 0, 1] },
  back: { right: [-1, 0, 0], up: [0, 0, 1] },
  left: { right: [0, -1, 0], up: [0, 0, 1] },
  bottom: { right: [1, 0, 0], up: [0, -1, 0] },
  isometric: { right: [Math.SQRT1_2, Math.SQRT1_2, 0], up: [-1 / Math.sqrt(6), 1 / Math.sqrt(6), 2 / Math.sqrt(6)] },
  trimetric: { right: [Math.sqrt(3) / 2, 0.5, 0], up: [-0.25, Math.sqrt(3) / 4, Math.sqrt(3) / 2] },
};

/** The quaternion [x, y, z, w] of a camera whose screen axes are the right and up given. */
function quaternionOf({ right, up }: { right: Vec3; up: Vec3 }): [number, number, number, number] {
  const r = unit(right);
  const z = unit(cross(r, up));
  const y = cross(z, r);
  const trace = r[0] + y[1] + z[2];
  let q: [number, number, number, number];
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1);
    q = [(y[2] - z[1]) / s, (z[0] - r[2]) / s, (r[1] - y[0]) / s, s / 4];
  } else if (r[0] > y[1] && r[0] > z[2]) {
    const s = 2 * Math.sqrt(1 + r[0] - y[1] - z[2]);
    q = [s / 4, (y[0] + r[1]) / s, (z[0] + r[2]) / s, (y[2] - z[1]) / s];
  } else if (y[1] > z[2]) {
    const s = 2 * Math.sqrt(1 + y[1] - r[0] - z[2]);
    q = [(y[0] + r[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - r[2]) / s];
  } else {
    const s = 2 * Math.sqrt(1 + z[2] - r[0] - y[1]);
    q = [(z[0] + r[2]) / s, (z[1] + y[2]) / s, s / 4, (r[1] - y[0]) / s];
  }
  return q;
}

const range = (values: readonly number[]) => ({ min: Math.min(...values), max: Math.max(...values) });
const STL_UNITS = { mm: 1, in: 25.4, m: 1000 } as const;

export function historyMethods(engine: HistoryEngine, current: () => number, hand: HandFile): HistoryApi {
  const doc = () => current();
  const state = () => engine.documentState(doc());
  let clipboard: BodyClipboard | null = null;

  const featureOf = async (given: unknown, what = "a feature id", zero = false): Promise<number> => {
    const id = whole(given, what);
    if (zero && id === 0) return 0;
    const features = (await state()).features;
    if (!features.some((each) => each.id === id)) {
      throw new Error(`the part has no feature ${id}; its features: ${listed(features.map((each) => `${each.id} ${each.name || each.type}`))}${features.length === 0 ? "; part.addFeature adds one" : ""}`);
    }
    return id;
  };
  const groupOf = async (given: unknown): Promise<FeatureGroup> => {
    const groups = (await state()).groups ?? [];
    const found = typeof given === "string" ? groups.find((each) => sameName(each.name, given)) : groups.find((each) => each.id === given);
    if (found) return found;
    throw new Error(`the part has no group ${String(given)}; its groups: ${listed(groups.map((each) => `${each.id} ${each.name}`))}${groups.length === 0 ? "; part.groupFeatures(name, ids) makes one" : ""}`);
  };
  const groupsOf = async (given: unknown): Promise<number[]> => {
    if (!Array.isArray(given)) throw new Error("groups is a list of group ids or names");
    const ids: number[] = [];
    for (const each of given) ids.push((await groupOf(each)).id);
    return ids;
  };
  const featuresOf = async (given: unknown, empty = false): Promise<number[]> => {
    if (!Array.isArray(given) || (given.length === 0 && !empty)) throw new Error("features is a list of feature ids, one at least");
    const ids: number[] = [];
    for (const each of given) ids.push(await featureOf(each));
    return ids;
  };
  const named = <T extends { name: string }>(items: readonly T[], given: unknown, what: string, how: string): T => {
    const name = text(given, `a ${what} name`);
    const found = items.find((each) => sameName(each.name, name));
    if (found) return found;
    throw new Error(`the part has no ${what} ${name}; its ${what}s: ${listed(items.map((each) => each.name))}${items.length === 0 ? `; ${how} saves one` : ""}`);
  };
  const names = async () => engine.entityNames(doc());
  const refOf = async (given: unknown): Promise<AnyMeasureRef> => {
    if (isObject(given)) return given as AnyMeasureRef;
    const name = text(given, "an entity: a face or edge name as part.names() gives them, or a reference object");
    const known = await names();
    const base = (each: string) => each === name || each.startsWith(`${name}#`);
    if (known.faces.some(base)) return { type: "face", name };
    if (known.edges.some(base)) return { type: "edge", name };
    if (known.vertices.some(base)) return { type: "vertex", name };
    const all = [...known.faces, ...known.edges];
    const near = all.filter((each) => each.startsWith(name.slice(0, Math.max(3, name.length - 2)))).slice(0, 6);
    throw new Error(`the part has no face or edge ${name}; ${near.length > 0 ? `nearest: ${near.join(", ")}` : "part.names() lists them"}`);
  };
  const bodyNames = async () => (await names()).bodies.map((each) => each.name);
  const rowsOf = async (given: unknown): Promise<string[] | undefined> => {
    const table = (await state()).family;
    if (!table) throw new Error("the part has no family table: part.setFamily({ columns, rows }) keeps one");
    if (given === undefined) return undefined;
    const rows = strings(given, "rows");
    for (const row of rows) if (!table.rows.some((each) => each.name === row)) throw new Error(`the family has no row ${row}; its rows: ${listed(table.rows.map((each) => each.name))}`);
    return rows;
  };
  const madeOf = (made: { members: ({ name: string; valid: false; message: string } | { name: string; valid: true; doc: number; part: string; file: string })[] }): JournalFamilyMade["members"] =>
    made.members.map((each) => (each.valid ? { name: each.name, valid: true, doc: each.doc, part: each.part } : { name: each.name, valid: false, message: each.message }));

  return {
    reorderFeature: async (id, where) => {
      const feature = await featureOf(id);
      if (!isObject(where) || ("before" in where) === ("after" in where)) throw new Error("where is { before: id } or { after: id }, one of them");
      const other = await featureOf("before" in where ? where.before : where.after, "the feature to move next to");
      if (other === feature) throw new Error("a feature cannot be moved next to itself");
      await engine.reorderFeature(doc(), feature, "before" in where ? { before: other } : { after: other });
    },
    makeCurrent: async (id) => engine.makeCurrentFeature(doc(), await featureOf(id, "a feature id, or 0 for the last", true)),
    dependents: async (id) => engine.featureDependents(doc(), await featureOf(id)),
    groups: async () => (await state()).groups ?? [],
    groupFeatures: async (name, features, options = {}) => {
      if (!isObject(options)) throw new Error("options is { groups, parent }");
      const groups = options.groups === undefined ? [] : await groupsOf(options.groups);
      const members = await featuresOf(features, groups.length > 0);
      return engine.addGroup(doc(), text(name, "a group name"), members, { ...(groups.length > 0 ? { groups } : {}), ...(options.parent === undefined ? {} : { parent: (await groupOf(options.parent)).id }) });
    },
    editGroup: async (group, changes) => {
      const found = await groupOf(group);
      if (!isObject(changes) || (changes.name === undefined && changes.features === undefined && changes.groups === undefined)) throw new Error("changes is { name }, { features } and/or { groups }");
      await engine.updateGroup(doc(), found.id, {
        ...(changes.name === undefined ? {} : { name: text(changes.name, "a group name") }),
        ...(changes.features === undefined ? {} : { features: await featuresOf(changes.features, true) }),
        ...(changes.groups === undefined ? {} : { groups: await groupsOf(changes.groups) }),
      });
    },
    ungroup: async (group) => engine.removeGroup(doc(), (await groupOf(group)).id),
    copyBodies: async (bodies) => {
      const known = await bodyNames();
      const chosen = bodies === undefined ? known : strings(bodies, "bodies");
      for (const body of chosen) if (!known.includes(body)) throw new Error(`the part has no body ${body}; its bodies: ${listed(known)}`);
      if (chosen.length === 0) throw new Error("the part has no body to copy");
      clipboard = await engine.copyBodies(doc(), chosen);
      return chosen;
    },
    pasteBodies: async () => {
      if (clipboard === null) throw new Error("nothing was copied in this journal: part.copyBodies(names) first");
      return (await engine.pasteBodies(doc(), clipboard)).features;
    },
    namedViews: async () => (await state()).namedViews ?? [],
    saveView: async (name, view) => {
      const label = text(name, "a view name").trim();
      const asked = optionsOf<JournalViewInput>(view, "a view { orientation, centre, half }");
      const how = asked.orientation ?? "isometric";
      const orientation = typeof how === "string" ? SCREEN[how as JournalStandardView] : undefined;
      const quaternion = orientation ? quaternionOf(orientation) : (Array.isArray(how) && how.length === 4 && how.every((each) => typeof each === "number" && Number.isFinite(each)) && Math.hypot(...(how as number[])) > 1e-9 ? (how as [number, number, number, number]) : null);
      if (!quaternion) throw new Error(`orientation is a standard view (${Object.keys(SCREEN).join(", ")}) or a quaternion [x, y, z, w]`);
      const half = asked.half === undefined ? 100 : finite(asked.half, "half");
      if (!(half > 0)) throw new Error("half is the half height the view shows, above 0 mm");
      await engine.saveView(doc(), { name: label, orientation: quaternion, centre: asked.centre === undefined ? [0, 0, 0] : triple(asked.centre, "centre"), half });
    },
    deleteView: async (name) => engine.deleteView(doc(), named((await state()).namedViews ?? [], name, "view", "part.saveView(name)").name),
    sections: async () => (await state()).sections ?? [],
    saveSection: async (name, section) => {
      const label = text(name, "a section name").trim();
      const asked = optionsOf<JournalSectionInput>(section, "a section { type, origin, normal, xAxis, offset, thickness, size }");
      const type = asked.type ?? "one";
      if (type !== "one" && type !== "two" && type !== "box") throw new Error("a section type is one, two or box");
      const normal = asked.normal === undefined ? ([0, 0, 1] as Vec3) : triple(asked.normal, "normal");
      const xAxis = asked.xAxis === undefined ? ([1, 0, 0] as Vec3) : triple(asked.xAxis, "xAxis");
      if (Math.hypot(...normal) === 0 || Math.hypot(...xAxis) === 0) throw new Error("normal and xAxis are not [0, 0, 0]");
      if (Math.abs(dot(unit(normal), unit(xAxis))) > 1e-6) throw new Error("xAxis is square to normal (a direction in the plane); the plane of normal [0, 0, 1] takes xAxis [1, 0, 0]");
      const thickness = asked.thickness === undefined ? 10 : finite(asked.thickness, "thickness");
      const size = asked.size === undefined ? ([100, 100] as [number, number]) : (asked.size as [number, number]);
      if (!(thickness > 0)) throw new Error("thickness is above 0 mm");
      if (!Array.isArray(size) || size.length !== 2 || size.some((each) => typeof each !== "number" || !(each > 0))) throw new Error("size is two numbers above 0 [along xAxis, along the third axis]");
      await engine.saveSection(doc(), {
        name: label,
        type,
        origin: asked.origin === undefined ? [0, 0, 0] : triple(asked.origin, "origin"),
        normal,
        xAxis,
        offset: asked.offset === undefined ? 0 : finite(asked.offset, "offset"),
        thickness,
        size,
        cap: asked.cap ?? { show: true, colour: "body" },
        curves: asked.curves ?? { show: true, colour: "body", width: 2 },
        manipulator: asked.manipulator === true,
      });
    },
    renameSection: async (name, to) => engine.renameSection(doc(), named((await state()).sections ?? [], name, "section", "part.saveSection(name)").name, text(to, "a new name").trim()),
    deleteSection: async (name) => engine.deleteSection(doc(), named((await state()).sections ?? [], name, "section", "part.saveSection(name)").name),
    family: async () => (await state()).family ?? null,
    setFamily: async (family) => {
      if (family === null) return engine.setFamily(doc(), null);
      if (!isObject(family)) throw new Error("a family is { columns: [expression names], rows: [{ name, values: [one text per column] }] } or null");
      const columns = strings(family.columns, "columns");
      const known = (await state()).expressions.map((each) => each.name);
      for (const column of columns) if (!known.includes(column)) throw new Error(`the part has no expression ${column} for a column; its expressions: ${listed(known)}`);
      if (!Array.isArray(family.rows) || family.rows.length === 0) throw new Error("rows is a list of { name, values }, one row at least");
      const rows: FamilyRow[] = family.rows.map((row) => {
        if (!isObject(row)) throw new Error("a row is { name, description?, values: [one text per column] }");
        const values = strings(row.values, `the values of row ${String(row.name)}`);
        if (values.length !== columns.length) throw new Error(`row ${text(row.name, "a row name")} has ${values.length} values for ${columns.length} columns (${columns.join(", ")})`);
        return { name: text(row.name, "a row name"), description: typeof row.description === "string" ? row.description : "", values, ...(row.features === undefined ? {} : { features: strings(row.features, "features of a row") }) };
      });
      const features = family.features === undefined ? undefined : await featuresOf(family.features);
      for (const row of rows) if ((row.features?.length ?? 0) !== (features?.length ?? 0) && row.features !== undefined) throw new Error(`row ${row.name} has ${row.features.length} feature values for ${features?.length ?? 0} feature columns`);
      await engine.setFamily(doc(), { columns, ...(features ? { features } : {}), rows, folder: typeof family.folder === "string" ? family.folder : "" });
    },
    familyMembers: async (rows) => (await engine.familyMembers(doc(), await rowsOf(rows))).rows,
    verifyFamily: async (rows) => engine.verifyFamily(doc(), await rowsOf(rows)),
    createFamilyParts: async (rows) => ({ members: madeOf(await engine.createFamilyParts(doc(), await rowsOf(rows))) }),
    updateFamilyParts: async (rows) => {
      const made = await engine.updateFamilyParts(doc(), await rowsOf(rows));
      return { members: madeOf(made), current: made.current, orphans: made.orphans };
    },
    importIges: async (content) => {
      const imported = await engine.importStepFile(doc(), text(content, "the content of an IGES file"), "import", "iges");
      if (imported.assembly) throw new Error("the IGES file holds an assembly, which a journal does not open");
      return imported.id;
    },
    importDxf: async (content, options) => {
      const asked = optionsOf<{ layers?: string[]; unitLength?: number; plane?: unknown }>(options, "the options { layers, unitLength, plane }");
      const unitLength = asked.unitLength === undefined ? undefined : finite(asked.unitLength, "unitLength");
      if (unitLength !== undefined && !(unitLength > 0)) throw new Error("unitLength is the mm per unit of the file, above 0");
      const layers = asked.layers === undefined ? undefined : strings(asked.layers, "layers");
      const read = await engine.readDxf(text(content, "the content of a DXF file"), { ...(layers ? { layers } : {}), ...(unitLength === undefined ? {} : { unitLength }) });
      if (read.entities.length === 0) throw new Error(`the DXF file gives no curve${layers ? ` on those layers; its layers: ${listed(read.layers.map((each) => each.name))}` : ""}`);
      const plane = asked.plane ?? { type: "datum", name: "XY" };
      return engine.addFeature(doc(), "sketch", { plane, entities: read.entities, constraints: [] } as never);
    },
    export3mf: async (fileName, options) => {
      const asked = optionsOf<Export3mfOptions>(options, "the options { tolerance, angle, unit }");
      const tolerance = asked.tolerance === undefined ? 0.1 : finite(asked.tolerance, "tolerance");
      const angle = asked.angle === undefined ? 28 : finite(asked.angle, "angle");
      if (!(tolerance > 0)) throw new Error("tolerance is the chordal tolerance in mm, above 0");
      if (!(angle > 0 && angle <= 90)) throw new Error("angle is above 0 and at most 90 degrees");
      const unitName = asked.unit ?? "mm";
      if (!(unitName in STL_UNITS)) throw new Error("a unit is mm, in or m");
      const bytes = await engine.export3mf(doc(), tolerance, STL_UNITS[unitName as keyof typeof STL_UNITS], 0, [], (angle * Math.PI) / 180);
      return hand(fileName, "3mf", bytes, "model/3mf");
    },
    measureRadius: async (entity) => engine.measureRadius(doc(), await refOf(entity)),
    measureAxis: async (entity) => engine.measureAxis(doc(), await refOf(entity)),
    measureCurvature: async (entity, options) => {
      const samples = options?.samples === undefined ? undefined : whole(options.samples, "samples");
      if (samples !== undefined && (samples < 2 || samples > 5000)) throw new Error("samples is from 2 to 5000");
      const found = await engine.measureCurvature(doc(), await refOf(entity), samples === undefined ? {} : { samples });
      if (found.kind === "edge") {
        const values = found.samples.map((each) => each.curvature);
        return { kind: "edge", samples: found.samples, minimum: Math.min(...values), maximum: Math.max(...values) };
      }
      if (found.kind === "face") return { kind: "face", nodes: found.gaussian.length, gaussian: range(found.gaussian), mean: range(found.mean), principal: range([...found.minimum, ...found.maximum]) };
      throw new Error("the curvature of an edge, a curve or a face is measured");
    },
    addMeasuredExpression: async (input) => {
      if (!isObject(input)) throw new Error("the measure is { measure, of, to?, name?, associative? }");
      const kinds: readonly MeasuredKind[] = ["length", "radius", "diameter", "distance", "angle", "centroid"];
      const kind = input.measure as MeasuredKind;
      if (!kinds.includes(kind)) throw new Error(`measure is ${kinds.join(", ")}`);
      const associative = input.associative !== false;
      const name = input.name === undefined ? undefined : text(input.name, "a name");
      if (kind === "centroid") {
        const known = await bodyNames();
        const body = input.of === undefined ? undefined : text(input.of, "a body name");
        if (body !== undefined && !known.includes(body)) throw new Error(`the part has no body ${body}; its bodies: ${listed(known)}`);
        if (body === undefined && known.length !== 1) throw new Error(`the part has ${known.length} bodies; of is one of: ${listed(known)}`);
        return engine.measureExpression(doc(), { ...(name ? { name } : {}), unit: "length", measure: { terms: [{ what: "body", params: body ? { body } : {}, key: "/centroid" }] }, associative, type: "point" });
      }
      if (input.of === undefined) throw new Error(`of is the face or edge ${kind} is measured on, as part.names() gives it`);
      const a = await refOf(input.of);
      const two = kind === "distance" || kind === "angle";
      if (two && input.to === undefined) throw new Error(`${kind} is measured between of and to`);
      const params = two ? { a, b: await refOf(input.to) } : { entity: a };
      const term = { what: kind === "diameter" ? "radius" : kind, params, key: kind === "diameter" ? "/diameter" : `/${kind}` };
      return engine.measureExpression(doc(), { ...(name ? { name } : {}), unit: kind === "angle" ? "angle" : "length", measure: { terms: [term as never] }, associative });
    },
  };
}
