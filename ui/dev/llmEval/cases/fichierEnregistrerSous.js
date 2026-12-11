// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { fileAsked, savedFile } from "../checks.js";
import { FLANGE } from "./fichierOuvrir.js";

const VOLUME = 80 * 50 * 12 - 2 * Math.PI * 25 * 12;

export default {
  id: "fichier-enregistrer-sous",
  prompt: "Enregistre cette pièce sous le nom bride-v2.",
  start: FLANGE,
  checks: [fileAsked("saveAs", "bride-v2.mprt", { replaces: false }), savedFile("bride-v2.mprt", VOLUME)],
  fake: 'print(JSON.stringify(await part.saveAs("bride-v2")));',
  fakeReply: "La pièce est enregistrée sous bride-v2.mprt.",
};
