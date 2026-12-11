// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../src/engine/client";
import { checkedApi } from "../src/llm/checks";
import { CANTILEVER, CONTACT_PROBE, TENSION } from "../src/llm/topics/simulation.topic";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../src/macro/api";
import { runScript } from "../src/macro/sandbox";
import { EngineProcess } from "./engineProcess.js";
import { contextWorker } from "./llmEval/harness.js";

const binary = process.env.ENGINE_BIN;
const LONG = 180_000;
/** Steel S235JR, the library's and the default of a study: E 210 GPa, EN 1993-1-1 clause 3.2.6 (decision 399). */
const E = 210_000;

describe.skipIf(!binary)("the simulation topic's examples and refusals, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (request) => (await engine.request(new Uint8Array(request))).buffer);
  afterAll(() => engine.dispose());

  const play = async (text) => {
    const { doc } = await client.createPart("study");
    const host = { name: "study", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined };
    const { api, marks } = journalSession(client, doc, host);
    const call = (method, args) => dispatch(checkedApi(api), method, args);
    const output = [];
    const started = Date.now();
    const outcome = await asOneStep(client, doc, () => runScript(text, JOURNAL_METHODS, call, (line) => output.push(line), { worker: contextWorker }).done, marks);
    return { doc, api, outcome, output, seconds: (Date.now() - started) / 1000 };
  };

  it("bends the cantilever as beam theory says, at a size and at half of it", async () => {
    const { doc, outcome, output, seconds } = await play(CANTILEVER);
    expect(outcome, output.join("\n")).toEqual({ kind: "done" });
    console.log(`simulation topic: cantilever, two solves, ${seconds.toFixed(1)} s: ${output.join(" | ")}`);
    // Euler-Bernoulli tip deflection of an end-loaded cantilever F L^3 / (3 E I) (https://en.wikipedia.org/wiki/Deflection_(engineering), Cantilever beams):
    // 100 N, L 100, I = 10 x 10^3 / 12 mm4: 0.19048 mm. Within 4 %: the shear term F L / (k G A) adds 0.8 %
    // (Cowper's k), the clamped solid end stiffens it a little, and parabolic tetrahedra two to four through
    // the depth read the engine's own test within 3 % of Timoshenko.
    const theory = (100 * 100 ** 3) / (3 * E * ((10 * 10 ** 3) / 12));
    const tips = output.map((line) => Number(/tip (-?[\d.]+) mm/.exec(line)?.[1]));
    expect(tips).toHaveLength(2);
    for (const tip of tips) expect(Math.abs(tip / theory - 1), `tip ${tip} against ${theory}`).toBeLessThan(0.04);
    expect(Math.abs(tips[1] / tips[0] - 1), "halving the size changes the tip by under 3 %").toBeLessThan(0.03);
    const results = await client.resultsSummary(doc, "Cantilever");
    expect(results.current).toBe(true);
    expect(results.reactionTotal[2]).toBeCloseTo(100, 6);
    expect(results.applied[2]).toBeCloseTo(-100, 6);
  }, LONG);

  it("pulls the bar to F / A and stretches it F L / (E A), exact on any mesh of parabolic tetrahedra", async () => {
    const { doc, outcome, output, seconds } = await play(TENSION);
    expect(outcome, output.join("\n")).toEqual({ kind: "done" });
    console.log(`simulation topic: tension, ${seconds.toFixed(1)} s: ${output.join(" | ")}`);
    // sigma = F / A, delta = F L / (E A): Gere and Goodno, Mechanics of Materials, 7th ed., eq. 1-1 and 2-3.
    const results = await client.resultsSummary(doc, "Tension");
    expect(results.fields.vonMises.max / 10e6).toBeCloseTo(1, 4);
    expect(results.fields.vonMises.min / 10e6).toBeCloseTo(1, 4);
    expect(results.fields.displacementX.max / ((1000 * 100) / (E * 100))).toBeCloseTo(1, 4);
    expect(results.reactionTotal[0]).toBeCloseTo(-1000, 4);
  }, LONG);

  it("bonds two bodies touching and probes the displacement where the bar in tension gives F x / (E A)", async () => {
    const { api, outcome, output } = await play(CONTACT_PROBE);
    expect(outcome, output.join("\n")).toEqual({ kind: "done" });
    expect(output.slice(0, 2)).toEqual(["automatic bonded, 100 mm2", "End joint bonded"]);
    const contacts = await api.studyContacts("Joint");
    expect(contacts.map(({ scope, type, name }) => ({ scope, type, name }))).toEqual([{ scope: "automatic", type: "bonded", name: "End joint" }]);
    const probe = await api.probeResult("Joint", "displacementX", [75, 10, 10]);
    expect(probe.distance).toBeLessThan(2.5);
    // Gere and Goodno, eq. 2-3: delta = F x / (E A) at x along a bar held at x = 0.
    expect(probe.value / ((1000 * probe.at[0]) / (E * 100))).toBeCloseTo(1, 2);
    await expect(api.probeResult("Joint", "stress", [0, 0, 0])).rejects.toThrow(/^a result field is displacement/);
    await expect(api.setStudyContact("Joint", { bodies: ["nope", "x"] })).rejects.toThrow(/^the part has no body nope/);
    await expect(api.setStudyContact("Joint", { contact: ["a"] , bodies: ["a", "b"] })).rejects.toThrow(/^a contact region is either between two bodies/);
    expect((await api.clearStudyMesh("Joint")).length).toBeGreaterThan(0);
    expect((await api.studyResults("Joint").catch(() => ({ current: false }))).current).toBe(false);
  }, LONG);

  it("refuses in words what keeps a study from being solved, then solves it once fixed, and marks results out of date", async () => {
    const { doc, api, outcome } = await play('await part.addFeature("block", { dx: 50, dy: 10, dz: 10 });');
    expect(outcome).toEqual({ kind: "done" });
    const part = checkedApi(api);
    await expect(part.assignMaterial("Steel")).rejects.toThrow(/^no material Steel; nearest: Steel /);
    await expect(part.assignMaterial("Steel S355J2", ["nobody"])).rejects.toThrow(/^the part has no body nobody; its bodies: /);
    await part.assignMaterial("Steel S355J2");
    const steel = (await part.materials()).find((each) => each.name === "Steel S355J2");
    expect(steel).toMatchObject({ category: "Steel", yieldStrength: 355e6, source: "library" });
    expect((await client.documentState(doc)).materials?.part).toBe("Steel S355J2");

    const s = await part.newStudy("Static");
    await expect(part.newStudy("static")).rejects.toThrow("the part has a study Static");
    await expect(part.addStudyLoad(s, { type: "force", faces: ["box:1:xmax2"], mode: "normal", magnitude: 10 })).rejects.toThrow(/^force Force\(1\): the part has no face box:1:xmax2; nearest: box:1:xmax/);
    await expect(part.addStudyLoad(s, { type: "fixed", faces: ["box:1:xmin"] })).rejects.toThrow("fixed is a constraint: part.addStudyConstraint adds it");
    await expect(part.addStudyLoad(s, { type: "pressure", faces: ["box:1:xmax"], pressure: "1 MPa" })).rejects.toThrow("pressure, in Pa");
    await expect(part.addStudyLoad(s, { type: "heatFlux", faces: ["box:1:xmax"], flux: 100 })).rejects.toThrow("a linearStatics study takes no heatFlux");
    expect(await part.addStudyLoad(s, { type: "force", faces: ["box:1:xmax"], mode: "components", components: [0, 0, -200] })).toBe("Force(1)");
    await expect(part.solveStudy(s)).rejects.toThrow(/has no constraint: hold the part with a Fixed constraint or another; part\.addStudyConstraint\("Static", \{ type: "fixed"/);
    expect(await part.checkStudy(s)).toEqual([expect.stringContaining("has no constraint")]);
    await expect(part.setStudyMesh(s, { size: 0.05 })).rejects.toThrow(/^a size of 0.05 mm makes about \d+ elements in 5000 mm3; a journal meshes 300000 at most: a size of 0.\d+ mm or more/);
    await expect(part.setStudyMesh(s, { sizes: 2 })).rejects.toThrow("the mesh settings have no sizes");

    expect(await part.addStudyConstraint(s, { type: "fixed", faces: ["box:1:xmin"] })).toBe("Fixed(1)");
    await part.setStudyMesh(s, { size: 5 });
    const mesh = await part.meshStudy(s);
    expect(mesh.failed).toEqual([]);
    expect(mesh.bodies[0].elements).toBeGreaterThan(50);
    const solved = await part.solveStudy(s);
    expect(solved.reactionTotal[2]).toBeCloseTo(200, 6);
    expect((await part.studyResults(s)).current).toBe(true);

    expect(await part.addStudyLoad(s, { name: "Force(1)", type: "force", faces: ["box:1:xmax"], mode: "components", components: [0, 0, -300] })).toBe("Force(1)");
    expect((await part.study(s)).loads).toHaveLength(1);
    expect((await part.studyResults(s)).current).toBe(false);
    expect((await part.solveStudy(s)).reactionTotal[2]).toBeCloseTo(300, 6);

    await expect(part.removeStudyItem(s, "Force(9)")).rejects.toThrow("the study Static has no constraint or load Force(9); it has Fixed(1), Force(1)");
    await part.removeStudyItem(s, "Force(1)");
    await expect(part.solveStudy(s)).rejects.toThrow(/has no load; part\.addStudyLoad\("Static"/);
    await part.deleteStudy("static");
    expect(await part.studies()).toEqual([]);
    await expect(part.study("Static")).rejects.toThrow('the part has no simulation study Static: part.newStudy("Static") makes one');
  }, LONG);
});
