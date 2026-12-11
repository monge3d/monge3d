// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { PLACEMENT_FORMS } from "../../macro/placement";
import { methodLines } from "../reference";
import type { ReferenceTopic } from "./index";

const METHODS = [
  "components", "addComponent", "moveComponent", "placeComponent", "removeComponent", "addConstraint", "setWorkPart", "usePart", "displayedPart", "currentPart", "newPart", "openDocuments",
  "findFaces", "constraints", "assemblyStatus", "editConstraint", "removeConstraint", "suppressConstraint", "reverseConstraint", "suppressComponent", "replaceComponent",
  "addComponentPattern", "editComponentPattern", "removeComponentPattern", "componentPatterns", "mirrorComponents", "insertFastener",
  "createExplosion", "explosions", "explode", "autoExplode", "unexplode", "removeExplosion", "interference", "clearance",
  "setComponentProperties", "newComponent", "newParent", "makeUnique", "copyComponents", "cutComponents", "pasteComponents",
  "referenceSets", "createReferenceSet", "editReferenceSet", "removeReferenceSet", "setCurrentReferenceSet",
  "arrangements", "createArrangement", "useArrangement", "setDefaultArrangement", "renameArrangement", "removeArrangement",
  "linkGeometry", "interpartLinks", "updateInterpartLinks", "breakInterpartLink", "renameExplosion", "createTraceline", "removeTraceline", "interferenceBodies",
];

export const PLATES_FACE_TO_FACE = `const assembly = await part.currentPart();
const plate = await part.newPart("plate");
await part.addExpression("t", "10", "length");
const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 60, height: 40 }] });
const pad = await part.addFeature("extrude", { sketch: s, end: "t" });
await part.usePart(assembly);
const lower = await part.addComponent(plate, "lower");
const upper = await part.addComponent(plate, "upper", { origin: [0, 0, 30] });
await part.addConstraint({ type: "fix", a: { occurrence: [lower] } });
const touch = await part.addConstraint({
  type: "touchAlign",
  orientation: "touch",
  a: { occurrence: [upper], ref: { type: "face", name: \`extrude:\${pad}:start\` } },
  b: { occurrence: [lower], ref: { type: "face", name: \`extrude:\${pad}:end\` } },
});
const placed = (await part.components()).map((each) => \`\${each.name} z \${each.matrix[14].toFixed(1)}\`);
print(\`\${touch.status}: \${placed.join(", ")}\`);
// The part of a component, edited as Make Work Part does: every component of it follows.
await part.setWorkPart(upper);
await part.setExpression("t", "12");
print(\`work part is the plate: \${(await part.currentPart()) === plate}\`);
await part.setWorkPart();`;

export const BLOCK_FULLY_CONSTRAINED = `const assembly = await part.currentPart();
const plate = await part.newPart("plate");
await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
const block = await part.newPart("block");
await part.addFeature("block", { dx: 20, dy: 20, dz: 15 });
await part.usePart(assembly);
const base = await part.addComponent(plate, "base");
const top = await part.addComponent(block, "top", { origin: [15, 5, 30] });
// The planar face of a component whose normal points along a direction, as its part names it.
const facing = async (component, normal) => {
  const found = await part.findFaces({ component, normal });
  return { occurrence: [component], ref: { type: "face", name: found.names[0] } };
};
const mm = (value) => String(Math.round(value * 100) / 100 || 0);
await part.addConstraint({ type: "fix", a: { occurrence: [base] } });
await part.addConstraint({ type: "touchAlign", orientation: "touch", a: await facing(top, [0, 0, -1]), b: await facing(base, [0, 0, 1]) });
let placed = (await part.components()).find((each) => each.id === top);
print("on the plate: " + placed.position + ", " + placed.dof + " dof");
await part.addConstraint({ type: "touchAlign", orientation: "align", a: await facing(top, [-1, 0, 0]), b: await facing(base, [-1, 0, 0]) });
// Positive is on the side the first face looks at: -10 puts the block 10 behind the front of the plate.
await part.addConstraint({ type: "distance", a: await facing(base, [0, -1, 0]), b: await facing(top, [0, -1, 0]), value: -10 });
placed = (await part.components()).find((each) => each.id === top);
const status = await part.assemblyStatus();
print(placed.position + ", " + placed.dof + " dof, at " + placed.matrix.slice(12, 15).map(mm).join(" ") + "; solved " + status.solved + ", " + status.dof + " dof left");`;

