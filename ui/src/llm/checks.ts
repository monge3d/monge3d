// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The parameters a model gives addFeature and editFeature, checked before the engine sees them, so
// that a refusal says what is expected and what the part holds.
import types from "virtual:monge3d-journal-types";

import type { EntityNames } from "../engine/types";
import type { JournalApi } from "../macro/api";
import type { ApiKey, JournalTypes } from "../macro/complete";
import { withAliases } from "./aliases";
import { FORGOTTEN } from "./hints";
import { resolveFeature } from "./synonyms";

export interface CheckedPart {
  names(): Promise<EntityNames>;
  features(): Promise<{ id: number; type: string }[]>;
}

const PLANE_FORMS = '{ type: "datum", name: "XY" | "XZ" | "YZ" } | { type: "face", name } | { type: "feature", id } (a datumPlane or datumCsys) | { type: "embedded", kind: "datumPlane", params }';
const DATUMS = ["XY", "XZ", "YZ"];
const SHOWN = 6;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The `count` known names nearest `given`: those sharing its longest start, then the shortest edit. */
export function closest(given: string, known: readonly string[], count = SHOWN): string[] {
  const shared = (name: string) => {
    let at = 0;
    while (at < name.length && at < given.length && name[at]?.toLowerCase() === given[at]?.toLowerCase()) at += 1;
    return at;
  };
  return [...known].sort((a, b) => shared(b) - shared(a) || Math.abs(a.length - given.length) - Math.abs(b.length - given.length) || a.localeCompare(b)).slice(0, count);
}

const keysOf = (type: string, from: JournalTypes) => (from.features[type] ?? []).map((key) => `${key.name}${key.optional ? "?" : ""}`).join(", ");

async function planeProblem(value: unknown, part: CheckedPart, adding: boolean): Promise<string | null> {
  const datums = async () => {
    const features = (await part.features()).filter((each) => each.type === "datumPlane" || each.type === "datumCsys");
    return `datum planes here: ${DATUMS.join(", ")}${features.length > 0 ? `; datum features: ${features.map((each) => `${each.type} id ${each.id}`).join(", ")}` : ""}`;
  };
  const expected = async (what: string) => `plane: ${what}; expected ${PLANE_FORMS}; ${await datums()}`;
  if (typeof value === "number") {
    const found = (await part.features()).find((each) => each.id === value);
    return expected(`${value} is not a plane: a datum feature is given as { type: "feature", id: ${value} }${found ? `, and feature ${value} is a ${found.type}` : ""}`);
  }
  if (!isObject(value)) return expected(`${JSON.stringify(value) ?? "nothing"} is not a plane`);
  const kind = value.type;
  if (kind === undefined) return expected(`it has no type (keys given: ${Object.keys(value).join(", ") || "none"})`);
  if (kind === "datum") return DATUMS.includes(value.name as string) ? null : expected(`no datum plane ${JSON.stringify(value.name) ?? "without a name"}`);
  if (kind === "feature" && value.id === undefined) return expected(`its id is undefined: addFeature answers the id itself, use { type: "feature", id: x }, not x.id`);
  if (kind === "feature") {
    const found = (await part.features()).find((each) => each.id === value.id);
    return found && (found.type === "datumPlane" || found.type === "datumCsys") ? null : expected(found ? `feature ${String(value.id)} (${found.type}) is not a datum` : `no feature with id ${JSON.stringify(value.id)}`);
  }
  if (kind === "face") {
    if (typeof value.name === "string") {
      if (!adding) return null;
      const { faces } = await part.names();
      return faces.includes(value.name) ? null : `plane: the part has no face ${value.name}; nearest: ${closest(value.name, faces).join(", ")}`;
    }
    return Number.isInteger(value.id) ? null : expected("a face is given by its name");
  }
  if (kind === "embedded" || kind === "frame" || kind === "curve") return null;
  return expected(`no kind of plane ${JSON.stringify(kind)}`);
}

const NAMING = {
  face: "a face is named by the feature that made it, as extrude:<feature>:end or box:<feature>:zmax",
  edge: "an edge is named edge(<face>|<face>) by its two faces, sorted",
  vertex: "a vertex is named vertex(<face>|<face>|<face>) by its faces, sorted",
};

