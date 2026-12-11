// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { shapesReference } from "../shapesTopic";
import type { ReferenceTopic } from "./index";

// Its examples start from a body imported without history: `ui/dev/llmShapeExamples.test.js` runs and pins them.
export const topic: ReferenceTopic = {
  name: "shapes",
  summary: "bodies without history, finding their faces, direct modelling, sheets and curves",
  workshop: "imported bodies, direct modelling, sheets and curves",
  text: shapesReference,
  examples: [],
};