export const AXLE_IN_BORE = `const assembly = await part.currentPart();
const plate = await part.newPart("plate");
await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
await part.addFeature("cylinder", { point: [30, 20, -1], diameter: 20, height: 12, boolean: "subtract" });
const axle = await part.newPart("axle");
await part.addFeature("cylinder", { diameter: 19.6, height: 50 });
await part.addFeature("cylinder", { point: [0, 0, 50], diameter: 30, height: 5, boolean: "unite" });
await part.usePart(assembly);
const holder = await part.addComponent(plate, "holder");
const pin = await part.addComponent(axle, "pin", { origin: [10, 0, 80] });
const face = async (component, filter) => ({ occurrence: [component], ref: { type: "face", name: (await part.findFaces({ component, ...filter })).names[0] } });
const mm = (value) => String(Math.round(value * 100) / 100 || 0);
await part.addConstraint({ type: "fix", a: { occurrence: [holder] } });
// The axes of the two round faces in line: the axle's own wall, not its collar's, by its radius.
await part.addConstraint({ type: "touchAlign", orientation: "inferCenterAxis", a: await face(pin, { surface: ["cylinder"], radius: { max: 10 } }), b: await face(holder, { surface: ["cylinder"] }) });
// The underside of the collar: of the axle's faces looking down, the highest.
await part.addConstraint({ type: "touchAlign", orientation: "touch", a: await face(pin, { normal: [0, 0, -1], extreme: [0, 0, 1] }), b: await face(holder, { normal: [0, 0, 1] }) });
const placed = (await part.components()).find((each) => each.id === pin);
print("pin at " + placed.matrix.slice(12, 15).map(mm).join(" ") + ", z = 10 - 50; " + placed.dof + " dof, the turn about its axis");
const fit = await part.interference(holder, pin);
print(fit.type + ", gap " + mm(fit.distance));`;

export const BOLT_CIRCLE = `const assembly = await part.currentPart();
const flange = await part.newPart("flange");
await part.addFeature("cylinder", { diameter: 120, height: 10 });
for (const [x, y] of [[40, 0], [0, 40], [-40, 0], [0, -40]]) await part.addFeature("cylinder", { point: [x, y, -1], diameter: 9, height: 12, boolean: "subtract" });
const bolt = await part.newPart("bolt");
await part.addFeature("cylinder", { diameter: 8, height: 20 });
await part.usePart(assembly);
const disc = await part.addComponent(flange, "flange");
const seed = await part.addComponent(bolt, "bolt", { origin: [40, 0, -5] });
await part.addConstraint({ type: "fix", a: { occurrence: [disc] } });
// Four about the axis of the flange over a full turn: the count includes the seed.
await part.addComponentPattern({ seed, layout: "circular", axis: { point: [0, 0, 0], direction: [0, 0, 1] }, angular: { count: 4, span: 360, spacing: "countAndSpan" } });
const mm = (value) => String(Math.round(value * 100) / 100 || 0);
const bolts = (await part.components()).filter((each) => each.partName === "bolt");
print(bolts.length + " bolts at " + bolts.map((each) => mm(each.matrix[12]) + " " + mm(each.matrix[13])).join(", "));
// The pairs closer than 1 mm: each bolt (9 - 8) / 2 = 0.5 from the wall of its hole.
const report = await part.clearance({ clearance: 1 });
print(report.pairs.length + " pairs: " + [...new Set(report.pairs.map((each) => each.type + " " + mm(each.distance)))].join(", "));`;

