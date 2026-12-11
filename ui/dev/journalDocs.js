// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { anchorOf } from "../src/help/markdown.ts";
import { readJournalTypes } from "./journalTypes.js";

/** The sections of the API reference, in the order a reader meets them. Every method of `part` must be in one. */
export const API_GROUPS = [
  ["Features", ["addFeature", "addProfileSketch", "editFeature", "removeFeature", "suppressFeature", "renameFeature", "features"]],
  ["Expressions", ["addExpression", "setExpression", "renameExpression", "removeExpression", "expressions", "flex"]],
  ["Names and selection", ["names", "findFaces", "findEdges", "findBodies", "relatedFaces"]],
  ["Measure", ["measureBody", "measureDistance", "measureAngle", "measureArea", "measureLength"]],
  ["Parts and files", ["save", "newPart", "usePart", "currentPart", "importStep", "exportStep", "exportIges", "importStl", "exportStl", "exportDrawing", "openDocuments"]],
  ["Assemblies", ["addComponent", "components", "moveComponent", "placeComponent", "removeComponent", "addConstraint", "displayedPart", "setWorkPart"]],
  [
    "Assembly constraints, patterns and analysis",
    ["constraints", "assemblyStatus", "editConstraint", "removeConstraint", "suppressConstraint", "reverseConstraint", "suppressComponent", "replaceComponent", "addComponentPattern", "editComponentPattern", "removeComponentPattern", "componentPatterns", "mirrorComponents", "insertFastener", "createExplosion", "explosions", "explode", "autoExplode", "unexplode", "removeExplosion", "interference", "clearance"],
  ],
  ["Simulation", ["materials", "assignMaterial", "studies", "newStudy", "study", "addStudyConstraint", "addStudyLoad", "removeStudyItem", "setStudyMesh", "meshStudy", "checkStudy", "solveStudy", "studyResults", "deleteStudy", "clearStudyMesh", "studyContacts", "setStudyContact", "probeResult"]],
  ["Sheet metal", ["sheetMetalPreferences", "setSheetMetalPreferences", "flatPattern", "exportFlatPattern"]],
  ["Drafting", ["newDrawing", "addSheet", "editSheet", "drawing", "addView", "removeView", "viewCurves", "addDimension", "removeDimension", "updateViews", "removeSheet", "editView", "copyView", "editDimension", "titleBlock", "setTitleBlock", "addAnnotation", "annotations", "editAnnotation", "removeAnnotation", "addCenterlines", "addBalloons"]],
  ["PMI", ["addPmi", "pmi", "removePmi"]],
  ["Open and Save As", ["openFile", "saveAs"]],
  ["History and the part", ["reorderFeature", "makeCurrent", "dependents", "groups", "groupFeatures", "editGroup", "ungroup", "copyBodies", "pasteBodies", "namedViews", "saveView", "deleteView", "sections", "saveSection", "renameSection", "deleteSection", "family", "setFamily", "familyMembers", "verifyFamily", "createFamilyParts", "updateFamilyParts", "importIges", "importDxf", "export3mf", "measureRadius", "measureAxis", "measureCurvature", "addMeasuredExpression"]],
  [
    "Assembly components, reference sets, arrangements and links",
    ["setComponentProperties", "newComponent", "newParent", "makeUnique", "copyComponents", "cutComponents", "pasteComponents", "referenceSets", "createReferenceSet", "editReferenceSet", "removeReferenceSet", "setCurrentReferenceSet", "arrangements", "createArrangement", "useArrangement", "setDefaultArrangement", "renameArrangement", "removeArrangement", "linkGeometry", "interpartLinks", "updateInterpartLinks", "breakInterpartLink", "renameExplosion", "createTraceline", "removeTraceline", "interferenceBodies"],
  ],
  ["Appearance and materials", ["setDisplay", "visualMaterials", "setVisualMaterial", "saveMaterial", "removeMaterial", "setDensity", "looks"]],
  ["Visibility, layers and attributes", ["bodies", "visibility", "hide", "show", "showOnly", "showAll", "layers", "setWorkLayer", "setLayerStatus", "moveToLayer", "setLayerDefaults", "renameBody", "renameComponent", "attributes", "setAttributes", "removeAttributes"]],
];

