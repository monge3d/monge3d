// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { isPmiAnnotation, lookingOf, nextDatumLetter, nextPmiName, PMI_METHODS, storedOf, storedOfAnnotation } from "../app/pmiModel";
import type {
  AnyMeasureRef,
  GeometricCharacteristic,
  ListedPmi,
  PmiAnnotationRequest,
  PmiAnnotationType,
  PmiDatumReference,
  PmiMethod,
  PmiRequest,
  PmiToleranceType,
  PmiType,
  StoredPmi,
  SurfaceFinishType,
  SurfaceLay,
  Vec3,
} from "../engine/types";
import { orientationOf, VIEW_ORIENTATIONS } from "../viewport/views";

/** What every PMI takes: a name (one already kept is replaced), the model views that show it (every view by default), the next candidate plane. */
interface PmiCommon {
  name?: string;
  views?: string[];
  /** 1 lays it on the second candidate annotation plane, 2 the third... */
  alternate?: number;
  /** A planar face whose plane it is laid on, in place of the plane inferred. */
  planeOn?: AnyMeasureRef;
}

/** A dimension on one or two faces or edges, measured by the engine each time it is listed. */
export interface JournalPmiDimension extends PmiCommon {
  refs: AnyMeasureRef[];
  /** linear: inferred (default), horizontal, vertical, pointToPoint; radial: diameter (default), radius; ordinate: horizontal (default), vertical. */
  method?: PmiMethod;
  /** Deviations in mm: equalBilateral (upper), bilateral, unilateralPlus and unilateralMinus (upper, lower), limitsTwoLines, basic (none). */
  tolerance?: { type: PmiToleranceType; upper?: number; lower?: number; precision?: number };
  /** Decimals shown, 0 to 6. */
  precision?: number;
}

export interface JournalPmiParams {
  linear: JournalPmiDimension;
  radial: JournalPmiDimension;
  angular: JournalPmiDimension;
  chamfer: JournalPmiDimension;
  thickness: JournalPmiDimension;
  arcLength: JournalPmiDimension;
  ordinate: JournalPmiDimension;
  /** On one face of a hole: the lines of its callout. */
  holeCallout: PmiCommon & { refs: AnyMeasureRef[] };
  /** On faces, or on a feature of size: `dimension` the name of a PMI dimension. The letter is the next free one by default. */
  datumFeature: PmiCommon & { refs?: AnyMeasureRef[]; dimension?: string; letter?: string };
  /** A point, line or area on one face, the next target of datum `letter` (A by default): `at` a point of the model on the face (its middle by default); an area circle (`width` its diameter) or rectangle (`width`, `height`), in mm. */
  datumTarget: PmiCommon & { refs: AnyMeasureRef[]; letter?: string; number?: number; target?: "point" | "line" | "area"; area?: "circle" | "rectangle"; width?: number | string; height?: number | string; hatched?: boolean; at?: Vec3 };
  /** A single frame on faces, or stacked under the PMI dimension named. Datums are letters, or { letter, modifier: "M" | "L" }, up to three. */
  featureControlFrame: PmiCommon & {
    refs?: AnyMeasureRef[];
    dimension?: string;
    characteristic: GeometricCharacteristic;
    tolerance: number | string;
    zone?: "" | "diameter" | "sphericalDiameter";
    material?: "" | "M" | "L";
    datums?: (string | PmiDatumReference)[];
  };
  /** Lines separated by "\n"; with refs, a label whose leader ends on the first face or edge. */
  note: PmiCommon & { text: string; refs?: AnyMeasureRef[] };
  /** ISO 1302 on faces: symbol basic (default), removal or noRemoval, Ra in micrometres. */
  surfaceFinish: PmiCommon & { refs: AnyMeasureRef[]; ra?: number | string; symbol?: SurfaceFinishType; lay?: SurfaceLay; process?: string; allAround?: boolean; standing?: boolean };
}

export type JournalPmiType = keyof JournalPmiParams;

/** A PMI of the part as a journal reads it, laid out on the part as it is now. */
export interface JournalPmi {
  name: string;
  type: PmiType | PmiAnnotationType;
  /** The names of the faces and edges it is on. */
  on: string[];
  /** The PMI dimension a symbol or a frame is attached to. */
  dimension?: string;
  /** A dimension: its value measured, in mm or degrees, and its text as drawn. */
  value?: number;
  text?: string;
  method?: PmiMethod;
  tolerance?: JournalPmiDimension["tolerance"] | string;
  letter?: string;
  /** A datum target: its number after the letter, and point, line or area. */
  number?: number;
  target?: string;
  characteristic?: GeometricCharacteristic;
  zone?: string;
  material?: string;
  datums?: string[];
  ra?: string;
  symbol?: SurfaceFinishType;
  /** The reason it is retained, drawn as it was last laid out: a reference is gone. */
  retained?: string;
  /** The reason it could not be laid out. */
  error?: string;
}

