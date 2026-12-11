// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, cornerChamfers, extents, faces, holeFeature, sound, threadedHolesAt, volumeOf } from "../checks.js";

/**
 * The maintainer's request as she typed it. Read as: tapped holes M6 through, their centres on the corners of a 30 x 30
 * square centred on the plate (±15 ±15 from its middle: "à 30 x 30" gives the spacing of the centres), and the four
 * edges along the thickness chamfered 2. The thickness is the model's choice. Plate a b t, its corners losing a prism
 * of 2 x 2 / 2 each, four tap drills d of the engine's table: V = (a b - 4 * 2) t - 4 pi/4 d^2 t.
 */
const plate = ({ sizes: [a, b, t], tapDrills: [d] }) => (a * b - 4 * 2) * t - 4 * (Math.PI / 4) * d ** 2 * t;

export default {
  id: "plaque-m6",
  prompt: "fais une plaque 100 x 80 avec 4 perçages M6 centrés à 30x30 et chanfreins 2mm sur les 4 coins",
  checks: [
    bodies(1),
    sound(),
    extents([[1, 40], [79.9, 80.1], [99.9, 100.1]]),
    holeFeature({ type: "threaded", size: "M6" }),
    threadedHolesAt("M6", [[-15, -15], [15, -15], [15, 15], [-15, 15]]),
    cornerChamfers(2),
    volumeOf("the plate less its corners and four tap drills", plate),
    faces(14),
  ],
  fake: [
    'const XY = { type: "datum", name: "XY" };',
    'const s = await part.addProfileSketch({ plane: XY, shapes: [{ type: "rectangle", width: 100, height: 80 }] });',
    'await part.addFeature("extrude", { sketch: s, end: 10 });',
    'await part.addFeature("chamfer", { edges: (await part.findEdges({ direction: "thickness" })).names, distance: 2 });',
    'const p = await part.addProfileSketch({ plane: XY, shapes: [{ type: "points", at: [[-15, -15], [15, -15], [15, 15], [-15, 15]] }] });',
    'await part.addFeature("hole", { sketch: p, type: "threaded", size: "M6", depthLimit: "throughBody" });',
  ].join("\n"),
};
