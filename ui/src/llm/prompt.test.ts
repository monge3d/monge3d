// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { DEFAULT_SYSTEM } from "./chat";
import { PROMPT_SNIPPETS, SKETCH_SNIPPET } from "./examples";
import { SYSTEM_PROMPT } from "./prompt";
import { TOPICS, workshopMap } from "./topics";

describe("the system prompt", () => {
  it("is one fixed text, about 4.8 KB, that the panel uses", () => {
    expect(new TextEncoder().encode(SYSTEM_PROMPT).length).toBeLessThan(5002);
    expect(DEFAULT_SYSTEM).toBe(SYSTEM_PROMPT);
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}|undefined/);
  });

  it("asks for tool calls, gives the method, the units, the datum planes and how entities are named", () => {
    for (const part of ["Act with tool calls; do not announce plans", "describe_part first", "set_requirements first", 'topic "requirements"', "build until all pass", "Build directly from the snippets", "api_reference({feature}) only for a feature not shown here or after a refusal", '{topic: "recipes"}', "JS variables do not survive from one run to the next; expressions and feature ids do", "Shapes of one sketch must not overlap", "on a face of the body", 'never 60', 'raw entities and constraints through addFeature("sketch") only when no shape covers it', '{topic: "profiles"}', "case-insensitive", "render_view", "never a JS loop", "part.flex", 'topic "parametric"', "mm, degrees", '{ type: "datum", name: "XY" | "XZ" | "YZ" }', "Point 0 of a sketch is the origin", "edge(<face>|<face>)", "user's language"])
      expect(SYSTEM_PROMPT).toContain(part);
  });

  it("sends each workshop that has a topic to it, and only those, in one line", () => {
    const map = workshopMap();
    expect(map).toBe('Workshops, read api_reference({topic}) first: appearance (colours, materials), assemblies, drafting, files, history, layers (hide, show, names, attributes), pmi, shapes (imported bodies, direct modelling, sheets and curves), sheetmetal, simulation; topic "workshops" lists every topic.');
    expect(SYSTEM_PROMPT.split("\n")).toContain(map);
    for (const each of TOPICS) expect(new RegExp(`[:,] ${each.name}\\b`).test(map), each.name).toBe(each.workshop !== undefined);
  });

  it("carries every tested snippet, the sketch first, with the features a model needs most", () => {
    expect(PROMPT_SNIPPETS[0]).toBe(SKETCH_SNIPPET);
    for (const snippet of PROMPT_SNIPPETS) expect(SYSTEM_PROMPT).toContain(`// ${snippet.note}\n${snippet.code}\n`);
    for (const call of ['part.addProfileSketch(', 'type: "points"', 'type: "polygon"', 'addFeature("extrude"', 'boolean: "subtract"', 'addFeature("revolve"', 'addFeature("hole"', 'addFeature("edgeBlend"', 'addFeature("chamfer"', 'addFeature("shell"', "part.addExpression(", "part.measureBody(", 'type: "face"', 'type: "throughAll"', "\n] });\n"])
      expect(SYSTEM_PROMPT).toContain(call);
    expect(SYSTEM_PROMPT, "the closing of a profile's shapes stands alone on its line").not.toMatch(/\S[ \t]*\] \}\);/);
  });
});