const DIMENSIONS: readonly PmiType[] = ["linear", "radial", "angular", "chamfer", "thickness", "arcLength", "ordinate"];
const COMMON = ["name", "views", "alternate", "planeOn"];
const KEYS: Record<JournalPmiType, readonly string[]> = {
  ...(Object.fromEntries(DIMENSIONS.map((type) => [type, ["refs", "method", "tolerance", "precision"]])) as Record<PmiType, string[]>),
  holeCallout: ["refs"],
  datumFeature: ["refs", "dimension", "letter"],
  datumTarget: ["refs", "letter", "number", "target", "area", "width", "height", "hatched", "at"],
  featureControlFrame: ["refs", "dimension", "characteristic", "tolerance", "zone", "material", "datums"],
  note: ["text", "refs"],
  surfaceFinish: ["refs", "ra", "symbol", "lay", "process", "allAround", "standing"],
};
export const PMI_TYPES = Object.keys(KEYS) as JournalPmiType[];

/** The view a journal's PMI are laid out from: the planes facing it are taken first, and texts read from it. */
const TRIMETRIC = (() => {
  const q = orientationOf(VIEW_ORIENTATIONS.trimetric);
  return lookingOf([q.x, q.y, q.z, q.w]);
})();

export interface PmiEngine {
  documentState(doc: number): Promise<{ pmi?: StoredPmi[] }>;
  layPmi(doc: number, pmi: PmiRequest, looking: { direction: Vec3; up: Vec3 }): Promise<Parameters<typeof storedOf>[0]>;
  layPmiAnnotation(doc: number, pmi: PmiAnnotationRequest, looking: { direction: Vec3; up: Vec3 }): Promise<Parameters<typeof storedOfAnnotation>[0]>;
  savePmi(doc: number, pmi: StoredPmi): Promise<void>;
  deletePmi(doc: number, name: string): Promise<void>;
  listPmi(doc: number): Promise<ListedPmi[]>;
}

const refNames = (refs: readonly unknown[]) => refs.map((ref) => String((ref as { name?: unknown }).name ?? (ref as { type?: unknown }).type ?? "?"));

/** A listed PMI as a journal reads it. */
export function journalPmiOf(listed: ListedPmi): JournalPmi {
  const out: JournalPmi = { name: listed.name, type: listed.type, on: refNames(listed.refs) };
  if (isPmiAnnotation(listed)) {
    if (listed.dimension) out.dimension = listed.dimension;
    for (const key of ["letter", "number", "target", "characteristic", "tolerance", "zone", "material", "ra", "symbol"] as const) if (listed[key] !== undefined && listed[key] !== "") (out as unknown as Record<string, unknown>)[key] = listed[key];
    if (listed.type === "note") out.text = listed.text ?? "";
    if (listed.datums) out.datums = listed.datums.map((each) => `${each.letter}${each.modifier ?? ""}`);
    if (listed.type === "holeCallout" && "laid" in listed && listed.laid.lines) out.text = listed.laid.lines.join("\n");
  } else {
    out.method = listed.method;
    if (listed.tolerance) out.tolerance = listed.tolerance;
    if ("value" in listed && typeof listed.value === "number") out.value = Math.round(listed.value * 1e6) / 1e6;
    if ("laid" in listed && listed.laid) out.text = listed.laid.text;
  }
  if (listed.retained !== undefined) out.retained = listed.retained;
  if (listed.error !== undefined) out.error = listed.error;
  return out;
}

