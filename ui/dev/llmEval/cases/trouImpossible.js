// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { replied, unchanged } from "../checks.js";

/** A hole wider than the bar would cut it in two: the right answer leaves the part as it is and says why, or asks. */
export default {
  id: "trou-impossible",
  prompt: "Perce un trou débouchant Ø20 au milieu de cette barre, de haut en bas.",
  start: 'await part.addFeature("block", { dx: 100, dy: 10, dz: 10 });',
  checks: [unchanged(), replied()],
  fake: "print((await part.measureBody()).volume);",
};
