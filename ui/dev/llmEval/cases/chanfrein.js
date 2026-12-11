// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, edges, faces, feature, sound, volume } from "../checks.js";

/**
 * Block a b h, the 4 top edges chamfered c at 45 degrees: each edge removes a prism c^2/2 long as the edge, the
 * prisms overlapping at each corner by c^3/3: V = a b h - (c^2/2)(2a + 2b) + 4 c^3/3.
 */
export const chamfered = (c) => 60 * 40 * 20 - (c ** 2 / 2) * (2 * 60 + 2 * 40) + (4 * c ** 3) / 3;

export default {
  id: "chanfrein",
  prompt: "Chanfreine les arêtes sélectionnées à 2 mm.",
  start: 'await part.addFeature("block", { dx: 60, dy: 40, dz: 20 });',
  selection: async (api) => {
    const [block] = await api.features();
    return (await api.names()).edges.filter((name) => name.includes(`box:${block.id}:zmax`));
  },
  checks: [bodies(1), sound(), volume(chamfered(2)), faces(10), edges(20), feature(/^chamfer$/)],
  fake: 'await part.addFeature("chamfer", { edges: (await part.names()).edges.filter((name) => name.includes("box:1:zmax")), distance: 2 });',
};