export const REFERENCE_SET = `const assembly = await part.currentPart();
const unit = await part.newPart("unit");
await part.addFeature("block", { dx: 40, dy: 20, dz: 10 });
await part.addFeature("cylinder", { point: [60, 10, 0], diameter: 10, height: 10, boolean: "none" });
const bodies = (await part.names()).bodies.map((each) => each.name);
// A set belongs to a part: made while that part is current, here the first body only.
await part.createReferenceSet({ name: "base only", bodies: [bodies[0]] });
const sets = (await part.referenceSets()).sets;
print(sets.map((each) => each.name + ": " + each.bodies.length + " of " + bodies.length).join(", "));
await part.usePart(assembly);
const holder = await part.addComponent(unit, "holder");
const shown = await part.setComponentProperties(holder, { referenceSet: "base only" });
print("holder shows " + shown.referenceSet);
const back = await part.setComponentProperties(holder, { referenceSet: "entire" });
print("then " + back.referenceSet);`;

export const ARRANGEMENTS = `const assembly = await part.currentPart();
const lidPart = await part.newPart("lid");
await part.addFeature("block", { dx: 40, dy: 20, dz: 5 });
await part.usePart(assembly);
const lid = await part.addComponent(lidPart, "lid", { origin: [0, 0, 10] });
const closed = (await part.arrangements()).active;
const open = await part.createArrangement({ name: "open", from: closed });
// Individually positioned: each arrangement keeps its own place for the lid.
await part.setComponentProperties(lid, { individuallyPositioned: true });
await part.useArrangement(open);
await part.placeComponent(lid, { origin: [0, 0, 50] });
const height = async () => (await part.components())[0].matrix[14];
print("open: lid at z " + (await height()));
await part.useArrangement(closed);
print("closed: lid at z " + (await height()));
await part.renameArrangement(closed, "closed");
print((await part.arrangements()).arrangements.map((each) => each.name + (each.active ? " (in use)" : "")).join(", "));`;

export const MAKE_UNIQUE = `const assembly = await part.currentPart();
const plate = await part.newPart("plate");
await part.addFeature("block", { dx: 40, dy: 20, dz: 10 });
await part.usePart(assembly);
await part.addComponent(plate, "first");
const second = await part.addComponent(plate, "second", { origin: [60, 0, 0] });
// Both show one part: the second gets a copy of its own, then only it is drilled.
const unique = await part.makeUnique([second], { [second]: "plate-2" });
print("new part " + unique.parts[0].name);
await part.setWorkPart(second);
await part.addFeature("cylinder", { point: [20, 10, -1], diameter: 6, height: 12, boolean: "subtract" });
await part.setWorkPart();
const faces = [];
for (const each of await part.components()) {
  await part.usePart(each.doc);
  faces.push(each.name + " " + (await part.names()).faces.length + " faces");
}
await part.usePart(assembly);
print(faces.join(", "));`;

export const NEW_PARENT = `await part.addFeature("block", { dx: 40, dy: 20, dz: 10 });
// An assembly that holds this part, now the current part.
const { doc: frame, component } = await part.newParent("frame", "plate");
await part.copyComponents([component]);
// The copy 20 mm along X: it overlaps the first by 20 x 20 x 10.
const pasted = await part.pasteComponents([20, 0, 0]);
const pair = await part.interference(component, pasted.components[0].id);
print((await part.components()).length + " components, " + pair.type + " " + Math.round(pair.volume));
print((await part.interferenceBodies()).length + " body of the overlap");
// New Component: an empty part and a component of it, modelled in its own part.
const made = await part.newComponent({ name: "cover", componentName: "cover" });
await part.usePart(made.doc);
await part.addFeature("block", { dx: 40, dy: 20, dz: 2 });
await part.usePart(frame);
print((await part.components()).length + " components");`;

export const GEOMETRY_LINK = `const assembly = await part.currentPart();
const plate = await part.newPart("plate");
await part.addFeature("block", { dx: 40, dy: 20, dz: 10 });
const cover = await part.newPart("cover");
await part.usePart(assembly);
const base = await part.addComponent(plate, "base");
const lid = await part.addComponent(cover, "lid", { origin: [0, 0, 20] });
// The bodies of the base copied into the part of the lid, which then follows them.
const link = await part.linkGeometry({ kind: "body", source: { occurrence: [base] }, into: lid });
await part.usePart(cover);
const [shown] = await part.interpartLinks();
print("link " + shown.state + " from " + shown.source + ", " + Math.round((await part.measureBody()).volume) + " mm3");
await part.breakInterpartLink({ feature: link });
print("broken: " + (await part.interpartLinks())[0].state);
await part.usePart(assembly);`;

