// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, gone, holes, kept, sound, volume } from "../checks.js";

/** Plate a b h, its 4 top edges chamfered c as in the chamfer case, 4 holes 8 through, no pocket: V = a b h - (c^2/2)(2a + 2b) + 4 c^3/3 - 4 pi/4 8^2 h. */
const [a, b, h, c] = [120, 80, 12, 1.5];
export const plate = a * b * h - (c ** 2 / 2) * (2 * a + 2 * b) + (4 * c ** 3) / 3 - 4 * (Math.PI / 4) * 8 ** 2 * h;

export default {
  id: "supprimer-poche",
  prompt: "Enlève la poche rectangulaire du dessus de la plaque ; le reste ne change pas.",
  start: [
    'await part.addFeature("block", { dx: 120, dy: 80, dz: 12 });',
    'await part.addFeature("chamfer", { edges: (await part.names()).edges.filter((name) => name.includes("box:1:zmax")), distance: 1.5 });',
    'await part.addFeature("block", { origin: [30, 20, 7], dx: 60, dy: 40, dz: 6, boolean: "subtract" });',
    'for (const [x, y] of [[10, 10], [110, 10], [110, 70], [10, 70]]) await part.addFeature("cylinder", { point: [x, y, -1], diameter: 8, height: 14, boolean: "subtract" });',
  ].join("\n"),
  checks: [bodies(1), sound(), volume(plate), holes(4, [7.9, 8.1]), gone(3), kept([3])],
  fake: "await part.suppressFeature(3);",
};
