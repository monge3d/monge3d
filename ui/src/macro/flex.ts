// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineClient } from "../engine/client";
import type { DocumentState } from "../engine/types";
import type { JournalFlex, JournalShape } from "./api";

type FlexEngine = Pick<EngineClient, "expressions" | "updateExpression" | "documentState">;

const round = (value: number) => Number(value.toPrecision(9));

function shapeOf(state: DocumentState): JournalShape {
  const solids = state.bodies.filter((each) => !each.facet && (each.kind ?? "solid") === "solid");
  const sum = (key: "volume" | "area" | "faces" | "edges") => solids.reduce((total, each) => total + each.stats[key], 0);
  return { solids: solids.length, volume: round(sum("volume")), area: round(sum("area")), faces: sum("faces"), edges: sum("edges"), valid: solids.every((each) => each.stats.valid) };
}

const failures = (state: DocumentState) => state.features.filter((each) => each.error && !each.suppressed).map((each) => `${each.id} ${each.type}: ${each.error}`);

/** `part.flex`: the trial values set, the part measured, every formula set back even when a trial is refused. */
export async function flex(engine: FlexEngine, doc: number, given: unknown): Promise<JournalFlex> {
  if (typeof given !== "object" || given === null || Array.isArray(given) || Object.keys(given).length === 0) throw new Error('flex takes the values to try by expression name: { N: 28, D: "2 * R" }');
  const all = await engine.expressions(doc);
  const trials = Object.entries(given as Record<string, unknown>).map(([name, value]) => {
    const found = all.find((each) => each.name.toLowerCase() === name.toLowerCase());
    if (!found) throw new Error(`no expression ${name}; expressions: ${all.map((each) => each.name).join(", ") || "none"}`);
    if (typeof value !== "number" && typeof value !== "string") throw new Error(`the trial value of ${name} is a number or a formula`);
    return { name: found.name, formula: found.formula, from: found.value, to: String(value) };
  });
  const start = await engine.documentState(doc);
  const before = shapeOf(start);
  const failedBefore = new Set(failures(start));
  const set: typeof trials = [];
  try {
    for (const each of trials) {
      await engine.updateExpression(doc, each.name, each.to);
      set.push(each);
    }
    const state = await engine.documentState(doc);
    const after = shapeOf(state);
    const values = Object.fromEntries(trials.map((each) => [each.name, [each.from, state.expressions.find((found) => found.name === each.name)?.value ?? Number.NaN] as [number, number]]));
    const moved = (key: keyof JournalShape) => (key === "volume" || key === "area" ? Math.abs(after[key] - before[key]) > 1e-9 * Math.max(1, Math.abs(before[key])) : after[key] !== before[key]);
    const followed = (["solids", "volume", "area", "faces", "edges"] as const).some(moved);
    return { values, before, after, failed: failures(state).filter((each) => !failedBefore.has(each)), followed };
  } finally {
    for (const each of set.reverse()) await engine.updateExpression(doc, each.name, each.formula);
  }
}
