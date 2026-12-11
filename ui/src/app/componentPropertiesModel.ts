// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { attributeRows, attributesChanged, attributesOf, rowsText, textRows } from "./userAttributes";
import type { UserAttributes, AssemblyComponent, DeformValue, Expression, ExpressionUnit, LineFont, OccurrenceDisplay, OccurrenceFaceDisplay, Vec3, VisualMaterialRecord } from "../engine/types";
import { plainNumber } from "../commands/formula";
import { lengthText, storedFormula, typedFormula, type Units } from "./units";
import type { BodyLook } from "../viewport/visualMaterials";

export const PROPERTIES_TABS = [
  ["general", "General"],
  ["assembly", "Assembly"],
  ["parameters", "Parameters"],
  ["deform", "Deform"],
  ["partFile", "Part File"],
  ["attributes", "Attributes"],
  ["weight", "Weight"],
] as const;
export type PropertiesTab = (typeof PROPERTIES_TABS)[number][0];

/** What Measure Body gives for every body under the component, in millimetres and kilograms. */
export interface ComponentWeight {
  mass: number;
  volume: number;
  area: number;
  centroid: Vec3;
  /** kg/mm³, as the engine answers. */
  density: number;
  bodies: number;
}

/** Component Properties of one component of the displayed assembly: what OK or Apply would store. */
export interface ComponentPropertiesDialog {
  kind: "componentProperties";
  component: number;
  /** A component below the first level, by its path: shown, not edited, since its settings belong to its parent assembly. */
  path?: number[];
  tab: PropertiesTab;
  name: string;
  referenceOnly: boolean;
  /** Drawn whole in section views by default. */
  nonSectioned: boolean;
  /** `#rrggbb`; null without a colour override. */
  colour: string | null;
  /** 0 without a translucency override. */
  translucency: number;
  /** Whether it overrides the line font or width of its edges, which Edit Object Display sets; false takes them away. */
  lineOverride: boolean;
  /** Whether faces of it are coloured for this occurrence (Edit Object Display) or it has a visual material; false takes them away. */
  faceOverride: boolean;
  suppressed: boolean;
  /** The values the component gives expressions of its part, as `deformText` writes them. */
  deform: string;
  /** The rows of the Attributes tab, as `rowsText` writes them. */
  attributes: string;
  /** The expressions of its part the Deform tab lists; null while the engine is asked, a sentence when there are none to list. */
  expressions: DeformExpression[] | string | null;
  /** null while the engine is asked; a sentence when there is no weight to give. */
  weight: ComponentWeight | string | null;
  /** The fields as stored when last read: a field still equal to it was not edited and follows the store. */
  loaded: PropertiesFields;
  error: string;
}

export type PropertiesFields = Pick<ComponentPropertiesDialog, "name" | "referenceOnly" | "nonSectioned" | "colour" | "translucency" | "lineOverride" | "faceOverride" | "suppressed" | "deform" | "attributes">;

const FIELDS = ["name", "referenceOnly", "nonSectioned", "colour", "translucency", "lineOverride", "faceOverride", "suppressed", "deform", "attributes"] as const;

/** An expression of the part as the Deform tab lists it. */
export interface DeformExpression {
  name: string;
  formula: string;
  /** An expression of the part itself, a named dimension of a sketch, or a parameter of a feature. */
  source: "part" | "sketch" | "feature";
  usedBy: Expression["usedBy"];
  unit: ExpressionUnit;
}

const SOURCES: DeformExpression["source"][] = ["part", "feature", "sketch"];

/** The expressions of the part itself first, then those of its features, then those of its sketches, each in the order of the part. */
export const deformExpressions = (expressions: readonly Expression[]): DeformExpression[] =>
  expressions
    .map((each): DeformExpression => ({ name: each.name, formula: each.formula, source: each.owner === undefined ? "part" : each.parameter !== undefined ? "feature" : "sketch", usedBy: each.usedBy, unit: each.unit }))
    .sort((a, b) => SOURCES.indexOf(a.source) - SOURCES.indexOf(b.source));

/** Sorted by name, so that the same values give the same text. */
export const deformText = (values: readonly DeformValue[] | undefined): string =>
  JSON.stringify([...(values ?? [])].map(({ name, formula }) => ({ name, formula })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)));

export const deformValues = (text: string): DeformValue[] => JSON.parse(text) as DeformValue[];

