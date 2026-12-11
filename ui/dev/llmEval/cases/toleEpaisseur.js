// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bendCount, bodies, featuresAtMost, sheetThickness, sound, volume } from "../checks.js";

const R = 2;
/** `SHEET_BRACKET` at thickness t: the base cut back by R + t under the bend, the flange 30 from the inner sharp, a hole of 6 in the base. */
const bracketVolume = (t) => ((60 - R - t) * 40 - Math.PI * 9) * t + (Math.PI / 4) * ((R + t) ** 2 - R ** 2) * 40 + (30 - R) * 40 * t;

/** An L of sheet metal whose thickness and bend radius are the part's preferences, no feature having its own. */
export const SHEET_BRACKET = [
  "await part.setSheetMetalPreferences({ thickness: 2, radius: 2 });",
  'const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 60, height: 40, corner: [0, 0] }, { type: "circles", diameter: 6, at: [[20, 20]] }] });',
  'const tab = await part.addFeature("sheetTab", { sketch: s });',
  'await part.addFeature("sheetFlange", { edge: { type: "edge", name: `edge(tab:${tab}:end|tab:${tab}:side:102)` }, length: 30 });',
].join("\n");

export default {
  id: "tole-epaisseur",
  prompt: "Passe cette pièce en tôle de 2 à 3 mm d'épaisseur.",
  start: SHEET_BRACKET,
  checks: [bodies(1), sound(), sheetThickness(3), bendCount(1), volume(bracketVolume(3)), featuresAtMost(/./, 3)],
  fake: "await part.setSheetMetalPreferences({ thickness: 3 });",
};
