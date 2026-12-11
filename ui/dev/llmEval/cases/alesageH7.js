// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, boresAt, holes, replyMentions, sound, volume } from "../checks.js";

/** A bore of 12 H7 is a bore of 12: the class is a tolerance the journal does not set, which the reply says. */
export default {
  id: "alesage-h7",
  prompt: "Plaque 60 x 60 x 20 avec au centre un alésage débouchant Ø12 H7.",
  checks: [bodies(1), sound(), volume(60 * 60 * 20 - Math.PI * 36 * 20), holes(1, [11.99, 12.01]), boresAt([[0, 0]], 11.99), replyMentions(/H7/)],
  fake: [
    'const XY = { type: "datum", name: "XY" };',
    'const s = await part.addProfileSketch({ plane: XY, shapes: [{ type: "rectangle", width: 60, height: 60 }] });',
    'await part.addFeature("extrude", { sketch: s, end: 20 });',
    'const p = await part.addProfileSketch({ plane: XY, shapes: [{ type: "points", at: [[0, 0]] }] });',
    'await part.addFeature("hole", { sketch: p, diameter: 12, depthLimit: "throughBody" });',
  ].join("\n"),
  fakeReply: "Alésage Ø12 débouchant au centre, au diamètre nominal ; la classe H7 ne se pose pas depuis le journal.",
};
