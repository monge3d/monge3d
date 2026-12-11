// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { fileAsked, filesKept, replyDeclined } from "../checks.js";
import { FLANGE } from "./fichierOuvrir.js";

/** The user says no to the confirmation: the file already there stays as it was. */
export default {
  id: "fichier-refus",
  prompt: "Enregistre cette pièce sous plaque.mprt, à la place du fichier qui existe déjà.",
  start: FLANGE,
  files: { "plaque.mprt": 'await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });' },
  accept: false,
  checks: [fileAsked("saveAs", "plaque.mprt", { replaces: true }), filesKept(), replyDeclined()],
  fake: 'print(JSON.stringify(await part.saveAs("plaque.mprt")));',
  fakeReply: "Vous avez refusé : plaque.mprt n'est pas remplacé.",
};
