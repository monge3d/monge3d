// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { REQUIREMENT_FORMS } from "../requirements";
import type { ReferenceTopic, TopicExample } from "./index";

/** "a plate 100 x 80 with 4 M6 holes centred 30 x 30 and 2 mm chamfers on the 4 corners", as checks. */
export const PLATE_REQUIREMENTS = [
  { solids: 1 },
  { valid: true },
  { box: [100, 80, null] },
  { holes: { count: 4, thread: "M6", at: [[-15, -15], [15, -15], [15, 15], [-15, 15]] } },
  { chamfer: { edges: "thickness", distance: 2 } },
];

/** The request read wrongly: plain holes of 6, the rim of the top chamfered in place of the corners. */
export const PLATE_WRONG = `const XY = { type: "datum", name: "XY" };
const s = await part.addProfileSketch({ plane: XY, shapes: [{ type: "rectangle", width: 100, height: 80 }] });
const plate = await part.addFeature("extrude", { sketch: s, end: 10 });
await part.addFeature("chamfer", { edges: (await part.findEdges({ faces: [\`extrude:\${plate}:end\`] })).names, distance: 2 });
const p = await part.addProfileSketch({ plane: XY, shapes: [{ type: "points", at: [[-15, -15], [15, -15], [15, 15], [-15, 15]] }] });
await part.addFeature("hole", { sketch: p, diameter: 6, depthLimit: "throughBody" });`;

/** The verdict run_journal ends with after PLATE_WRONG. */
export const PLATE_WRONG_VERDICT = "requirements: 3/5 pass; holes: 4 found but plain, wanted 4 M6 tapped; chamfer: no 45 degree face along the diagonals of XY";

/** The same plate read right: the edges along the thickness chamfered, the holes tapped M6. */
export const PLATE_RIGHT = `const XY = { type: "datum", name: "XY" };
const s = await part.addProfileSketch({ plane: XY, shapes: [{ type: "rectangle", width: 100, height: 80 }] });
await part.addFeature("extrude", { sketch: s, end: 10 });
await part.addFeature("chamfer", { edges: (await part.findEdges({ direction: "thickness" })).names, distance: 2 });
const p = await part.addProfileSketch({ plane: XY, shapes: [{ type: "points", at: [[-15, -15], [15, -15], [15, 15], [-15, 15]] }] });
await part.addFeature("hole", { sketch: p, type: "threaded", size: "M6", depthLimit: "throughBody" });`;

export const PLATE_RIGHT_VERDICT = "requirements: 5/5 pass";

const EXAMPLES: readonly TopicExample[] = [
  { title: "the plate read wrongly", code: PLATE_WRONG },
  { title: "the plate read right", code: PLATE_RIGHT },
];

const text = (): string =>
  [
    "Requirements are the request written as checks before building: Monge3D runs them after every run_journal and ends its answer with one line, which pass and what the part has instead.",
    "- set_requirements({ checks: [...] }) first, one object of one key per requirement, its values read off the request (sizes, counts, places, threads), none computed; it replaces the list, [] clears it. check_requirements() reads each one again.",
    "- Then build until the line says they all pass; a failure says what was found (\"4 found but plain, wanted 4 M6 tapped\"): change the journal, not the requirement. Leave out what the request leaves free (null in box).",
    "- Places of holes are [x, y] along Z from the middle of the part's box, or from the origin with from: \"origin\". Volume and mass take a tolerance, \"1%\" relative or a number. Placed, clearance, solved and dof read the assembly displayed.",
    "Forms:",
    ...REQUIREMENT_FORMS.map((each) => `- ${each}`),
    `"fais une plaque 100 x 80 avec 4 perçages M6 centrés à 30x30 et chanfreins 2mm sur les 4 coins":`,
    `set_requirements({ checks: ${JSON.stringify(PLATE_REQUIREMENTS)} })`,
    ...EXAMPLES.flatMap((each, at) => [`${each.title}:`, "```js", each.code, "```", `run_journal ends: ${at === 0 ? PLATE_WRONG_VERDICT : PLATE_RIGHT_VERDICT}`]),
  ].join("\n");

export const topic: ReferenceTopic = {
  name: "requirements",
  summary: "the request as checks set before building, run after every run_journal: holes, chamfers, box, volume, follows, placed, clearance",
  text,
  examples: EXAMPLES,
};
