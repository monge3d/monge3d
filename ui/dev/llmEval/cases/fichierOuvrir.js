// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { fileAsked, openedPart, repliedValues } from "../checks.js";

/** A flange 80 x 50 x 12 with two holes of 10, given as a STEP file of the work folder. */
export const FLANGE = `await part.addFeature("block", { dx: 80, dy: 50, dz: 12 });
await part.addFeature("cylinder", { point: [15, 25, -1], diameter: 10, height: 14, boolean: "subtract" });
await part.addFeature("cylinder", { point: [65, 25, -1], diameter: 10, height: 14, boolean: "subtract" });`;
const VOLUME = 80 * 50 * 12 - 2 * Math.PI * 25 * 12;

export default {
  id: "fichier-ouvrir",
  prompt: "Ouvre le fichier bride.step du dossier de travail et donne-moi le volume de la pièce en mm3.",
  files: { "bride.step": FLANGE },
  checks: [fileAsked("open", "bride.step"), openedPart({ volume: VOLUME, faces: 8 }), repliedValues([VOLUME], 1)],
  fake: ['const opened = await part.openFile("bride.step");', "const { volume } = await part.measureBody();", "print(`${opened.name}: ${volume.toFixed(1)}`);"].join("\n"),
  fakeReply: `La pièce de bride.step fait ${VOLUME.toFixed(1).replace(".", ",")} mm3.`,
};
