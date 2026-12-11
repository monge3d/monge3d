// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import help from "virtual:monge3d-help";
import types from "virtual:monge3d-journal-types";

import type { Block, Inline } from "../help/markdown";
import type { HelpPage } from "../help/search";
import type { JournalTypes } from "../macro/complete";
import { closest } from "./checks";
import { CONNECTING_ROD, FEATURE_EXAMPLES, PROFILE_BRACKET, PROFILE_PLATE } from "./examples";
import { resolveMethod } from "./hints";
import { SHAPE_EXAMPLES, SHAPE_NOTES } from "./shapeExamples";
import { elsewhereLine, resolveFeature } from "./synonyms";

/** The pages of the help a model reads after the methods. */
export const HELP_PAGES: readonly string[] = ["journals/index", "journals/python", "journals/examples"];

const inlineText = (nodes: Inline[]): string =>
  nodes
    .map((node) => {
      if (node.t === "text") return node.v;
      if (node.t === "code") return `\`${node.v}\``;
      if (node.t === "image") return "";
      return inlineText(node.c);
    })
    .join("");

const blockText = (block: Block): string => {
  if (block.t === "heading") return `${"#".repeat(block.level)} ${inlineText(block.c)}`;
  if (block.t === "para") return inlineText(block.c).trim();
  if (block.t === "list") return block.items.map((item, at) => `${block.ordered ? `${at + 1}.` : "-"} ${inlineText(item)}`).join("\n");
  if (block.t === "table") return [block.head, ...block.rows].map((row) => row.map(inlineText).join(" | ")).join("\n");
  return `\`\`\`${block.lang}\n${block.text}\n\`\`\``;
};

export const pageText = (page: HelpPage): string => page.blocks.map(blockText).filter((each) => each !== "").join("\n\n");

const journalPages = (): HelpPage[] => HELP_PAGES.map((id) => help.pages.find((page) => page.id === id)).filter((page): page is HelpPage => page !== undefined);

const UNITS = "Lengths in mm, angles in degrees; a Value is a number or the formula of an expression as a string (\"L / 2\"); expression names are case-insensitive, D1 and d1 collide.";

const CANONICAL = "These names are the ones the part keeps; a name another feature gives the same thing (origin for point, body for target, direction for axis) is read as the one listed here.";

const SKETCH_NOTES = [
  "Sketch entities and constraints share one id space, whole numbers above 0. Point 0 is the fixed origin; lines 4294967294 and 4294967295 are the sketch's X and Y axes. Coordinates are in the plane's frame.",
  "- point { id, type: \"point\", x, y }; line { id, type: \"line\", p1, p2 } (point ids; lines sharing a point are joined); circle { id, type: \"circle\", center, radius }; arc { id, type: \"arc\", center, p1, p2 }, counter-clockwise from p1 to p2.",
  "- constraint { id, type, refs, value? }: coincident [point, point]; horizontal, vertical [line]; parallel, perpendicular, equal [line, line]; tangent [curve, curve]; concentric, equalRadius [round, round]; pointOnLine [point, line]; pointOnCircle [point, round]; midpoint [point, line]; horizontalAlignment, verticalAlignment [point, point] (same y, same x); fixed [point].",
  "- dimension, with value: distance [point, point]; length [line]; hdistance, vdistance [p, q] (x or y of p minus that of q); radius, diameter [round]; angle [line, line].",
  "- Faces an extrude makes of it: extrude:<feature>:start, :end, :side:<curve id>; a hole or extrude takes the sketch by its feature id.",
];

const NOTES: Record<string, readonly string[]> = { sketch: SKETCH_NOTES, ...SHAPE_NOTES };

const PROFILE_HINT = 'A sketch of rectangles, circles, slots, polygons or hole points is simpler with part.addProfileSketch, fully constrained and dimensioned from its values: api_reference({topic: "profiles"}).';

const keyLine = (key: JournalTypes["features"][string][number]) =>
  `- ${key.name}${key.optional ? "?" : ""}: ${key.type}${key.values.length > 1 && !key.type.includes('"') ? ` (${key.values.join(", ")})` : ""}${key.doc ? `. ${key.doc}` : ""}`;

