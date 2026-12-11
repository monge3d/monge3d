// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { flatPatternOf } from "../app/flatPattern";
import { DEFAULT_MATERIAL_LABEL } from "../app/simulationModel";
import type { AssemblyComponent, AssemblyState, DocumentState, LaidDimension, Mesh, PartDocumentState, ReferenceFeatureInfo, ResultsSummary, SimulationLoad } from "../engine/types";
import { colorText } from "../macro/appearance";
import type { JournalPmi } from "../macro/pmi";
import { blankSize } from "../macro/sheetMetal";

/** A line of the summary, keyed by what it describes so that two summaries compare line by line. */
export interface SummaryLine {
  key: string;
  text: string;
}

export interface PartSummary {
  head: string;
  sections: { title: string; lines: SummaryLine[] }[];
}

const PARAMS_TEXT = 90;
const TEXT = 40;

export const formatNumber = (value: number): string => {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Number(value.toPrecision(6));
  return Object.is(rounded, -0) || Math.abs(rounded) < 1e-9 ? "0" : String(rounded);
};

const bare = /^[\w.+\-*/()[\]:|;,#]+$/;
const clipped = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit - 3)}...` : text);
const quoted = (text: string) => (bare.test(text) ? text : JSON.stringify(clipped(text, TEXT)));

/** A parameter as a model reads it: numbers and short strings whole, references by their name, lists of objects by their count. */
function valueText(value: unknown): string | null {
  if (typeof value === "number") return formatNumber(value);
  if (typeof value === "string") return value === "" ? null : quoted(value);
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    if (value.length <= 3 && value.every((each) => typeof each === "number" || typeof each === "string")) return `[${value.map((each) => valueText(each) ?? '""').join(" ")}]`;
    return `[${value.length}]`;
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    if (typeof record.name === "string") return quoted(record.name);
    if (typeof record.type === "string") return record.type;
  }
  return null;
}

export function paramsText(params: unknown): string {
  if (typeof params !== "object" || params === null) return "";
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    const text = valueText(value);
    if (text !== null) parts.push(`${key}=${text}`);
  }
  return clipped(parts.join(" "), PARAMS_TEXT);
}

type Box = [[number, number, number], [number, number, number]];

/** The box of each body's mesh by the first face id of the body: within the chord error of the mesh of the exact box. */
export function meshBoxes(mesh: Mesh | null): Map<number, Box> {
  const boxes = new Map<number, Box>();
  if (!mesh) return boxes;
  for (let body = 0; body + 3 < mesh.bodyRanges.length; body += 4) {
    const first = mesh.bodyRanges[body] as number;
    const count = mesh.bodyRanges[body + 1] as number;
    const low: [number, number, number] = [Infinity, Infinity, Infinity];
    const high: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let range = 0; range + 2 < mesh.faceRanges.length; range += 3) {
      const face = mesh.faceRanges[range] as number;
      if (face < first || face >= first + count) continue;
      const start = mesh.faceRanges[range + 1] as number;
      const end = start + (mesh.faceRanges[range + 2] as number);
      for (let at = start; at < end; at++) {
        const vertex = (mesh.indices[at] as number) * 3;
        for (let axis = 0; axis < 3; axis++) {
          const coordinate = mesh.positions[vertex + axis] as number;
          if (coordinate < low[axis]!) low[axis] = coordinate;
          if (coordinate > high[axis]!) high[axis] = coordinate;
        }
      }
    }
    if (low[0] <= high[0]) boxes.set(first, [low, high]);
  }
  return boxes;
}

const point = (xyz: readonly number[]) => xyz.map((each) => (Math.round(each * 10) / 10 || 0).toString()).join(" ");

type Line = SummaryLine;
type Results = (ResultsSummary & { current: boolean }) | null;

/** What a summary says beyond the state of the document: where it sits in the displayed assembly, and the results of its studies. */
export interface SummaryContext {
  /** Set when the document is the work part of the displayed assembly. */
  work?: { component: string; assembly: string };
  /** By study name; null for a study not solved. */
  results?: ReadonlyMap<string, Results>;
  /** The dimensions of a drawing as `drawingDimension.list` lays them out. */
  dimensions?: readonly LaidDimension[];
  /** The PMI as `pmi.list` lays them out on the part as it is, read in place of what the part keeps. */
  pmi?: readonly JournalPmi[];
}

export type DocumentKind = "part" | "assembly" | "drawing";

export function documentKind(state: DocumentState): DocumentKind {
  const { assembly, drawing } = state as Partial<PartDocumentState>;
  if ((drawing?.sheets.length ?? 0) > 0) return "drawing";
  return (assembly?.components.length ?? 0) > 0 ? "assembly" : "part";
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const named = (text: string) => JSON.stringify(clipped(text, TEXT));
const flatComponents = (components: readonly AssemblyComponent[]): AssemblyComponent[] => components.flatMap((each) => [each, ...flatComponents(each.children)]);

function assemblyLines(assembly: AssemblyState | undefined): { components: Line[]; constraints: Line[]; solve: Line[] } {
  const all = flatComponents(assembly?.components ?? []);
  if (!assembly || all.length === 0) return { components: [], constraints: [], solve: [] };
  const byPath = new Map(all.map((each) => [each.path.join("/"), each.name]));
  const components = all.map((each) => {
    const path = each.path.join("/");
    const freedom = each.position === "fixed" ? "fixed" : each.position ? `${each.position}${each.dof ? ` ${each.dof.count} dof` : ""}` : "";
    const state = [freedom, each.suppressed ? "suppressed" : "", each.loaded === false ? "not loaded" : ""].filter(Boolean).join(", ");
    return { key: `component ${path}`, text: `${path} ${named(each.name)} of ${named(each.partName)}${state ? `, ${state}` : ""}${each.matrix?.length === 16 ? `, at (${point(each.matrix.slice(12, 15))})` : ""}` };
  });
  const occurrence = (ref: { occurrence?: number[] } | undefined) => (ref?.occurrence ? named(byPath.get(ref.occurrence.join("/")) ?? ref.occurrence.join("/")) : "the assembly");
  const constraints = assembly.constraints.map((each) => {
    const between = each.b ? `${occurrence(each.a)} to ${occurrence(each.b)}` : occurrence(each.a);
    const status = each.status === "solved" ? "solved" : `${each.status}${each.message ? ` (${clipped(each.message, 120)})` : ""}`;
    return { key: `constraint ${each.id}`, text: `${each.id} ${each.type}${each.name ? ` ${named(each.name)}` : ""} ${between}${each.suppressed ? " suppressed" : ""}: ${status}` };
  });
  const dof = (assembly as { dof: number | null }).dof;
  const solve = [{ key: "assembly", text: `${assembly.solved ? "solved" : "not solved"}${typeof dof === "number" ? `, ${plural(dof, "degree")} of freedom left` : ""}` }];
  return { components, constraints, solve };
}

/** The features that bend the sheet, as a designer calls them. */
const FORMING: Record<string, string> = { sheetFlange: "flange", sheetHem: "hem", sheetBend: "bend", sheetJog: "jog", sheetContourFlange: "contour flange" };
type SheetRecord = { thickness?: number; bends?: unknown[] } | undefined;

function sheetMetalLines(state: DocumentState): Line[] {
  const sheet = state.features.filter((each) => (each.type as string).startsWith("sheet"));
  if (sheet.length === 0 || !state.sheetMetal) return [];
  const { radius, neutralFactor } = state.sheetMetal;
  const built = sheet.filter((each) => !each.suppressed && each.error === "");
  const recordOf = (each: (typeof sheet)[number]) => (each.info as { sheetMetal?: SheetRecord } | undefined)?.sheetMetal;
  const thickness = built.map((each) => recordOf(each)?.thickness).find((each) => typeof each === "number") ?? state.sheetMetal.thickness;
  const forming = built.filter((each) => each.type in FORMING);
  const bends = forming.reduce((total, each) => total + (recordOf(each)?.bends?.length ?? 0), 0);
  const flanges = forming
    .filter((each) => ["sheetFlange", "sheetHem"].includes(each.type as string))
    .map((each) => {
      const params = each.params as { length?: unknown; angle?: unknown };
      const angle = (each.type as string) === "sheetHem" ? 180 : (params.angle ?? 90);
      return { key: `flange ${each.id}`, text: `${each.id} ${FORMING[each.type]} length ${valueText(params.length) ?? "?"}, angle ${valueText(angle) ?? "?"}` };
    });
  const flat = sheet.filter((each) => (each.type as string) === "sheetFlatPattern" && !each.suppressed).at(-1);
  const info = flat ? flatPatternOf(flat) : null;
  const blank = info && Array.isArray(info.curves) ? `, blank ${blankSize(info).map(formatNumber).join(" x ")}` : "";
  const pattern = !flat ? "no flat pattern" : info ? `flat pattern feature ${flat.id}, ${plural(info.bends.length, "bend")}${blank}` : `flat pattern feature ${flat.id} failed: ${flat.error}`;
  return [
    { key: "sheetMetal", text: `thickness ${formatNumber(thickness)}, bend radius ${formatNumber(radius)}, neutral factor ${formatNumber(neutralFactor)}, ${plural(sheet.length, "sheet metal feature")}, ${plural(bends, "bend")}` },
    ...flanges,
    { key: "flatPattern", text: pattern },
  ];
}

function materialLines(state: DocumentState): Line[] {
  const lines: Line[] = [];
  if (state.materials?.part) lines.push({ key: "material part", text: `part: ${named(state.materials.part)}` });
  if ((state.materials?.local.length ?? 0) > 0) lines.push({ key: "material local", text: `local: ${state.materials!.local.map((each) => named(each.name)).join(", ")}` });
  for (const body of state.bodies) if (body.material?.name && body.material.source === "body") lines.push({ key: `material body ${body.name}`, text: `body ${body.name}: ${named(body.material.name)}` });
  return lines;
}

/** One line per body that has a look or a weight of its own, and per component the assembly colours. */
function looksLines(state: DocumentState): Line[] {
  const lines: Line[] = [];
  for (const body of state.bodies) {
    const attributes = body.attributes ?? {};
    const faces = new Set([...Object.keys(attributes.faceDisplay ?? {}), ...(body.visual?.faces ?? []).map((each) => each.name)]);
    const parts = [
      attributes.color ? `color ${colorText(attributes.color)}` : "",
      attributes.translucency ? `translucency ${formatNumber(attributes.translucency)}` : "",
      body.visual?.source === "body" && body.visual.material ? `visual ${named(body.visual.material.name)}` : "",
      faces.size > 0 ? `${plural(faces.size, "face")} of their own` : "",
      body.material && body.material.densitySource !== "default" ? `density ${formatNumber(body.material.density)} kg/m3${body.material.name ? ` (${named(body.material.name)})` : ""}` : "",
    ].filter(Boolean);
    if (parts.length > 0) lines.push({ key: `look body ${body.name}`, text: `body ${body.name}: ${parts.join(", ")}` });
  }
  for (const each of flatComponents((state as Partial<PartDocumentState>).assembly?.components ?? [])) {
    const own = each.path.length > 1 ? (each.occurrenceDisplay ?? {}) : each;
    const parts = [own.color ? `color ${colorText(own.color)}` : "", own.translucency ? `translucency ${formatNumber(own.translucency)}` : "", own.visualMaterial ? `visual ${named(own.visualMaterial.name)}` : ""].filter(Boolean);
    if (parts.length > 0) lines.push({ key: `look component ${each.path.join("/")}`, text: `component ${each.path.join("/")} ${named(each.name)}: ${parts.join(", ")}` });
  }
  return lines;
}

const facesText = (faces: readonly string[] | undefined) => (faces ? ` on ${plural(faces.length, "face")}` : "");
const norm = (xyz: readonly number[]) => Math.hypot(...xyz);

function loadText(load: SimulationLoad): string {
  switch (load.type) {
    case "force":
      return `force ${formatNumber(load.mode === "components" ? norm(load.components) : load.magnitude)} N${facesText(load.faces)}`;
    case "pressure":
      return `pressure ${formatNumber(load.pressure / 1e6)} MPa${facesText(load.faces)}`;
    case "torque":
      return `torque ${formatNumber(load.torque)} N m${facesText(load.faces)}`;
    case "gravity":
      return `gravity ${formatNumber(norm(load.acceleration))} m/s2`;
    default:
      return `${load.type}${facesText((load as { faces?: string[] }).faces)}`;
  }
}

function resultsText(results: Results | undefined): string {
  if (!results) return "not solved";
  const age = results.current ? "results current" : "results out of date";
  if (results.type === "modal") {
    const elastic = results.modes.filter((each) => !each.rigid).slice(0, 3);
    return `${age}: ${elastic.length > 0 ? `modes ${elastic.map((each) => formatNumber(each.frequency)).join(", ")} Hz` : "no elastic mode"}`;
  }
  if (results.type === "thermal") return `${age}: temperature ${formatNumber(results.fields.temperature.min)} to ${formatNumber(results.fields.temperature.max)} K`;
  const { displacement, vonMises } = results.fields;
  return `${age}: displacement max ${formatNumber(displacement.max)} mm, von Mises max ${formatNumber(vonMises.max / 1e6)} MPa`;
}

function studyLines(state: DocumentState, results: ReadonlyMap<string, Results> | undefined): Line[] {
  const solids = state.bodies.filter((each) => (each.kind ?? "solid") === "solid" && !each.facet);
  return (state.studies ?? []).map((study) => {
    const bodies = study.bodies.length === 0 ? solids : solids.filter((each) => study.bodies.includes(each.name));
    const materials = [...new Set(bodies.map((each) => each.material?.name || DEFAULT_MATERIAL_LABEL))];
    const held = study.constraints.map((each) => `${each.type}${facesText(each.faces)}`).join("; ") || "none";
    const loads = study.loads.map(loadText).join("; ") || "none";
    const mesh = study.mesh.size === null ? "auto" : `${formatNumber(study.mesh.size)} mm`;
    return {
      key: `study ${study.name}`,
      text: `${named(study.name)} ${study.type}, bodies ${study.bodies.length === 0 ? "all" : study.bodies.join(" ")}, material ${materials.map(named).join(" ") || "none"}, constraints: ${held}, loads: ${loads}, mesh ${mesh}, ${resultsText(results?.get(study.name))}`,
    };
  });
}

/** What a PMI reads: a dimension's value and text, a frame's cells, a symbol's letter, a note's text, a finish's Ra. */
function pmiReading(each: JournalPmi): string {
  if (each.error !== undefined) return ` not laid out: ${clipped(each.error, 120)}`;
  const parts: string[] = [];
  if (each.value !== undefined) parts.push(`value ${formatNumber(each.value)}${each.text && each.text !== formatNumber(each.value) ? ` reads ${JSON.stringify(each.text)}` : ""}`);
  if (each.letter) parts.push(`letter ${each.letter}`);
  if (each.characteristic) parts.push(`${each.characteristic} ${each.zone === "diameter" ? "diameter " : each.zone === "sphericalDiameter" ? "spherical diameter " : ""}${String(each.tolerance ?? "")}${each.material ? ` ${each.material}` : ""}${each.datums?.length ? `, datums ${each.datums.join(" ")}` : ""}`);
  if (each.type === "note" || each.type === "holeCallout") parts.push(JSON.stringify(clipped(each.text ?? "", 80)));
  if (each.type === "surfaceFinish") parts.push(`${each.symbol ?? "basic"}${each.ra ? ` Ra ${each.ra}` : ""}`);
  return `${parts.length > 0 ? ` ${parts.join(", ")}` : ""}${each.retained !== undefined ? `, retained: ${clipped(each.retained, 120)}` : ""}`;
}

function pmiLines(state: DocumentState, listed?: readonly JournalPmi[]): Line[] {
  const all = state.pmi ?? [];
  if (all.length === 0) return [];
  const counts = new Map<string, number>();
  for (const each of all) counts.set(each.type, (counts.get(each.type) ?? 0) + 1);
  const refName = (ref: unknown) => {
    const { type, name } = ref as { type?: string; name?: string };
    return `${type ?? "entity"} ${name ?? ""}`.trim();
  };
  const refText = (refs: readonly unknown[]) => clipped(refs.map(refName).join(", "), PARAMS_TEXT);
  return [
    { key: "pmi types", text: [...counts].map(([type, count]) => `${count} ${type}`).join(", ") },
    ...all.map((each) => {
      const attached = "dimension" in each && each.dimension ? `dimension ${named(each.dimension)}` : each.refs.length > 0 ? refText(each.refs) : "nothing";
      const reading = listed?.find((laid) => laid.name === each.name);
      return { key: `pmi ${each.name}`, text: `${named(each.name)} ${each.type}${reading ? pmiReading(reading) : ""} on ${attached}` };
    }),
  ];
}

function drawingLines(state: DocumentState): { sheets: Line[]; views: Line[] } {
  const drawing = (state as Partial<PartDocumentState>).drawing;
  if (!drawing || drawing.sheets.length === 0) return { sheets: [], views: [] };
  const sheetName = new Map(drawing.sheets.map((each) => [each.id, each.name]));
  return {
    sheets: drawing.sheets.map((each) => ({
      key: `sheet ${each.id}`,
      text: `${each.id} ${named(each.name)} ${formatNumber(each.width)} x ${formatNumber(each.height)} mm, scale ${formatNumber(each.scale)}, ${plural(drawing.views.filter((view) => view.sheet === each.id).length, "view")}`,
    })),
    views: drawing.views.map((each) => ({ key: `view ${each.id}`, text: `${each.id} ${named(each.name)} ${each.type} on ${named(sheetName.get(each.sheet) ?? String(each.sheet))}${each.scale === undefined ? "" : `, scale ${formatNumber(each.scale)}`}` })),
  };
}

const CURVES = new Set(["line", "arc", "circle", "rectangle", "polygon", "helix", "spline", "projectCurve", "intersectionCurve", "offsetCurve", "extractCurve", "compositeCurve", "bridgeCurve"]);

/** The curve features built, a line each: closed or open and the length of its edges. */
export function curveLines(state: DocumentState): SummaryLine[] {
  return state.features
    .filter((each) => CURVES.has(each.type) && !each.suppressed && !each.inactive && each.error === "")
    .map((each) => {
      const { closed, length } = each.info as unknown as ReferenceFeatureInfo;
      return { key: `curve ${each.id}`, text: `${each.id} ${each.type} ${closed ? "closed" : "open"}${length === undefined ? "" : ` length ${formatNumber(length)}`}` };
    });
}

/** What a model is told of a document: the same document always gives the same text; a section shows only when it has a line. */
export function summarize(name: string, state: DocumentState, mesh: Mesh | null, selection: readonly string[], context: SummaryContext = {}): PartSummary {
  const boxes = meshBoxes(mesh);
  const flags = (each: { suppressed: boolean; inactive?: boolean; error: string }) =>
    `${each.suppressed ? " suppressed" : ""}${each.inactive ? " inactive" : ""}${each.error ? ` error: ${clipped(each.error, 120)}` : ""}`;
  const features = state.features.map((each) => {
    const params = paramsText(each.params);
    return { key: `feature ${each.id}`, text: `${each.id} ${each.type}${each.name ? ` ${JSON.stringify(clipped(each.name, TEXT))}` : ""}${params ? ` ${params}` : ""}${flags(each)}` };
  });
  const expressions = state.expressions.map((each) => {
    const value = each.xyz ? `(${each.xyz.map(formatNumber).join(" ")})` : formatNumber(each.value);
    return { key: `expression ${each.name}`, text: `${each.name} = ${clipped(each.formula, 80)} -> ${each.error ? `error: ${clipped(each.error, 120)}` : value}${each.unit === "none" ? "" : ` ${each.unit}`}` };
  });
  const bodies = state.bodies.map((each) => {
    const box = boxes.get(each.firstFace);
    const { stats } = each;
    return {
      key: `body ${each.name}`,
      text:
        `${each.name} ${each.facet ? "facet " : ""}${each.kind ?? "solid"} from ${each.feature}: volume ${formatNumber(stats.volume)} area ${formatNumber(stats.area)} ` +
        `faces ${stats.faces} edges ${stats.edges} ${stats.valid ? "valid" : "invalid"}${box ? ` box ${point(box[0])} to ${point(box[1])}` : ""}`,
    };
  });
  const assembly = assemblyLines((state as Partial<PartDocumentState>).assembly);
  const drawing = drawingLines(state);
  const sections = [
    { title: "features", lines: features },
    { title: "expressions", lines: expressions },
    { title: "bodies", lines: bodies },
    { title: "components", lines: assembly.components },
    { title: "constraints", lines: assembly.constraints },
    { title: "assembly", lines: assembly.solve },
    { title: "sheet metal", lines: sheetMetalLines(state) },
    { title: "materials", lines: materialLines(state) },
    { title: "looks", lines: looksLines(state) },
    { title: "studies", lines: studyLines(state, context.results) },
    { title: "pmi", lines: pmiLines(state, context.pmi) },
    { title: "sheets", lines: drawing.sheets },
    { title: "views", lines: drawing.views },
    { title: "dimensions", lines: (context.dimensions ?? []).map((each) => ({ key: `dimension ${each.id}`, text: `${each.id} ${each.type} ${formatNumber(each.value)} "${clipped(each.text, TEXT)}" in view ${each.view}${each.state === "retained" ? " retained" : ""}` })) },
    { title: "curves", lines: curveLines(state) },
    { title: "selection", lines: selection.map((each) => ({ key: `selected ${each}`, text: each })) },
  ];
  const work = context.work ? `, the work part: component ${named(context.work.component)} of assembly ${named(context.work.assembly)}` : "";
  return { head: `${documentKind(state)} ${name}, ${state.units ?? "mm"}${state.current ? `, rolled back to feature ${state.current}` : ""}${work}`, sections };
}

export function summaryText(summary: PartSummary): string {
  const lines = [summary.head];
  for (const { title, lines: each } of summary.sections) {
    if (each.length === 0) continue;
    lines.push(`${title} (${each.length}):`, ...each.map((line) => `  ${line.text}`));
  }
  return lines.join("\n");
}

/** Lines gone (`-`), new (`+`), and changed (`-` then `+`), in the order of the summary after, gone ones first. */
export function summaryDiff(before: PartSummary, after: PartSummary): string {
  const all = (summary: PartSummary) => [{ key: "part", text: summary.head }, ...summary.sections.flatMap((section) => section.lines.map((line) => ({ key: line.key, text: `${line.key.split(" ")[0]}: ${line.text}` })))];
  const old = new Map(all(before).map((line) => [line.key, line.text]));
  const now = new Map(all(after).map((line) => [line.key, line.text]));
  const lines: string[] = [];
  for (const [key, text] of old) if (!now.has(key)) lines.push(`- ${text}`);
  for (const [key, text] of now) {
    const was = old.get(key);
    if (was === text) continue;
    if (was !== undefined) lines.push(`- ${was}`);
    lines.push(`+ ${text}`);
  }
  return lines.length === 0 ? "no change" : lines.join("\n");
}

/** Parameters that refer to other things, or say how, rather than give a design value. */
const NOT_VALUES = new Set([
  "sketch", "features", "feature", "id", "ids", "curves", "entities", "entity", "regions", "target", "tool", "tools", "bodies", "body", "occurrence", "suppressed",
  "expressionNames", "direction", "axis", "faces", "edges", "faceIds", "edgeIds", "name", "type", "layout", "spacing", "boolean", "a", "b", "c",
]);
const NUMERIC = /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i;

/** The values of a feature's parameters, each driven by a named expression or a fixed number; zeros are left out, as places at the origin. */
function countValues(value: unknown, names: readonly RegExp[], counts: { driven: number; fixed: number }, key = ""): void {
  if (NOT_VALUES.has(key)) return;
  if (typeof value === "number") {
    if (value !== 0) counts.fixed++;
  } else if (typeof value === "string") {
    if (/^p\d+$/.test(value)) counts.fixed++;
    else if (NUMERIC.test(value)) {
      if (Number(value) !== 0) counts.fixed++;
    } else if (names.some((each) => each.test(value))) counts.driven++;
    else if (/\d/.test(value) && !/[a-z_]/i.test(value.replace(/\b(sin|cos|tan|sqrt|pi|abs|min|max)\b/gi, ""))) counts.fixed++;
  } else if (Array.isArray(value)) for (const each of value) countValues(each, names, counts);
  else if (typeof value === "object" && value !== null) for (const [inner, each] of Object.entries(value)) countValues(each, names, counts, inner);
}

const REPEATS = /pattern|mirror/i;

/**
 * How parametric a part is, in one line: the values of its features driven by named expressions against fixed
 * numbers, and its patterns and mirrors. A sketch counts its dimensions, not the coordinates of its points.
 */
export function parametricLine(state: DocumentState): string | null {
  const live = state.features.filter((each) => !each.suppressed);
  if (live.length === 0) return null;
  const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const names = state.expressions.filter((each) => !/^p\d+$/.test(each.name)).map((each) => new RegExp(`(^|[^\\w.])${escaped(each.name)}($|[^\\w(])`, "i"));
  const counts = { driven: 0, fixed: 0 };
  for (const each of live) {
    const params = each.params as Record<string, unknown> | undefined;
    if (each.type === "sketch") countValues((params?.constraints as unknown[] | undefined)?.map((constraint) => (constraint as { value?: unknown }).value) ?? [], names, counts);
    else countValues(params, names, counts);
  }
  const repeats = live
    .filter((each) => REPEATS.test(each.type))
    .map((each) => {
      const params = (each.params ?? {}) as Record<string, unknown>;
      const spacing = (params.angular ?? params.direction1 ?? params.along) as { count?: unknown } | undefined;
      const layout = typeof params.layout === "string" ? ` ${params.layout}` : spacing && "direction1" in params ? " linear" : "";
      return `${each.id} ${each.type}${layout}${spacing?.count === undefined ? "" : ` count=${valueText(spacing.count) ?? "?"}`}`;
    });
  return `parametric: ${counts.driven} feature values from named expressions, ${counts.fixed} fixed numbers; ${repeats.length > 0 ? `repetitions: ${repeats.join(", ")}` : "no pattern nor mirror"}`;
}

/** The text of describe_part with the parametric line after it, when the part has a feature. */
export const withParametricLine = (text: string, state: DocumentState): string => {
  const line = parametricLine(state);
  return line ? `${text}\n${line}` : text;
};
