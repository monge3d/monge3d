// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { CONNECTING_ROD } from "../examples";
import { recipesReference } from "../reference";
import type { ReferenceTopic } from "./index";

export const topic: ReferenceTopic = {
  name: "recipes",
  summary: "a whole parametric part, feature by feature",
  text: recipesReference,
  examples: [{ title: "the connecting rod", code: CONNECTING_ROD }],
};