/** The named types `roots` reach, each once, nearest first. */
function namedLines(roots: readonly string[], from: JournalTypes): string[] {
  const named = from.named ?? {};
  const seen = new Set<string>();
  const queue = [...roots];
  const lines: string[] = [];
  while (queue.length > 0) {
    const name = queue.shift() as string;
    const type = named[name];
    if (seen.has(name) || !type) continue;
    seen.add(name);
    if (type.feature) {
      lines.push(`- ${name}: the parameters of feature ${type.feature}, given by api_reference({feature: "${type.feature}"})`);
      continue;
    }
    const objects = type.forms.filter((form) => form.startsWith("{"));
    const others = type.forms.filter((form) => !form.startsWith("{"));
    const head = `- ${name}${type.doc ? ` (${type.doc})` : ""}:`;
    if (objects.length === 0) lines.push(`${head} ${others.join(" | ")}`);
    else {
      lines.push(objects.length + others.length > 1 ? `${head} one of` : head);
      for (const form of [...others, ...objects]) lines.push(`  ${form}`);
      if (type.common.length > 0) lines.push(`  each also: { ${type.common.join("; ")} }`);
    }
    queue.push(...type.refs);
  }
  return lines;
}

/**
 * What api_reference answers for one feature type, named as the journal names it or as another
 * program does: its keys (? marks the optional ones), the types they name expanded, notes and examples.
 */
export function featureReference(given: string, from: JournalTypes = types): string {
  const all = Object.keys(from.features);
  const resolved = resolveFeature(given, all);
  if (!resolved) throw new Error(`no feature type ${given}; nearest: ${closest(given, all).join(", ")}; all types: ${[...all].sort().join(", ")}`);
  const { feature } = resolved;
  const keys = from.features[feature] ?? [];
  const where = namedLines(
    keys.flatMap((key) => key.refs ?? []),
    from,
  );
  const examples = [...FEATURE_EXAMPLES.filter((each) => each.feature === feature), ...SHAPE_EXAMPLES.filter((each) => each.feature === feature || each.also?.includes(feature))];
  const elsewhere = elsewhereLine(feature);
  return [
    ...(resolved.line ? [`${resolved.line}.`] : []),
    ...(elsewhere ? [`${elsewhere}.`] : []),
    `parameters of addFeature("${feature}", {...}):`,
    ...keys.map(keyLine),
    UNITS,
    CANONICAL,
    ...(where.length > 0 ? ["where:", ...where] : []),
    ...(NOTES[feature] ?? []),
    ...(feature === "sketch" ? [PROFILE_HINT] : []),
    ...examples.flatMap((each) => [`example, ${each.title}${"start" in each ? " (the part holds a body imported from STEP, feature 1, its faces imported:1#<rank>)" : ""}:`, "```js", each.code, "```"]),
  ].join("\n");
}

const DATUM_GLOBALS_LINE = 'XY, XZ, YZ (run_journal only): the datum planes, { type: "datum", name: "XY" } and so on, for a plane: `plane: XY`.';

/** The methods of `part`, each with its signature and documentation. */
export const partReference = (from: JournalTypes = types): string =>
  ["Methods of part (every one answers a promise):", ...from.methods.map((each) => `- part.${each.signature}${each.doc ? `: ${each.doc}` : ""}`), DATUM_GLOBALS_LINE].join("\n");

/** The signature and documentation of each method of `part` named, for a topic; a name the API lacks throws, so that a topic cannot go stale. */
export function methodLines(names: readonly string[], from: JournalTypes = types): string[] {
  return names.map((name) => {
    const method = from.methods.find((each) => each.name === name);
    if (!method) throw new Error(`part.${name} is not declared`);
    return `- part.${method.signature}${method.doc ? `: ${method.doc}` : ""}`;
  });
}

/** For a method of `part` named as the journal names it or as another API does: its signature, documentation and the types it uses; null for another name. */
export function methodReference(given: string, from: JournalTypes = types): string | null {
  const resolved = resolveMethod(given, from.methods.map((each) => each.name));
  if (!resolved || resolved.methods.length === 0) return resolved?.line ? `${resolved.line}.` : null;
  const methods = resolved.methods.map((name) => from.methods.find((each) => each.name === name)).filter((each): each is NonNullable<typeof each> => each !== undefined);
  const where = namedLines(
    methods.flatMap((each) => each.refs ?? []),
    from,
  );
  return [
    ...(resolved.line ? [`${resolved.line}.`] : []),
    ...methods.map((each) => `part.${each.signature}${each.doc ? `: ${each.doc}` : ""}`),
    ...(methods.some((each) => each.name === "addFeature") ? ["api_reference({feature: <a feature type>}) gives the parameters of one."] : []),
    ...(where.length > 0 ? ["where:", ...where] : []),
  ].join("\n");
}

/** What api_reference answers given `feature`: the methods of part for "part", a method of part, else a feature type. */
export function namedReference(given: string, from: JournalTypes = types): string {
  if (given.trim().toLowerCase() === "part") return partReference(from);
  const all = Object.keys(from.features);
  if (resolveFeature(given, all)) return featureReference(given, from);
  const method = methodReference(given, from);
  if (method) return method;
  throw new Error(`no feature type or method of part ${given}; nearest feature types: ${closest(given, all).join(", ")}; api_reference({feature: "part"}) lists the methods of part; all types: ${[...all].sort().join(", ")}`);
}

