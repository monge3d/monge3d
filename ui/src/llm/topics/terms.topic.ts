// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { lexiconText } from "../lexicon";
import type { ReferenceTopic } from "./index";

// The panel adds the terms a request calls for to the request itself; this topic gives them all, to a client of the MCP server.
export const topic: ReferenceTopic = {
  name: "terms",
  summary: "workshop terms: tapped and clearance holes by designation, corners, chamfer and fillet, counterbore, countersink, through and blind, fits, hole patterns",
  text: () => lexiconText(),
  examples: [],
};