export const TRACE_LINE = `const assembly = await part.currentPart();
const plate = await part.newPart("plate");
await part.addFeature("block", { dx: 40, dy: 20, dz: 10 });
await part.usePart(assembly);
await part.addComponent(plate, "lower");
const upper = await part.addComponent(plate, "upper", { origin: [0, 0, 30] });
const view = await part.createExplosion("Exploded");
await part.explode(view, [upper], { type: "delta", delta: [0, 0, 40] });
const lines = (await part.createTraceline(view, upper)).tracelines;
await part.renameExplosion(view, "Lift");
const [named] = await part.explosions();
print(named.name + ": " + named.tracelines + " trace line");
const left = await part.removeTraceline(view, lines[0].id);
print(left.tracelines.length + " left");`;

export const AXLES_ON_A_SLANT = `const assembly = await part.currentPart();
const axle = await part.newPart("axle");
await part.addFeature("cylinder", { diameter: 10, height: 40 });
await part.usePart(assembly);
// Its own Z axis along the assembly's X; its X axis is worked out square to it.
const lying = await part.addComponent(axle, "lying", { origin: [0, 0, 20], zAxis: [1, 0, 0] });
// Turned 30 degrees about Y, through its origin.
await part.addComponent(axle, "tilted", { origin: [0, 50, 0], rotate: { axis: "Y", angle: 30 } });
// Placed again, its axis halfway between X and Y.
await part.placeComponent(lying, { origin: [0, 0, 20], zAxis: [1, 1, 0] });
const mm = (value) => String(Math.round(value * 1000) / 1000 || 0);
for (const each of await part.components()) print(each.name + " axis " + each.matrix.slice(8, 11).map(mm).join(" ") + " at " + each.matrix.slice(12, 15).map(mm).join(" "));`;