/** The entity names `params` mentions that the part does not have, with what it has nearest. */
async function namesProblem(params: Record<string, unknown>, part: CheckedPart): Promise<string | null> {
  const wanted: ["face" | "edge" | "vertex", string, string][] = [];
  const walk = (value: unknown, key: string, depth: number) => {
    if (depth > 6) return;
    if (Array.isArray(value)) {
      for (const each of value) {
        if (typeof each === "string" && (key === "edges" || key === "faces")) wanted.push([key === "edges" ? "edge" : "face", each, key]);
        else walk(each, key, depth + 1);
      }
    } else if (isObject(value)) {
      if ((value.type === "face" || value.type === "edge" || value.type === "vertex") && typeof value.name === "string") wanted.push([value.type, value.name, key]);
      for (const [inner, each] of Object.entries(value)) walk(each, inner, depth + 1);
    }
  };
  walk(params, "", 0);
  if (wanted.length === 0) return null;
  const names = await part.names();
  const lists = { face: names.faces, edge: names.edges, vertex: names.vertices };
  for (const [kind, name, key] of wanted) {
    if (lists[kind].includes(name)) continue;
    const near = closest(name, lists[kind]);
    return `${key}: the part has no ${kind} ${name}; ${NAMING[kind]}${near.length > 0 ? `; nearest: ${near.join(", ")}` : ""}; describe_part, describe_entities and part.names() give them`;
  }
  return null;
}

/**
 * Throws what is wrong with a feature's type or parameters, and what would be right. Names of
 * faces and edges are checked when adding only: an edited feature may sit earlier in the history,
 * where other names exist.
 */
export async function checkFeature(type: unknown, params: unknown, part: CheckedPart, adding: boolean, from: JournalTypes = types): Promise<void> {
  const all = Object.keys(from.features);
  if (typeof type !== "string" || !from.features[type]) {
    const given = typeof type === "string" ? type : "";
    const resolved = given === "" ? null : resolveFeature(given, all);
    if (resolved) throw new Error(`no feature type ${JSON.stringify(type)}: ${resolved.line ?? ""}; api_reference({feature: "${resolved.feature}"}) gives its parameters`);
    throw new Error(`no feature type ${JSON.stringify(type)}; nearest: ${closest(given, all).join(", ")}; api_reference lists all ${all.length}`);
  }
  if (!isObject(params)) throw new Error(`the parameters of ${type} are an object: ${keysOf(type, from)}`);
  const keys = from.features[type];
  const unknown = Object.keys(params).filter((name) => !keys.some((key) => key.name === name));
  if (unknown.length > 0) {
    throw new Error(`${type} has no parameter ${unknown.join(", ")}; its parameters (? optional): ${keysOf(type, from)}; api_reference({feature: "${type}"}) gives their types`);
  }
  const required = (name: string) => keys.some((key) => key.name === name && (!key.optional || key.type === "number"));
  const vanished = Object.entries(params).find(([name, value]) => (value === undefined && required(name)) || (Array.isArray(value) && value.some((each) => each === undefined)));
  if (vanished) {
    const [name, value] = vanished;
    const at = Array.isArray(value) ? `${name}[${value.indexOf(undefined)}]` : name;
    throw new Error(`${type}: ${at} is undefined; addFeature and addProfileSketch answer the id itself: write ${Array.isArray(value) ? `${name}: [x]` : `${name}: x`}, not x.id`);
  }
  const missing = keys.filter((key) => !key.optional && params[key.name] === undefined).map((key) => key.name);
  if (missing.length > 0) throw new Error(`${type} needs ${missing.join(", ")}; its parameters (? optional): ${keysOf(type, from)}`);
  for (const key of keys) {
    if (params[key.name] === undefined || (key.type !== "PlaneRef" && key.type !== "SketchPlaneRef")) continue;
    const problem = await planeProblem(params[key.name], part, adding);
    if (problem) throw new Error(key.name === "plane" ? problem : problem.replace(/^plane:/, `${key.name}:`));
  }
  if (adding) {
    const problem = await namesProblem(params, part);
    if (problem) throw new Error(problem);
  }
}

