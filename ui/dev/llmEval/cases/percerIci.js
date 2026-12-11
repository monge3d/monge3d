// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, holes, holesAt, kept, sound, volume } from "../checks.js";

/** Block 100 x 60 x 10, a hole 8 through at the centre of its top: V = 100 60 10 - pi/4 8^2 10. */
const drilled = 100 * 60 * 10 - (Math.PI / 4) * 8 ** 2 * 10;

export default {
  id: "percer-ici",
  prompt: "Perce ici un trou débouchant Ø8, au centre de la face.",
  start: 'await part.addFeature("block", { dx: 100, dy: 60, dz: 10 });',
  selection: async (api) => (await api.names()).faces.filter((name) => name === "box:1:zmax"),
  checks: [bodies(1), sound(), volume(drilled), holes(1, [7.9, 8.1]), holesAt([[50, 30]], [7.9, 8.1]), kept()],
  fake: [
    'const p = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "points", at: [[50, 30]] }] });',
    'await part.addFeature("hole", { sketch: p, diameter: 8, depthLimit: "throughBody" });',
  ].join("\n"),
};