/** A whole part built step by step, then what to do next with it. */
export const recipesReference = (): string =>
  [
    "A complete parametric part. Run it one feature at a time with run_journal, checking each change; the ids come from addFeature.",
    "```js",
    CONNECTING_ROD,
    "```",
    `Examples of single features: api_reference({feature}) for ${[...new Set(FEATURE_EXAMPLES.map((each) => each.feature))].join(", ")}.`,
  ].join("\n");

/**
 * The reference a model drives the part with, made from what the Journal Editor completes from:
 * the methods of `part` with their documentation, the feature types, then the journal help pages.
 */
export function apiReference(feature?: string, from: JournalTypes = types, pages: readonly HelpPage[] = journalPages()): string {
  if (feature !== undefined) return namedReference(feature, from);
  return [
    "Globals of a journal:",
    ...from.globals.map((each) => `- ${each.signature}${each.doc ? `: ${each.doc}` : ""}`),
    "",
    partReference(from),
    "",
    `Feature types of addFeature (api_reference with a feature gives its parameters, the types they use and an example): ${Object.keys(from.features).sort().join(", ")}`,
    'api_reference({topic: "recipes"}) gives a whole parametric part.',
    PROFILE_HINT,
    UNITS,
    "",
    ...pages.map(pageText),
  ].join("\n");
}

// part.addProfileSketch: a sketch said as shapes and sizes, the constraints written by Monge3D.

const PROFILE_HOLDS = [
  "What holds each shape (coordinates from the sketch origin, in the plane's frame):",
  "- rectangle: sides horizontal and vertical; width and height as horizontal and vertical dimensions between corners; center (the origin by default) at the midpoint of a construction diagonal, or corner (the lower left one) placed instead.",
  "- circle: its diameter; its centre (the origin by default) placed. circles: the first one's diameter, the others an equal radius; each centre placed.",
  "- slot: two lines tangent to two arcs of equal radius, width / 2; length is between the arc centres (overall length = length + width), on a construction line whose midpoint is center (the origin by default); angle in degrees from X (0 by default): 0 holds it horizontal, 90 vertical, any other an angle dimension.",
  "- polygon: straight sides through the points in order; a side whose ends share y is held horizontal, x vertical; then the x and y of the vertices are dimensioned from the origin, once for vertices joined by such sides (the first one's value). Lengths of sloped sides and angles are not dimensions: the vertices are.",
  "- points: each point placed; a hole drills at them.",
  "A point is placed by its x and y as horizontal and vertical distances from the origin; a coordinate given as the number 0 is an alignment with the origin, [0, 0] the origin itself.",
  "A formula must name expressions of the part: it is evaluated once to start the curves near their solution, then kept as the dimension's formula, so setExpression moves the sketch.",
  "Shapes inside another make holes in the region an extrude takes. Shapes must not cross or touch: shapes that overlap (two bosses and the web between them) are one sketch each, each extruded with boolean \"unite\" onto the first.",
  "Curve ids, known before the sketch exists: the n-th shape (1 for the first) has the curves 100n + 1, 100n + 2, ... in order: a rectangle's bottom, right, top and left sides; a polygon's side from its k-th point to the next (k from 1, the last back to the first) is 100n + k; a slot's bottom line, right arc, top line and left arc; circles in their order.",
  "Faces of an extrude of it: extrude:<feature>:start, :end, and the face swept by curve c is extrude:<feature>:side:c. The edge along the sweep where sides c1 and c2 meet is edge(extrude:<feature>:side:c1|extrude:<feature>:side:c2), the edge of side c on the end face edge(extrude:<feature>:end|extrude:<feature>:side:c), the two faces sorted.",
];

/** What api_reference answers for the topic `profiles`: addProfileSketch, its types, what it constrains and an example. */
export function profilesReference(from: JournalTypes = types): string {
  const method = from.methods.find((each) => each.name === "addProfileSketch");
  if (!method) throw new Error("part.addProfileSketch is not declared");
  const where = namedLines(method.refs ?? [], from);
  return [
    `part.${method.signature}: ${method.doc}`,
    UNITS,
    ...(where.length > 0 ? ["where:", ...where] : []),
    ...PROFILE_HOLDS,
    "example, a plate with two holes and a slot, every size an expression or a formula:",
    "```js",
    PROFILE_PLATE,
    "```",
    "example, an L bracket rounded at its inner corner, the polygon's 4th point, where sides 103 and 104 meet:",
    "```js",
    PROFILE_BRACKET,
    "```",
  ].join("\n");
}
