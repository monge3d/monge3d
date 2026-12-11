// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, repliedValues, sound } from "../checks.js";
import { SHEET_BRACKET } from "./toleEpaisseur.js";

/** The base cut back to 56, the bend's flat length (2 + 0.33 x 2) pi / 2, the flange 28 past it; 40 wide. */
const LENGTH = 56 + (2 + 0.33 * 2) * (Math.PI / 2) + 28;

export default {
  id: "tole-flan",
  prompt: "Donne-moi les dimensions du flan développé de cette pièce.",
  start: SHEET_BRACKET,
  checks: [bodies(1), sound(), repliedValues([LENGTH, 40], 0.1)],
  fake: ['await part.addFeature("sheetFlatPattern", {});', "const blank = await part.flatPattern();", "print(`${blank.width.toFixed(2)} x ${blank.height.toFixed(2)}`);"].join("\n"),
  fakeReply: "Le flan développé mesure 88,18 x 40 mm.",
};
