// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodiesOnLayer, layerStatus, unchanged } from "../checks.js";

/** A plate 120 x 80 x 10 titled Platine and four screws of 8 through its corners, each a body titled Vis 1 to Vis 4. */
export const SCREWED_PLATE = [
  'const plate = await part.addFeature("block", { dx: 120, dy: 80, dz: 10 });',
  "const screws = [];",
  'for (const [x, y] of [[10, 10], [110, 10], [10, 70], [110, 70]]) screws.push(await part.addFeature("cylinder", { point: [x, y, -5], diameter: 8, height: 25, boolean: "none" }));',
  'for (const body of await part.bodies()) await part.renameBody(body.name, body.feature === plate ? "Platine" : `Vis ${screws.indexOf(body.feature) + 1}`);',
].join("\n");

export default {
  id: "calque-vis",
  prompt: "Range les vis sur le calque 20 et cache ce calque.",
  start: SCREWED_PLATE,
  checks: [unchanged(), bodiesOnLayer(/^Vis /, 20, 4), bodiesOnLayer(/^Platine$/, 1, 1), layerStatus(20, "invisible")],
  fake: [
    "const screws = (await part.bodies()).filter((each) => /^Vis /.test(each.title ?? '')).map((each) => each.name);",
    "await part.moveToLayer(20, screws);",
    'await part.setLayerStatus(20, "invisible");',
    "print(JSON.stringify((await part.layers()).statuses));",
  ].join("\n"),
  fakeReply: "Les quatre vis sont sur le calque 20, rendu invisible.",
};