/** The values with that of one expression typed; an empty one gives the expression back to its part. */
export function withDeformValue(text: string, name: string, formula: string): string {
  const others = deformValues(text).filter((value) => value.name !== name);
  return deformText(formula === "" ? others : [...others, { name, formula }]);
}

const fieldsOf = (component: AssemblyComponent): PropertiesFields => ({
  name: component.name,
  referenceOnly: component.referenceOnly ?? false,
  nonSectioned: component.nonSectioned ?? false,
  colour: component.color ? colourHex(component.color) : null,
  translucency: component.translucency ?? 0,
  lineOverride: component.font !== undefined || component.width !== undefined,
  faceOverride: component.faceDisplay !== undefined || component.visualMaterial !== undefined,
  suppressed: component.suppressed,
  deform: deformText(component.deform),
  attributes: rowsText(attributeRows(component.attributes)),
});

const channel = (value: number) => Math.round(Math.min(Math.max(value, 0), 1) * 255);

export const colourHex = (colour: Vec3): string => `#${colour.map((value) => channel(value).toString(16).padStart(2, "0")).join("")}`;

export function hexColour(hex: string): Vec3 | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return null;
  const n = parseInt(match[1]!, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function propertiesDialogOf(component: AssemblyComponent, tab: PropertiesTab = "general"): ComponentPropertiesDialog {
  const loaded = fieldsOf(component);
  return { kind: "componentProperties", component: component.id, ...(component.path.length > 1 ? { path: [...component.path] } : {}), tab, ...loaded, expressions: null, weight: null, loaded, error: "" };
}

/**
 * The dialog once the store has changed under it (Undo, Redo, an Apply): each field the user has not edited
 * since the last read takes the stored value, and an edited one stays as typed.
 */
export function reloadedDialog(dialog: ComponentPropertiesDialog, component: AssemblyComponent): ComponentPropertiesDialog {
  const fresh = fieldsOf(component);
  if (FIELDS.every((key) => fresh[key] === dialog.loaded[key])) return dialog;
  const next = { ...dialog, loaded: fresh };
  for (const key of FIELDS) if (dialog[key] === dialog.loaded[key]) (next as Record<string, unknown>)[key] = fresh[key];
  return next;
}

/**
 * Why the name typed cannot be given, or null. Components of one assembly may already share a name
 * (two added from the same part): only a name that changes, other than in case, is compared with those of the others.
 */
export function componentNameProblem(name: string, component: AssemblyComponent, siblings: readonly AssemblyComponent[]): string | null {
  const wanted = name.trim();
  if (wanted === "") return "Enter a component name";
  if (wanted.toLowerCase() === component.name.trim().toLowerCase()) return null;
  // Instances of a pattern carry the name of their seed: the seed stands for them.
  const clash = siblings.find((other) => other.id !== component.id && other.pattern === undefined && other.name.trim().toLowerCase() === wanted.toLowerCase());
  return clash ? `Another component of this assembly is called ${clash.name}: choose another name` : null;
}

export interface PropertiesChanges {
  name?: string;
  color?: Vec3 | null;
  translucency?: number | null;
  font?: null;
  width?: null;
  faceDisplay?: null;
  visualMaterial?: null;
  referenceOnly?: boolean;
  nonSectioned?: boolean;
  suppressed?: boolean;
  deform?: DeformValue[] | null;
  attributes?: UserAttributes;
}

/** What differs from what the component stores, as one `component.update` sends it. */
export function propertiesChanges(dialog: ComponentPropertiesDialog, component: AssemblyComponent): PropertiesChanges {
  const changes: PropertiesChanges = {};
  if (dialog.name.trim() !== component.name) changes.name = dialog.name.trim();
  const stored = component.color ? colourHex(component.color) : null;
  if (dialog.colour !== stored) changes.color = dialog.colour === null ? null : hexColour(dialog.colour);
  if (dialog.translucency !== (component.translucency ?? 0)) changes.translucency = dialog.translucency === 0 ? null : dialog.translucency;
  if (!dialog.lineOverride) {
    if (component.font !== undefined) changes.font = null;
    if (component.width !== undefined) changes.width = null;
  }
  if (!dialog.faceOverride && component.faceDisplay !== undefined) changes.faceDisplay = null;
  if (!dialog.faceOverride && component.visualMaterial !== undefined) changes.visualMaterial = null;
  if (dialog.referenceOnly !== (component.referenceOnly ?? false)) changes.referenceOnly = dialog.referenceOnly;
  if (dialog.nonSectioned !== (component.nonSectioned ?? false)) changes.nonSectioned = dialog.nonSectioned;
  if (dialog.suppressed !== component.suppressed) changes.suppressed = dialog.suppressed;
  const deform = deformValues(dialog.deform).map(({ name, formula }) => ({ name, formula: formula.trim() })).filter((value) => value.formula !== "");
  if (deformText(deform) !== deformText(component.deform)) changes.deform = deform.length === 0 ? null : deform;
  const rows = textRows(dialog.attributes);
  const read = attributesOf(rows);
  if ("attributes" in read && attributesChanged(rows, component.attributes)) changes.attributes = read.attributes;
  return changes;
}

/**
 * The colour (0 to 255), translucency, line font and width an occurrence is drawn with. The displayed assembly's
 * overrides come first, the deepest along the path winning (its first-level component, then those it keeps by
 * path); then those of each subassembly, the nearest the top winning.
 */
export function displayOverrideOf(components: readonly AssemblyComponent[], path: readonly number[]): { colour?: [number, number, number]; translucency?: number; font?: LineFont; width?: number; visualMaterial?: VisualMaterialRecord } {
  const found: { colour?: [number, number, number]; translucency?: number; font?: LineFont; width?: number; visualMaterial?: VisualMaterialRecord } = {};
  const chain: AssemblyComponent[] = [];
  let level = components;
  for (const id of path) {
    const component = level.find((each) => each.id === id);
    if (!component) break;
    chain.push(component);
    level = component.children;
  }
  const take = (source: OccurrenceDisplay | undefined) => {
    if (!source) return;
    if (found.colour === undefined && source.color) found.colour = source.color.map(channel) as [number, number, number];
    if (found.translucency === undefined && source.translucency) found.translucency = source.translucency;
    if (found.font === undefined && source.font) found.font = source.font;
    if (found.width === undefined && source.width !== undefined) found.width = source.width;
    if (found.visualMaterial === undefined && source.visualMaterial) found.visualMaterial = source.visualMaterial;
  };
  for (let depth = chain.length - 1; depth >= 1; depth--) take(chain[depth]!.occurrenceDisplay);
  for (const component of chain) take(component);
  return found;
}

/** The colours of faces of the occurrence at `path`, by face name, in the order `displayOverrideOf` takes the overrides. */
export function occurrenceFaceDisplay(components: readonly AssemblyComponent[], path: readonly number[]): OccurrenceFaceDisplay {
  const chain: AssemblyComponent[] = [];
  let level = components;
  for (const id of path) {
    const component = level.find((each) => each.id === id);
    if (!component) return {};
    chain.push(component);
    level = component.children;
  }
  if (chain.length === 0) return {};
  const found: OccurrenceFaceDisplay = {};
  const take = (source: OccurrenceFaceDisplay | undefined) => {
    for (const [name, own] of Object.entries(source ?? {})) found[name] ??= own;
  };
  const last = chain[chain.length - 1]!;
  // Below the first level the displayed assembly keeps it by path, over what the subassembly keeps in the component.
  if (chain.length > 1) take(last.occurrenceDisplay?.faceDisplay);
  take(last.faceDisplay);
  return found;
}

/** What a field of the Deform tab shows of a formula of the part or of a stored value: a length in the units of the part. */
export function deformShown(formula: string, unit: ExpressionUnit, units: Units | undefined): string {
  if (unit !== "length" || formula === "") return formula;
  const plain = plainNumber(formula);
  return Number.isFinite(plain) ? lengthText(plain, units) : typedFormula(formula, units);
}

/** What is stored of the text typed in a field: a length of a part in inches is wrapped so that its plain numbers read in inches. */
export const deformStored = (typed: string, unit: ExpressionUnit, units: Units | undefined): string =>
  unit === "length" && typed.trim() !== "" ? storedFormula(typed, units) : typed;

/** The looks of an occurrence whose component has a visual material: every face of its part in it, over the part's own looks. */
export function componentLooks(faceRanges: ArrayLike<number>, record: VisualMaterialRecord): BodyLook[] {
  let last = 0;
  for (let i = 0; i + 2 < faceRanges.length; i += 3) last = Math.max(last, faceRanges[i]!);
  return last === 0 ? [] : [{ firstFace: 1, faceCount: last, visual: { material: record, source: "body" } }];
}