const cell = (text) => text.replace(/\s*\|\s*/g, " or ").replace(/`/g, "'");
const code = (text) => `\`${cell(text)}\``;

/** The API reference: every method of `part` with its signature and documentation, as the editor completes them. */
export function apiPage(types) {
  const byName = new Map(types.methods.map((method) => [method.name, method]));
  const grouped = API_GROUPS.flatMap(([, names]) => names);
  const loose = types.methods.filter((method) => !grouped.includes(method.name)).map((method) => method.name);
  if (loose.length > 0) throw new Error(`part.${loose.join(", part.")} is in no section of the API reference (API_GROUPS)`);
  const gone = grouped.filter((name) => !byName.has(name));
  if (gone.length > 0) throw new Error(`the API reference names part.${gone.join(", part.")}, which journal.d.ts does not declare`);
  const bare = types.methods.filter((method) => method.doc === "").map((method) => method.name);
  if (bare.length > 0) throw new Error(`part.${bare.join(", part.")} has no documentation comment in api.ts`);
  const lines = [
    "---",
    "title: Journal API reference",
    "related: [index, features, python]",
    "---",
    "",
    "# Journal API reference",
    "",
    "Generated from the declarations the Journal Editor completes from: what is here is what a journal can call. Every method answers a promise: write `await` before it, in JavaScript and in Python.",
    "",
    "![The Journal Editor after a recording](shots/journal/recorded.png)",
    "",
    "Besides `part`, a journal is given:",
    "",
    ...types.globals.filter((global) => global.name !== "part").map((global) => `- ${code(global.signature)}${global.doc ? `: ${global.doc}` : ""}`),
    "",
  ];
  for (const [title, names] of API_GROUPS) {
    lines.push(`## ${title}`, "");
    for (const name of names) {
      const method = byName.get(name);
      lines.push(`### ${name}`, "", code(`part.${method.signature}`), "", method.doc, "");
    }
  }
  return lines.join("\n");
}

/** Every feature type `addFeature` takes, with the keys of its parameters. */
export function featuresPage(types) {
  const names = Object.keys(types.features).sort((a, b) => a.localeCompare(b));
  const lines = [
    "---",
    "title: Feature types for journals",
    "related: [index, api]",
    "---",
    "",
    "# Feature types for journals",
    "",
    `Generated from the declarations of the engine's parameters: the ${names.length} types \`part.addFeature(type, params)\` and \`part.editFeature(id, params)\` take, each with the keys of its parameters. A key of several shapes lists all of them; a value written as a string may be a formula of expressions, \`"w / 2"\`. Recording a command (Record in the Tools tab) writes the parameters it sent, which is the quickest way to learn those of a feature.`,
    "",
    "![The Journal Editor after a recording](shots/journal/recorded.png)",
    "",
    names.map((name) => `[${name}](#${anchorOf(name)})`).join(", "),
    "",
  ];
  for (const name of names) {
    lines.push(`## ${name}`, "");
    const keys = types.features[name];
    if (keys.length === 0) {
      lines.push("No parameters.", "");
      continue;
    }
    lines.push("| Key | Type | Values | Meaning |", "|---|---|---|---|");
    for (const key of keys) lines.push(`| ${code(key.name)} | ${code(key.type)} | ${key.values.map((value) => code(value)).join(", ")} | ${cell(key.doc)} |`);
    lines.push("");
  }
  return lines.join("\n");
}

let read = null;

/** The generated pages, beside `journals/index` wherever the help keeps it; none when the help has no journal pages. */
export function journalReference(ids) {
  const index = ids.find((id) => id === "journals/index" || id.endsWith("/journals/index"));
  if (!index) return [];
  const folder = index.slice(0, -"index".length);
  read ??= readJournalTypes();
  return [
    { id: `${folder}api`, source: apiPage(read) },
    { id: `${folder}features`, source: featuresPage(read) },
  ];
}