/** `text` cut at each `separator` outside brackets and quotes. */
function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let from = 0;
  for (let at = 0; at < text.length; at++) {
    const char = text[at] as string;
    if (char === '"') quoted = !quoted;
    else if (quoted) continue;
    else if ("{[(<".includes(char)) depth += 1;
    else if ("}])>".includes(char)) depth -= 1;
    else if (depth === 0 && text.startsWith(separator, at)) {
      parts.push(text.slice(from, at).trim());
      from = at + separator.length;
    }
  }
  parts.push(text.slice(from).trim());
  return parts.filter((each) => each !== "");
}

interface Field {
  name: string;
  optional: boolean;
  type: string;
}

const fieldsOf = (form: string): Field[] =>
  splitTop(form.trim().slice(1, -1), ";").map((field) => {
    const at = field.indexOf(":");
    const name = field.slice(0, at).trim();
    return { name: name.replace(/\?$/, ""), optional: name.endsWith("?"), type: field.slice(at + 1).trim() };
  });

const isList = (form: string) => form.startsWith("[") || form.endsWith("[]") || form.startsWith("readonly ");

/** The forms a key takes, a named type it is opened once: `{ type: "value"; value: Value }`, `Value`. */
function formsOf(key: ApiKey, from: JournalTypes): string[] {
  const forms: string[] = [];
  for (const each of splitTop(key.type, "|")) {
    const named = from.named?.[each];
    if (!named || named.feature) forms.push(each);
    else for (const form of named.forms) forms.push(form.startsWith("{") && named.common.length > 0 ? `${form.slice(0, -1).trimEnd()}; ${named.common.join("; ")} }` : form);
  }
  return forms;
}

/** Whether a key takes a list in one of its forms. */
const takesList = (key: ApiKey, from: JournalTypes) => formsOf(key, from).some(isList);