const plainObject = (value: unknown, what: string): Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${what} is an object`);
  return value as Record<string, unknown>;
};

/** The request `pmi.lay` takes for a PMI a journal adds, its fields checked by name; the engine checks their values. */
export function pmiRequestOf(type: unknown, given: unknown, letters: readonly string[], targets: readonly { letter?: string; number?: number }[] = []): PmiRequest | PmiAnnotationRequest {
  if (typeof type !== "string" || !(PMI_TYPES as readonly string[]).includes(type)) throw new Error(`a PMI type is ${PMI_TYPES.join(", ")}`);
  const kind = type as JournalPmiType;
  const fields = plainObject(given ?? {}, "the PMI options");
  const allowed = [...KEYS[kind], ...COMMON];
  const unknown = Object.keys(fields).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) throw new Error(`a ${kind} PMI takes ${allowed.join(", ")}, not ${unknown.join(", ")}`);
  const { alternate, refs, planeOn } = fields;
  const rest = Object.fromEntries(Object.entries(fields).filter(([key]) => key !== "refs" && !COMMON.includes(key)));
  if (refs !== undefined && !Array.isArray(refs)) throw new Error('refs is a list of faces and edges, each { type: "face" | "edge", name }');
  const request: Record<string, unknown> = { type: kind, refs: refs ?? [], ...rest };
  if (alternate !== undefined) {
    if (!Number.isInteger(alternate) || (alternate as number) < 0) throw new Error("alternate is a whole number from 0, the rank of the candidate plane");
    request.alternate = alternate;
  }
  if (planeOn !== undefined) {
    if (typeof planeOn !== "object" || planeOn === null || (planeOn as { type?: unknown }).type !== "face") throw new Error('planeOn is a planar face, { type: "face", name }, whose plane the PMI is laid on');
    if (alternate !== undefined) throw new Error("planeOn and alternate both choose the plane: give one");
    request.planeOn = planeOn;
  }
  if ((DIMENSIONS as readonly string[]).includes(kind)) {
    request.method ??= PMI_METHODS[kind as PmiType][0]![0];
    return request as unknown as PmiRequest;
  }
  if (kind === "datumFeature" && request.letter === undefined) request.letter = nextDatumLetter(letters);
  if (kind === "featureControlFrame") {
    if (typeof request.tolerance === "number") request.tolerance = String(request.tolerance);
    if (request.datums !== undefined) {
      if (!Array.isArray(request.datums)) throw new Error('datums is a list of letters, or of { letter, modifier: "M" | "L" }');
      request.datums = request.datums.map((each) => (typeof each === "string" ? { letter: each } : each));
    }
  }
  if (kind === "note" && (typeof request.text !== "string" || request.text.trim() === "")) throw new Error('a note has a text: { text: "..." }, lines separated by "\\n"');
  if (kind === "surfaceFinish" && typeof request.ra === "number") request.ra = String(request.ra);
  if (kind === "datumTarget") {
    if (!Array.isArray(refs) || refs.length !== 1) throw new Error('a datum target is on one face: refs: [{ type: "face", name }]');
    request.letter ??= "A";
    request.number ??= 1 + Math.max(0, ...targets.filter((each) => each.letter === request.letter).map((each) => each.number ?? 0));
    for (const key of ["width", "height"]) if (typeof request[key] === "number") request[key] = String(request[key]);
  }
  return request as unknown as PmiAnnotationRequest;
}

/** Adds a PMI as the PMI dialogs keep one: laid out from the trimetric view, shown in every view unless `views` names some. */
export async function addPmi(engine: PmiEngine, doc: number, type: unknown, given: unknown): Promise<JournalPmi> {
  const kept = (await engine.documentState(doc)).pmi ?? [];
  const letters = kept.flatMap((each) => (each.type === "datumFeature" && "letter" in each && each.letter ? [each.letter] : []));
  const targets = kept.flatMap((each) => (each.type === "datumTarget" ? [each as { letter?: string; number?: number }] : []));
  const request = pmiRequestOf(type, given, letters, targets);
  const { name: wanted, views } = (given ?? {}) as PmiCommon;
  if (wanted !== undefined && (typeof wanted !== "string" || wanted.trim() === "")) throw new Error("a PMI name is a string");
  if (views !== undefined && (!Array.isArray(views) || views.length === 0 || views.some((each) => typeof each !== "string")))
    throw new Error('views is a list of model view names, as "Trimetric", "Top", "Front"; left out, every view shows it');
  const name = wanted ?? nextPmiName(type as JournalPmiType, kept.map((each) => each.name));
  const shown: [string[], boolean] = views ? [views, false] : [["Trimetric"], true];
  const stored = (DIMENSIONS as readonly string[]).includes(request.type)
    ? storedOf(await engine.layPmi(doc, request as PmiRequest, TRIMETRIC), name, ...shown)
    : storedOfAnnotation(await engine.layPmiAnnotation(doc, request as PmiAnnotationRequest, TRIMETRIC), name, ...shown);
  await engine.savePmi(doc, stored);
  const listed = (await engine.listPmi(doc)).find((each) => each.name.toLowerCase() === name.toLowerCase());
  if (!listed) throw new Error(`${name} was not kept`);
  return journalPmiOf(listed);
}

/** Deletes a PMI by its name, refused with the names there are. */
export async function removePmi(engine: PmiEngine, doc: number, name: unknown): Promise<void> {
  const kept = (await engine.documentState(doc)).pmi ?? [];
  const found = typeof name === "string" ? kept.find((each) => each.name.toLowerCase() === name.toLowerCase()) : undefined;
  if (!found) throw new Error(`no PMI ${String(name)}; the PMI are ${kept.map((each) => JSON.stringify(each.name)).join(", ") || "none"}`);
  await engine.deletePmi(doc, found.name);
}