const NOTES = [
  "An assembly is a part that holds components: each places a part, by its document, at a transform. A run starts on the work part: the part of a component when one is the work part, the assembly otherwise.",
  "- Components, constraints and their solve belong to the assembly: part.setWorkPart() (or part.usePart(await part.displayedPart())) first when a component is the work part.",
  "- To change a component's part, part.setWorkPart(componentId), or a list of ids for a nested one, as Make Work Part does; or part.usePart(doc), doc from components(). Its features, faces and coordinates are then those of the part, and every component of that part changes with it; part.setWorkPart() goes back to the assembly, whose constraints solve again.",
  "- Every document open in the session is reached by its doc or its name: part.openDocuments() lists them (doc, name, part, assembly or drawing); part.usePart(\"frame\") and part.addComponent(\"frame\", \"name\") take a name, so a part made by an earlier run needs no rebuilding.",
  `- A transform from the origin of the assembly, for addComponent, placeComponent and a csysToCsys move: ${PLACEMENT_FORMS}; no matrix to work out for a component on a slant. The matrix of components() is column by column, its Z axis at 8, 9, 10, the position at 12, 13, 14.`,
  '- A constraint: { type, a, b?, name? }; a and b: { occurrence: [componentId], ref: { type: "face" | "edge" | "vertex", name } }, the name as the component\'s part names it (extrude:3:end); { occurrence: [id] } alone is the whole component.',
  "Choosing faces: findFaces({ component: id, ... }) reads a component's part where the component lies in the assembly and answers names for ref. normal: [x, y, z] keeps the planar faces looking that way; extreme: [x, y, z] the furthest along it of those found (the highest [0, 0, 1], the lowest [0, 0, -1]); inside: { min, max } those within a box; surface and radius the round ones; body one body.",
  '- fix: a only, the component stays where it is; fix one component first.',
  '- touchAlign "touch": two planar faces against each other, normals opposite (a bottom on a top); "align": coplanar, same normal (two sides flush); "inferCenterAxis": the axes of two round faces in line (a shaft in a bore), leaving the slide along it and the turn about it.',
  "- concentric: two circular edges, centres and planes together (the rim of a pin on the rim of its hole): leaves only the turn.",
  "- distance: two faces at value mm, positive on the side the first face looks at, flip for the other; angle: value in degrees between two faces or edges; parallel, perpendicular; fit: two round faces of the same radius; bond: glued as they are; center: one between two.",
  "- addConstraint solves the assembly and answers { id, status, message }: solved, redundant (removes no freedom the others leave), conflicting, lost. A component no constraint holds has 6 degrees of freedom; a touch leaves 3 (the slide in the plane, the turn about its normal), an align or a distance on a side square to it takes 2 then 1.",
  "- Degrees of freedom: components() gives each its position (fixed, fullyConstrained, partiallyConstrained, unconstrained) and dof; assemblyStatus() the whole: { solved, dof }. describe_part lists the same: a component line ends 'partiallyConstrained 3 dof', the assembly section 'solved, 0 degrees of freedom left'.",
  "- Fully constrained: fix one, then for each other a touch of its base on its support and two aligns or distances on sides square to each other, or a touch and an inferCenterAxis or a concentric for a round part, and read its dof after each.",
  "- A pattern of components follows its seed: circular about an axis, linear along one or two directions, or reference following a pattern feature of a part; its count includes the seed. A bolt in each hole: one bolt placed and constrained in one hole, then the pattern.",
  "- interference(a, b) between two components, clearance() over all: type hard (they overlap, volume), contained, touching, soft (closer than clearance mm), clear; distance is the smallest gap, 0 when they meet.",
  '- moveComponent motions: { type: "delta", delta: [dx, dy, dz] }, { type: "distance", vector: [x, y, z], distance }, { type: "angle", axis: { point: [x, y, z], direction: [x, y, z] }, angle }, { type: "pointToPoint", from, to }; a constraint holds over a move. An exploded view (createExplosion, explode) moves components in that view only.',
  "Reference sets, arrangements, new components, links (each acts on the current part, and a component by its id at that level; for a nested one, part.usePart(doc of its assembly) first):",
  '- setComponentProperties(component, { referenceSet, individuallyPositioned, arrangement, referenceOnly, nonSectioned }): referenceSet is model, entire, empty, maintain (keep the one in use) or a set of the component\'s part by name or id; arrangement the one of a subassembly\'s part it shows, null for the part\'s default. Name, colour and visibility are not set there.',
  "- Reference sets belong to a part: referenceSets(), createReferenceSet({ name, bodies, features, components }), editReferenceSet(set, { name, bodies, add: {...}, remove: {...} }), removeReferenceSet, setCurrentReferenceSet act on the current part, so part.usePart(doc of the part) first, then part.usePart(assembly) and setComponentProperties(component, { referenceSet: name }). Model (the part as built) is edited by add and remove only.",
  "- Arrangements: arrangements() gives { arrangements, active, default }; createArrangement({ name, from }) copies one; useArrangement(id or name) makes it the one in use and answers where each component lies; a component placed while individuallyPositioned keeps its place in that arrangement alone; setDefaultArrangement, renameArrangement; removeArrangement refuses the last and the one in use.",
  "- newComponent({ name, componentName, bodies, deleteOriginal, origin: 'wcs' | 'absolute', transform }): a new part and a component of it; bodies of the assembly (by name from names().bodies) move in without their history and, unless deleteOriginal is false, leave the assembly. Answers { id, doc, part }: part.usePart(doc) to model in it. newParent(name, componentName) wraps the current part in a new assembly, which becomes the current part.",
  "- makeUnique([ids], { [id]: 'new part name' }): components that share a part each get a copy that can change alone, constraints kept. copyComponents([ids]) and cutComponents([ids]) hold the components and the constraints between them for pasteComponents(offset) of the same run, which may follow a part.usePart of another assembly; a constraint that cannot come along is in dropped.",
  '- linkGeometry({ kind, source, plane?, fixed?, associative?, positionIndependent?, into? }): a WAVE link copying geometry of a component (kind body, face, curve, sketch, datum, point, mirrorBody with a plane); source { occurrence: [id], ref } as a constraint\'s a. The link is made in the current assembly (promote: true is Promote Body there), or in the part of the component `into`, which part.usePart(doc) then edits. interpartLinks() lists the links of the current part with their state (upToDate, outOfDate, broken, notLoaded, unlinked) and the part they read; updateInterpartLinks() reads them again; breakInterpartLink({ feature }) makes a geometry link a plain copy, ({ expression }) an interpart expression keep the value last read. Assembly Cut and expressions that read another part are not in the journal API.',
  "- renameExplosion(view, name); createTraceline(view, component, point?) draws a line from where the component is to where the view draws it, removeTraceline(view, id); interferenceBodies() makes bodies of the solids in common the last interference() or clearance() found.",
];