/** What is wrong with `value` given the forms of its key, or null when one of them fits it. */
function formProblem(value: unknown, forms: readonly string[]): string | null {
  const objects = forms.filter((each) => each.startsWith("{"));
  const others = forms.filter((each) => !each.startsWith("{"));
  if (Array.isArray(value)) return forms.some(isList) ? null : "it is a list";
  if (!isObject(value)) return others.some((each) => !isList(each)) || value === undefined ? null : `${JSON.stringify(value)} is not an object`;
  if (objects.length === 0) return "it is an object";
  const typed = objects.map((form) => ({ form, fields: fieldsOf(form) })).map((each) => ({ ...each, kinds: [...(each.fields.find((field) => field.name === "type")?.type.matchAll(/"([^"]+)"/g) ?? [])].map((found) => found[1]) }));
  let fitting = typed;
  if (typed.some((each) => each.kinds.length > 0)) {
    if (typeof value.type !== "string") return typed.every((each) => each.kinds.length > 0) ? "it has no type" : null;
    fitting = typed.filter((each) => each.kinds.includes(value.type as string));
    if (fitting.length === 0) return `no form has type ${JSON.stringify(value.type)}`;
  }
  const lacking = fitting.map((each) => each.fields.filter((field) => !field.optional && value[field.name] === undefined).map((field) => field.name));
  if (lacking.every((each) => each.length > 0)) return `it needs ${[...new Set(lacking.map((each) => each.join(" and ")))].join(", or ")}`;
  return null;
}

/** The first parameter whose value fits none of its forms, said with the forms it takes. */
function misfit(params: unknown, type: string, from: JournalTypes): string | null {
  if (!isObject(params)) return null;
  for (const key of from.features[type] ?? []) {
    if (params[key.name] === undefined || key.type.endsWith("...")) continue;
    const forms = formsOf(key, from);
    const problem = formProblem(params[key.name], forms);
    if (problem) return `${key.name}: ${problem}; ${key.name} is ${forms.join(" | ")}`;
  }
  return null;
}

/** The engine's own words on malformed parameters, replaced by the parameter that does not fit when one is found; then the parameters expected. */
const malformed = (error: unknown, type: string, params: unknown, from: JournalTypes): unknown => {
  if (!(error instanceof Error && /json\.exception|type must be|key '.*' not found/.test(error.message))) return error;
  const found = misfit(params, type, from);
  return new Error(`${type}: ${found ?? error.message}; its parameters (? optional): ${keysOf(type, from)}; api_reference({feature: "${type}"}) gives their types`);
};

/** An engine refusal for want of a target body, and what the model needs to name one. */
const BODY_REFUSAL = /several bodies|does not go into the body/;
const APART = '; boolean: "none" (or "new") makes it a body of its own, or move it to overlap the body';

/** The engine's refusal followed by the part's bodies and the parameter that names the one meant. */
async function bodiesHint(error: unknown, type: string, part: CheckedPart, from: JournalTypes): Promise<unknown> {
  if (error instanceof Error && /does not touch the body: nothing to unite/.test(error.message)) return new Error(`${error.message}${APART}`);
  if (!(error instanceof Error) || !BODY_REFUSAL.test(error.message)) return error;
  const listed = await bodiesListed(part);
  const key = (from.features[type] ?? []).find((each) => each.name === "target" || each.name === "body")?.name;
  const naming = key ? `; ${type} names it by ${key}: "<body name>"` : "";
  const overlap = /does not go into/.test(error.message) ? "; the tool must overlap that body: compare its position with the body's box in describe_part" : "";
  return new Error(`${error.message}; bodies of the part: ${listed}${naming}${overlap}`);
}

/** The bodies of the part as a refusal lists them: name, then the feature that made it. */
async function bodiesListed(part: CheckedPart): Promise<string> {
  const bodies = (await part.names()).bodies.filter((each) => !each.facet);
  const types = new Map((await part.features()).map((each) => [each.id, each.type]));
  return bodies.map((each) => `"${each.name}" (feature ${each.feature}${types.has(each.feature) ? ` ${types.get(each.feature)}` : ""})`).join(", ") || "none";
}

/** A refusal of measureBody for want of a body named, followed by the bodies to name. */
async function measureHint(error: unknown, part: CheckedPart): Promise<unknown> {
  if (!(error instanceof Error) || !/to measure must be named/.test(error.message)) return error;
  return new Error(`${error.message}: part.measureBody("<body name>"); bodies of the part: ${await bodiesListed(part)}`);
}


const sameFormula = (a: string, b: string) => a.replace(/\s+/g, "") === b.replace(/\s+/g, "");

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** A value written with the unit it is in: "12mm", "12 mm", "30deg", "30°". */
const UNIT_VALUE = /^\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s*(mm|deg|°)\s*$/i;

/** The number of a value written with its unit, when that unit is the one an angle or a length is in; null otherwise. */
function withoutUnit(value: string, angle: boolean): number | null {
  const found = UNIT_VALUE.exec(value);
  if (!found) return null;
  return ((found[2] as string).toLowerCase() !== "mm") === angle ? Number(found[1]) : null;
}

const stripUnits = (value: unknown, angle: boolean, depth = 0): unknown => {
  if (depth > 6) return value;
  if (typeof value === "string") return withoutUnit(value, angle) ?? value;
  if (Array.isArray(value)) return value.map((each) => stripUnits(each, angle, depth + 1));
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, stripUnits(each, angle || /angle/i.test(key), depth + 1)]));
  return value;
};

/** Limits spelled as a hole's or another program's, all the extrude's own through-all. */
const THROUGH = new Set(["through", "throughall", "throughbody", "thruall", "throughallbodies"]);

const throughLimit = (value: unknown): unknown => {
  if (typeof value === "string" && THROUGH.has(squash(value))) return { type: "throughAll" };
  if (isObject(value) && typeof value.type === "string" && value.type !== "throughAll" && THROUGH.has(squash(value.type))) return { type: "throughAll" };
  return value;
};

/** A plane given as a datum's name, a datum feature's id or a ref without its type, as the ref it stands for; anything else as given. */
async function planeOf(value: unknown, part: CheckedPart): Promise<unknown> {
  const datum = (name: unknown) => {
    const upper = typeof name === "string" ? name.trim().toUpperCase().replace(/\s*PLANE$/, "") : "";
    return DATUMS.includes(upper) ? { type: "datum", name: upper } : null;
  };
  const face = async (name: unknown) => (typeof name === "string" && (await part.names()).faces.includes(name) ? { type: "face", name } : null);
  if (typeof value === "string") return datum(value) ?? (await face(value)) ?? value;
  if (Number.isInteger(value)) {
    const found = (await part.features()).find((each) => each.id === value);
    return found && (found.type === "datumPlane" || found.type === "datumCsys") ? { type: "feature", id: value } : value;
  }
  if (isObject(value) && value.type === undefined && Object.keys(value).length === 1) return datum(value.name) ?? (await face(value.name)) ?? value;
  if (isObject(value) && value.type === "datum") return { ...value, ...(datum(value.name) ?? {}) };
  return value;
}

/** `{ name }` of a face, an edge or a vertex of the part given without its type, with it. */
async function typedRefs(value: unknown, part: CheckedPart): Promise<unknown> {
  const untyped = (each: unknown): each is { name: string } => isObject(each) && each.type === undefined && typeof each.name === "string" && Object.keys(each).length === 1;
  const has = (each: unknown, depth: number): boolean => depth < 6 && (untyped(each) || (Array.isArray(each) ? each.some((inner) => has(inner, depth + 1)) : isObject(each) && Object.values(each).some((inner) => has(inner, depth + 1))));
  if (!has(value, 0)) return value;
  const names = await part.names();
  const typed = (each: unknown, depth: number): unknown => {
    if (depth >= 6) return each;
    if (untyped(each)) {
      const kind = names.faces.includes(each.name) ? "face" : names.edges.includes(each.name) ? "edge" : names.vertices.includes(each.name) ? "vertex" : null;
      return kind ? { type: kind, name: each.name } : each;
    }
    if (Array.isArray(each)) return each.map((inner) => typed(inner, depth + 1));
    if (isObject(each)) return Object.fromEntries(Object.entries(each).map(([key, inner]) => [key, typed(inner, depth + 1)]));
    return each;
  };
  return typed(value, 0);
}

/**
 * The parameters a model gives a feature, as the engine reads them where the model's meaning is plain:
 * a list of one where one value is taken, a string value in another case or spelling, a plane by its
 * name or its datum feature's id, a ref without its type, a value with its unit, an extrude through
 * the body as a hole says it, a parameter by the name a neighbouring feature gives it (`withAliases`).
 */
export async function lenientParams(type: string, params: unknown, part: CheckedPart, from: JournalTypes = types): Promise<unknown> {
  if (!isObject(params)) return params;
  const keys = from.features[type] ?? [];
  const out: Record<string, unknown> = {};
  for (const [name, given] of Object.entries(withAliases(type, params, from))) {
    const key = keys.find((each) => each.name === name);
    let value = given;
    if (key && Array.isArray(value) && value.length === 1 && !Array.isArray(value[0]) && !takesList(key, from)) value = value[0];
    if (key && typeof value === "string" && key.values.length > 0 && !key.values.includes(value)) value = key.values.find((each) => squash(each) === squash(value as string)) ?? value;
    if (key && (key.type === "PlaneRef" || key.type === "SketchPlaneRef")) value = await planeOf(value, part);
    if (type === "extrude" && (name === "start" || name === "end")) value = throughLimit(value);
    if (type === "hole" && name === "depthLimit" && typeof value === "string" && THROUGH.has(squash(value))) value = "throughBody";
    out[name] = stripUnits(await typedRefs(value, part), /angle/i.test(name));
  }
  return out;
}

/** A formula given as a number, or with the unit of its expression, as the engine reads it. */
function formulaOf(formula: unknown, unit: unknown): { formula: unknown; unit: unknown } {
  if (typeof formula === "number" && Number.isFinite(formula)) return { formula: String(formula), unit };
  if (typeof formula !== "string") return { formula, unit };
  const found = UNIT_VALUE.exec(formula);
  if (!found) return { formula, unit };
  const angle = (found[2] as string).toLowerCase() !== "mm";
  if (unit === undefined || unit === (angle ? "angle" : "length")) return { formula: found[1], unit: unit ?? (angle ? "angle" : "length") };
  return { formula, unit };
}

/** Expressions shown after a refusal that names one the part lacks. */
const LISTED = 12;

/**
 * `api` as a model's journal reaches it: addFeature, editFeature and addProfileSketch take values
 * where the meaning is plain and are checked first, on the part the session is on at each call; a
 * refusal naming an expression the part lacks lists its expressions, and says when `forgotten`, the
 * names added by runs of the conversation taken back, holds it.
 * addExpression of a name the part has passes when the formula is the same: a model retrying
 * its whole journal states its expressions again.
 */
export function checkedApi(api: JournalApi, from: JournalTypes = types, forgotten: () => ReadonlySet<string> = () => new Set()): JournalApi {
  const part: CheckedPart = { names: () => api.names(), features: () => api.features() };
  const refused = (type: string | undefined, params: unknown) => async (error: unknown) => {
    const shaped = type === undefined ? error : malformed(error, type, params, from);
    return Promise.reject(type === undefined ? shaped : await bodiesHint(shaped, type, part, from));
  };
  const addFeature = async (type: unknown, given: unknown) => {
    const params = typeof type === "string" ? await lenientParams(type, given, part, from) : given;
    await checkFeature(type, params, part, true, from);
    return api.addFeature(type as never, params as never).catch(refused(type as string, params));
  };
  const editFeature = async (feature: number, given: unknown) => {
    const type = (await api.features()).find((each) => each.id === feature)?.type;
    const known = type !== undefined && from.features[type] !== undefined;
    const params = known ? await lenientParams(type, given, part, from) : given;
    if (known) await checkFeature(type, params, part, false, from);
    return api.editFeature(feature, params as never).catch(refused(type, params));
  };
  const addExpression: JournalApi["addExpression"] = async (name, given, givenUnit, type) => {
    const { formula, unit } = formulaOf(given, givenUnit);
    const found = typeof name === "string" ? (await api.expressions()).find((each) => each.name.toLowerCase() === name.toLowerCase()) : undefined;
    if (found && typeof formula === "string") {
      if (sameFormula(found.formula, formula)) return;
      if (found.name !== name) {
        throw new Error(`${name} collides with ${found.name}: names are case-insensitive; ${found.name} = ${found.formula}; give another name, or part.setExpression(${JSON.stringify(found.name)}, ${JSON.stringify(formula)}) changes its formula`);
      }
      throw new Error(`an expression named ${name} already exists, = ${found.formula}; part.setExpression(${JSON.stringify(name)}, ${JSON.stringify(formula)}) changes its formula`);
    }
    return api.addExpression(name, formula as string, unit as never, type);
  };
  const setExpression: JournalApi["setExpression"] = async (name, given, givenUnit) => {
    const { formula, unit } = formulaOf(given, givenUnit);
    return api.setExpression(name, formula as string, (givenUnit === undefined ? undefined : unit) as never);
  };
  const addProfileSketch = async (profile: unknown) => {
    const given = isObject(profile) && profile.plane !== undefined ? { ...profile, plane: await planeOf(profile.plane, part) } : profile;
    if (isObject(given) && given.plane !== undefined) {
      const problem = await planeProblem(given.plane, part, true);
      if (problem) throw new Error(problem);
    }
    return api.addProfileSketch(given as never);
  };
  const listed = async () => {
    const all = await api.expressions();
    if (all.length === 0) return "the part has no expressions";
    const shown = all.slice(0, LISTED).map((each) => `${each.name} = ${each.formula}`);
    return `the part's expressions: ${shown.join(", ")}${all.length > LISTED ? `, and ${all.length - LISTED} more` : ""}`;
  };
  const lacking = async (error: unknown): Promise<unknown> => {
    const name = error instanceof Error ? /there is no expression named (\w+)/.exec(error.message)?.[1] : undefined;
    if (!name || !(error instanceof Error)) return error;
    const lost = [...forgotten()].some((each) => each.toLowerCase() === name.toLowerCase());
    error.message = `${error.message}; ${lost ? `${name} ${FORGOTTEN}; ` : ""}${await listed()}`;
    return error;
  };
  const measureBody: JournalApi["measureBody"] = (body) => api.measureBody(body).catch(async (error: unknown) => Promise.reject(await measureHint(error, part)));
  const methods: Record<string, (...args: never[]) => Promise<unknown>> = { ...api, addFeature, editFeature, addProfileSketch, addExpression, setExpression, measureBody };
  return Object.fromEntries(
    Object.entries(methods).map(([name, method]) => [name, (...args: never[]) => Promise.resolve().then(() => method(...args)).catch(async (error: unknown) => Promise.reject(await lacking(error)))]),
  ) as unknown as JournalApi;
}
