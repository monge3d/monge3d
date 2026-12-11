// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe as suite, expect, it } from "vitest";

import type { Feature } from "../engine/types";
import { COMMANDS, commandFor } from "./features";
import { describe, loadState, newState, type CommandState, type Context, type Picked } from "./model";

const inAssembly: Context["inAssembly"] = { work: [], locate: () => null };
const context: Context = { features: [], names: null, bodies: [], expressions: {}, hasSolid: true, inAssembly };
const body = (occurrence: number[], name?: string): Picked => ({ kind: "componentBody", occurrence, ...(name ? { body: name } : {}), label: "Body" });

function made(kind: string, picks: Record<string, Picked[]>, where = context, editing: number | null = null) {
  const def = COMMANDS[kind]!;
  const base = newState(def, where);
  const state: CommandState = { ...base, editing, picks };
  return describe(def, state, where);
}

suite("Promote Body and Assembly Cut", () => {
  it("promotes the bodies picked, one source for each component", () => {
    expect(made("promoteBody", { bodies: [body([1], "1"), body([1], "2"), body([3])] })).toEqual({
      type: "waveLink",
      params: { kind: "body", promote: true, source: [{ occurrence: [1], ref: ["1", "2"] }, { occurrence: [3] }] },
    });
    expect(made("promoteBody", { bodies: [body([1], "1"), body([1])] })).toEqual({ type: "waveLink", params: { kind: "body", promote: true, source: [{ occurrence: [1] }] } });
    expect(made("promoteBody", { bodies: [body([1]), body([2])] }, context, 4)).toEqual({ error: "A promoted body copies bodies of one component: select bodies of one component" });
    expect(made("promoteBody", {}, context, 4)).toEqual({ type: "waveLink", params: { kind: "body", promote: true } });
    expect(made("promoteBody", { bodies: [body([1])] }, { ...context, inAssembly: undefined })).toEqual({ error: expect.stringContaining("these features belong to the assembly") });
  });

  it("cuts targets with tools, bodies of components or of the assembly, and reloads what it stored", () => {
    const own: Picked = { kind: "body", name: "1" };
    expect(made("assemblyCut", { targets: [body([1]), own], tools: [body([3], "1")] })).toEqual({
      type: "assemblyCut",
      params: { targets: ["1", { occurrence: [1] }], tools: [{ occurrence: [3], ref: "1" }] },
    });
    expect(made("assemblyCut", { targets: [body([1])], tools: [body([1])] })).toEqual({ error: "A body cannot be both a target and a tool" });
    const stored = { id: 4, type: "assemblyCut", params: { targets: ["1", "2"], tools: ["3"], consume: ["3"] }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [1, 2, 3] } as unknown as Feature;
    const loaded = loadState(COMMANDS.assemblyCut!, stored, context);
    expect(loaded.picks.targets).toEqual([{ kind: "body", name: "1" }, { kind: "body", name: "2" }]);
    expect(loaded.picks.tools).toEqual([{ kind: "body", name: "3" }]);
  });

  it("edits a promoted body with Promote Body, any other link with the linker", () => {
    const link = (promote: boolean) => ({ id: 1, type: "waveLink", params: { kind: "body", promote }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] }) as unknown as Feature;
    expect(commandFor(link(true))?.kind).toBe("promoteBody");
    expect(commandFor(link(false))?.kind).toBe("waveLink");
  });
});