const block = (title: string, code: string) => [`example, ${title}:`, "```js", code, "```"];

export const topic: ReferenceTopic = {
  name: "assemblies",
  summary: "components of parts, their placement, constraints and degrees of freedom, patterns, interference and clearance, the work part",
  workshop: "assemblies",
  text: () =>
    [
      ...NOTES,
      "Methods:",
      ...methodLines(METHODS),
      ...block("two plates face to face, then the plate thicker", PLATES_FACE_TO_FACE),
      ...block("a block fully constrained on a plate, its faces found by their normals", BLOCK_FULLY_CONSTRAINED),
      ...block("an axle in a bore, axes in line and its collar on the plate, then their interference", AXLE_IN_BORE),
      ...block("four bolts on a bolt circle, then the clearance", BOLT_CIRCLE),
      ...block("a reference set of a part, chosen by a component", REFERENCE_SET),
      ...block("two arrangements, the lid placed for each", ARRANGEMENTS),
      ...block("components that share a part, one made unique and drilled", MAKE_UNIQUE),
      ...block("a new parent, a pasted copy, the bodies of their overlap and a new component", NEW_PARENT),
      ...block("a geometry link into another component's part, then broken", GEOMETRY_LINK),
      ...block("an exploded view renamed, with a trace line", TRACE_LINE),
      ...block("two axles on a slant, placed by their axis and by a turn, no matrix", AXLES_ON_A_SLANT),
    ].join("\n"),
  examples: [
    { title: "two plates face to face", code: PLATES_FACE_TO_FACE, printed: ["solved: lower z 0.0, upper z 10.0", "work part is the plate: true"] },
    { title: "a block fully constrained on a plate", code: BLOCK_FULLY_CONSTRAINED, printed: ["on the plate: partiallyConstrained, 3 dof", "fullyConstrained, 0 dof, at 0 10 10; solved true, 0 dof left"] },
    { title: "an axle in a bore", code: AXLE_IN_BORE, printed: ["pin at 30 20 -40, z = 10 - 50; 1 dof, the turn about its axis", "touching, gap 0"] },
    { title: "four bolts on a bolt circle", code: BOLT_CIRCLE, printed: ["4 bolts at 40 0, 0 40, -40 0, 0 -40", "4 pairs: soft 0.5"] },
    { title: "a reference set of a part, chosen by a component", code: REFERENCE_SET, printed: ["base only: 1 of 2", "holder shows base only", "then entire"] },
    { title: "two arrangements, the lid placed for each", code: ARRANGEMENTS, printed: ["open: lid at z 50", "closed: lid at z 10", "closed (in use), open"] },
    { title: "components that share a part, one made unique and drilled", code: MAKE_UNIQUE, printed: ["new part plate-2", "first 6 faces, second 7 faces"] },
    { title: "a new parent, a pasted copy, the bodies of their overlap and a new component", code: NEW_PARENT, printed: ["2 components, hard 4000", "1 body of the overlap", "3 components"] },
    { title: "a geometry link into another component's part, then broken", code: GEOMETRY_LINK, printed: ["link upToDate from plate, 8000 mm3", "broken: unlinked"] },
    { title: "an exploded view renamed, with a trace line", code: TRACE_LINE, printed: ["Lift: 1 trace line", "0 left"] },
    { title: "two axles on a slant", code: AXLES_ON_A_SLANT, printed: ["lying axis 0.707 0.707 0 at 0 0 20", "tilted axis 0.5 0 0.866 at 0 50 0"] },
  ],
};
