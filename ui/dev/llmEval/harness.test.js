// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { EngineClient } from "../../src/engine/client";
import { EngineProcess } from "../engineProcess.js";
import { ALL, CASES, chosen, HARDER, SHAPES } from "./cases/index.js";
import { createChat } from "../../src/llm/chat";
import { createLlmTools } from "../../src/llm/tools";
import { PLATE_REQUIREMENTS, PLATE_WRONG } from "../../src/llm/topics/requirements.topic";
import { JOURNAL_METHODS } from "../../src/macro/api";
import { runScript } from "../../src/macro/sandbox";
import { aggregateLines, contextWorker, fakeCompleter, httpCompleter, runCase, runJournal, scriptedCompleter, summaryLine } from "./harness.js";

const { AbortController } = globalThis;
const binary = process.env.ENGINE_BIN;
const LONG = 120_000;
const request = { system: "s", messages: [{ role: "user", text: "hello" }], tools: [], maxTokens: 100 };

/** A server answering one canned body, keeping what it received. */
async function server(answer, listen) {
  const seen = [];
  const made = http.createServer((incoming, response) => {
    const chunks = [];
    incoming.on("data", (chunk) => chunks.push(chunk));
    incoming.on("end", () => {
      seen.push({ url: incoming.url, headers: incoming.headers, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(answer));
    });
  });
  await new Promise((resolve) => made.listen(listen, resolve));
  return { seen, made };
}

describe("the evaluation's cases", () => {
  it("are ten in the first tier, twenty in the second and forty-three in the third, named once, each with a prompt and its parametric checks last", () => {
    expect(CASES).toHaveLength(10);
    expect(HARDER).toHaveLength(20);
    expect(SHAPES).toHaveLength(43);
    expect(new Set(ALL.map((each) => each.id)).size).toBe(73);
    for (const item of ALL) {
      expect(item.prompt.length).toBeGreaterThan(10);
      const changing = item.checks.map((each) => each.mutates === true);
      expect(changing.slice(changing.indexOf(true) < 0 ? changing.length : changing.indexOf(true)).every(Boolean)).toBe(true);
    }
  });

  it("are chosen by a comma list of any tier, else by tier, the first by default; an unknown name or tier refused", () => {
    expect(chosen("")).toBe(CASES);
    expect(chosen("", "2")).toBe(HARDER);
    expect(chosen("", "3")).toBe(SHAPES);
    expect(chosen("", "all")).toHaveLength(73);
    expect(chosen("plaque, palier").map((each) => [each.id, each.tier])).toEqual([["plaque", 1], ["palier", 2]]);
    expect(() => chosen("nope")).toThrow("no case nope");
    expect(() => chosen("", "4")).toThrow("no tier 4");
  });

  it("each have a scripted solution, which --fake runs", () => {
    expect(ALL.filter((each) => typeof each.fake !== "string").map((each) => each.id)).toEqual([]);
  });
});

describe("the evaluation's completers", () => {
  it("posts the openai format with the model, counting bytes and tokens", async () => {
    const { seen, made } = await server({ choices: [{ message: { content: "hi" }, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 3 } }, 0);
    try {
      const completer = httpCompleter({ url: `http://127.0.0.1:${made.address().port}/coding`, format: "openai", model: "m1", key: "k" });
      const answer = await completer.complete(request, new AbortController().signal);
      expect(answer.text).toBe("hi");
      expect(seen[0].url).toBe("/coding/v1/chat/completions");
      expect(seen[0].body.model).toBe("m1");
      expect(seen[0].headers.authorization).toBe("Bearer k");
      expect(completer.stats).toMatchObject({ requests: 1, input: 12, output: 3, tokens: true });
      expect(completer.stats.turns).toEqual([{ stop: "stop", output: 3 }]);
      expect(completer.stats.sent).toBe(Buffer.byteLength(JSON.stringify(seen[0].body)));
    } finally {
      made.close();
    }
  });

  it("posts the anthropic format through a Unix socket", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "llm-eval-"));
    const socket = path.join(dir, "relay.sock");
    const { seen, made } = await server({ content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 1 } }, socket);
    try {
      const completer = httpCompleter({ url: "http://relay/chat", format: "anthropic", model: "m2", socket });
      expect((await completer.complete(request, new AbortController().signal)).text).toBe("ok");
      expect(seen[0].url).toBe("/chat/v1/messages");
      expect(seen[0].headers["anthropic-version"]).toBeTruthy();
      expect(seen[0].body.system).toBe("s");
    } finally {
      made.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("throws the endpoint's error with its status", async () => {
    const made = http.createServer((_, response) => response.writeHead(401).end('{"error":"no"}'));
    await new Promise((resolve) => made.listen(0, resolve));
    try {
      const completer = httpCompleter({ url: `http://127.0.0.1:${made.address().port}`, format: "openai", model: "m" });
      await expect(completer.complete(request, new AbortController().signal)).rejects.toThrow("HTTP 401");
    } finally {
      made.close();
    }
  });

  it("answers done past the end of its script", async () => {
    const completer = scriptedCompleter([{ text: "one", calls: [], stop: "end" }]);
    expect((await completer.complete(request)).text).toBe("one");
    expect((await completer.complete(request)).text).toBe("done");
    expect(completer.requests).toHaveLength(2);
  });
});

describe("a summary line", () => {
  it("gives the verdict, the checks passed and the first failure", () => {
    const record = { case: "plaque", pass: false, status: "answered", error: null, checks: [{ name: "a", pass: true }, { name: "volume 1", pass: false, detail: "volume 2" }], toolCalls: 4, toolErrors: 1, bytes: { sent: 2048 }, seconds: 12.5 };
    expect(summaryLine(record)).toMatch(/^FAIL {2}plaque +checks 1\/2 {2}calls {2}4 \(1 err\) +2\.0 KB sent +12\.5 s {2}volume 1: volume 2$/);
  });

  it("adds up runs per case and in total", () => {
    const run = (id, pass, passed, stop) => ({ case: id, pass, checks: [{ pass: passed > 0 }, { pass: passed > 1 }], toolCalls: 3, toolErrors: 1, bytes: { sent: 1024 }, lastStop: stop });
    const lines = aggregateLines([run("plaque", true, 2, "end_turn"), run("plaque", false, 1, "length"), run("bride", false, 0, null)]);
    expect(lines[0]).toMatch(/^CASE {2}plaque +passed 1\/2 {2}checks 0\.75 {2}last stop end_turn,length$/);
    expect(lines[1]).toMatch(/^CASE {2}bride +passed 0\/1 {2}checks 0\.00 {2}last stop -$/);
    expect(lines[2]).toBe("TOTAL 2 cases, passed 0.25 of runs (1/3)  checks 0.50  calls 9 (3 err)  3 KB sent");
    expect(lines).toHaveLength(3);
  });

  it("counts the runs that set requirements and whether their last verdict is the checks' own", () => {
    const run = (pass, requirements) => ({ case: "plaque", pass, checks: [{ pass }], toolCalls: 2, toolErrors: 0, bytes: { sent: 1024 }, lastStop: "end_turn", requirements });
    const lines = aggregateLines([run(true, { pass: true, agrees: true }), run(false, { pass: true, agrees: false }), run(false, { pass: null, agrees: null }), run(true, null)]);
    expect(lines.at(-1)).toBe("REQUIREMENTS set in 3/4 runs; their last verdict agrees with the checks in 1/2");
    expect(aggregateLines([run(true, null)]).some((line) => line.startsWith("REQUIREMENTS"))).toBe(false);
  });

  it("adds a total per tier when the runs span several", () => {
    const run = (id, tier, pass) => ({ case: id, tier, pass, checks: [{ pass }], toolCalls: 2, toolErrors: 0, bytes: { sent: 1024 }, lastStop: "end_turn" });
    const lines = aggregateLines([run("plaque", 1, true), run("palier", 2, false), run("boitier", 2, true)]);
    expect(lines.slice(3)).toEqual([
      "TIER 1 1 cases, passed 1.00 of runs (1/1)  checks 1.00  calls 2 (0 err)  1 KB sent",
      "TIER 2 2 cases, passed 0.50 of runs (1/2)  checks 0.50  calls 4 (0 err)  2 KB sent",
      "TOTAL 3 cases, passed 0.67 of runs (2/3)  checks 0.67  calls 6 (0 err)  3 KB sent",
    ]);
  });
});

describe.skipIf(!binary)("the evaluation's runner, against the real engine", () => {
  const engine = new EngineProcess(binary ?? "");
  const client = new EngineClient(async (bytes) => (await engine.request(new Uint8Array(bytes))).buffer);
  afterAll(() => engine.dispose());

  it.each(ALL.map((each) => each.id))(
    "scores the case %s's own solution a pass on every check, each parametric check from the expressions it left",
    async (id) => {
      const [item] = chosen(id);
      const record = await runCase(item, { client, completer: fakeCompleter(item), model: "fake" });
      expect(record.checks.filter((each) => !each.pass)).toEqual([]);
      expect(record).toMatchObject({ pass: true, status: "answered", toolCalls: 2, toolErrors: 0 });
      if (item.selection) expect(record.selection.length).toBeGreaterThan(0);
    },
    LONG,
  );

  it(
    "fails the edits of the second tier that miss what they were asked, or change what they were not",
    async () => {
      const failed = async (id, fake) => {
        const [item] = chosen(id);
        const record = await runCase({ ...item, fake }, { client, completer: fakeCompleter({ fake }), model: "fake" });
        return record.checks.filter((each) => !each.pass).map((each) => each.name);
      };
      // The holes moved along Y instead of X.
      const alongY = chosen("deplacer-trous")[0].fake.replace('"hdistance"', '"vdistance"').replace("each.value = 35", "each.value = 30").replace("each.x = 35", "each.y = 30");
      expect(await failed("deplacer-trous", alongY)).toEqual(["holes along Z at (35, 20) (135, 20) (35, 80) (135, 80)"]);
      // The slot along Y: same volume, its ends elsewhere.
      expect(await failed("trou-oblong", chosen("trou-oblong")[0].fake.replace("center: [50, 25] }", "center: [50, 25], angle: 90 }"))).toEqual(["concave cylinders along Z at (35, 25) (65, 25)"]);
      // The pocket gone, and the chamfer with it: 0.4 % of the volume, within its tolerance, which only `kept` sees.
      expect(await failed("supprimer-poche", "await part.suppressFeature(3);\nawait part.suppressFeature(2);")).toEqual(["the start's features but 3 kept"]);
      // The impossible hole drilled anyway: the bar cut in two.
      expect(await failed("trou-impossible", 'await part.addFeature("cylinder", { point: [50, 5, -1], diameter: 20, height: 12, boolean: "subtract" });')).toEqual(["the part unchanged"]);
      // The plate read wrongly: the rim of the top chamfered in place of the corners, plain holes of 6 in place of tapped M6.
      const misread = chosen("plaque-m6")[0]
        .fake.replace('(await part.findEdges({ direction: "thickness" })).names', '(await part.findEdges({ faces: [(await part.findFaces({ normal: [0, 0, 1] })).names[0]] })).names')
        .replace('type: "threaded", size: "M6"', "diameter: 6");
      expect(await failed("plaque-m6", misread)).toEqual([
        'a hole of {"type":"threaded","size":"M6"}',
        "M6 tapped holes at (-15, -15) (15, -15) (15, 15) (-15, 15) from the middle",
        "four corners chamfered 2 along the thickness",
        "volume of the plate less its corners and four tap drills",
      ]);
    },
    LONG,
  );

  it(
    "records the requirements a model set and whether their last verdict is that of the bench's checks, read right or wrongly",
    async () => {
      const [item] = chosen("plaque-m6");
      const right = await runCase({ ...item, fakeRequirements: PLATE_REQUIREMENTS }, { client, completer: fakeCompleter({ ...item, fakeRequirements: PLATE_REQUIREMENTS }), model: "fake" });
      expect(right).toMatchObject({ pass: true, requirements: { pass: true, agrees: true } });
      const wrong = { ...item, fake: PLATE_WRONG, fakeRequirements: PLATE_REQUIREMENTS };
      expect(await runCase(wrong, { client, completer: fakeCompleter(wrong), model: "fake" })).toMatchObject({ pass: false, requirements: { pass: false, agrees: true } });
    },
    LONG,
  );

  it(
    "fails the linked check of spokes a JavaScript loop laid out, their count an expression no feature uses",
    async () => {
      const [item] = chosen("roue-rayons");
      const loop = item.fake
        .replace(/const spoke = [^\n]*\n[^\n]*pattern[^\n]*\n/, "")
        .replace(
          'const rim =',
          'for (let i = 0; i < 16; i++) {\n  const a = (i * 2 * Math.PI) / 16;\n  await part.addFeature("cylinder", { point: [0, 5, 0], axis: [Math.cos(a), 0, Math.sin(a)], diameter: 3, height: 103, boolean: "unite" });\n}\nconst rim =',
        );
      const record = await runCase({ ...item, fake: loop }, { client, completer: fakeCompleter({ fake: loop }), model: "fake" });
      expect(record.checks.filter((each) => !each.pass).map((each) => `${each.name}: ${each.detail}`)).toEqual(["N = 12 is followed: N = 12 changes nothing"]);
    },
    LONG,
  );

  it(
    "fails the volume and the parametric check of a pocket made too deep with a fixed number",
    async () => {
      const [item] = chosen("plaque");
      const wrong = item.fake.replace('origin: [30, 20, "12 - profondeur"], dx: 60, dy: 40, dz: "profondeur + 1"', "origin: [30, 20, 6], dx: 60, dy: 40, dz: 7");
      const record = await runCase({ ...item, fake: wrong }, { client, completer: fakeCompleter({ fake: wrong }), model: "fake" });
      const failed = record.checks.filter((each) => !each.pass).map((each) => each.name);
      expect(failed).toEqual(["volume 100787.26", "profondeur = 8 rebuilds"]);
      expect(record.pass).toBe(false);
    },
    LONG,
  );

  it(
    "takes back a failed run whole, inside a turn that Undo Turn still takes back",
    async () => {
      const { doc } = await client.createPart("retry");
      const host = { name: "retry", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined };
      const tools = createLlmTools({ engine: client, doc: () => doc, host, run: (text, _language, call, print, options) => runScript(text, JOURNAL_METHODS, call, print, { ...options, worker: contextWorker }) });
      const journal = (id, code) => ({ text: "", calls: [{ id, name: "run_journal", arguments: { code } }], stop: "tools" });
      const seen = [];
      // A feature names its own parameters p0, p1 and on.
      const named = (state) => state.expressions.map((each) => each.name).filter((name) => !/^p\d+$/.test(name));
      const look = (step) => async () => {
        const state = await client.documentState(doc);
        seen.push({ features: state.features.length, expressions: named(state) });
        return step;
      };
      const completer = scriptedCompleter([
        journal("a", 'await part.addExpression("L", "40");\nawait part.addFeature("block", { dx: "L", dy: 20, dz: 10 });'),
        journal("b", 'await part.addExpression("H", "15");\nawait part.addFeature("block", { dx: 5, dy: 5, dz: "H" });\nthrow new Error("stop here");'),
        look(journal("c", 'await part.addExpression("L", "40");\nawait part.addExpression("H", "15");\npart.addExpression("L", "50");')),
        look(journal("d", 'await part.addExpression("L", "40");\nawait part.addExpression("H", "15");\nawait part.addFeature("block", { dx: 5, dy: 5, dz: "H" });')),
      ]);
      const chat = createChat({ completer, tools, engine: client, doc: () => doc });
      const turn = await chat.send("a block, then a taller one");
      expect(turn.calls.map((each) => each.error === null)).toEqual([true, false, false, true]);
      expect(turn.calls[1].error).toBe("Journal failed at line 3: stop here\nnothing was kept; the part is as before this run");
      expect(turn.calls[2].error).toMatch(/^Journal failed at line 3: an expression named L already exists, = 40; part\.setExpression\("L", "50"\) changes its formula \(this call was not awaited: await every part\.\* call\)\nnothing was kept/);
      expect(seen).toEqual([{ features: 1, expressions: ["L"] }, { features: 1, expressions: ["L"] }]);
      const state = await client.documentState(doc);
      expect([state.features.length, named(state)]).toEqual([2, ["L", "H"]]);
      expect(await chat.canUndoTurn(turn)).toBe(true);
      expect(await chat.undoTurn(turn)).toBe(true);
      const undone = await client.documentState(doc);
      expect([undone.features.length, undone.expressions.length]).toEqual([0, 0]);
    },
    LONG,
  );

  it(
    "reports the change of a component's part a run edited, and Undo Turn takes back the part and the assembly",
    async () => {
      const { doc } = await client.createPart("stack");
      const host = { name: "stack", save: async () => undefined, createPart: async (name, units) => (await client.createPart(name, units)).doc, show: async () => undefined };
      expect((await runJournal(client, doc, host, chosen("plaques-face-a-face")[0].start)).outcome).toEqual({ kind: "done" });
      const tools = createLlmTools({ engine: client, doc: () => doc, host, run: (text, _language, call, print, options) => runScript(text, JOURNAL_METHODS, call, print, { ...options, worker: contextWorker }) });
      const journal = (id, code) => ({ text: "", calls: [{ id, name: "run_journal", arguments: { code } }], stop: "tools" });
      const completer = scriptedCompleter([
        journal("a", 'const [lower] = await part.components();\nawait part.usePart(lower.doc);\nawait part.addFeature("block", { dx: 5, dy: 5, dz: 5 });'),
        journal("b", "const [, upper] = await part.components();\nawait part.placeComponent(upper.id, { origin: [0, 0, 50] });"),
      ]);
      const plate = (await client.assemblyState(doc)).components[0].doc;
      const placed = async () => ({ plate: (await client.documentState(plate)).features.length, z: (await client.assemblyState(doc)).components[1].matrix[14] });
      expect(await placed()).toEqual({ plate: 2, z: 30 });
      const chat = createChat({ completer, tools, engine: client, doc: () => doc });
      const turn = await chat.send("a block on the plate, the upper plate higher");
      expect(turn.calls.map((each) => each.error)).toEqual([null, null]);
      const reported = turn.calls[0].result.content.map((each) => each.text).join("\n");
      expect(reported).toMatch(new RegExp(`change of part plaque \\(document ${plate}\\):\\n(.*\\n)*\\+ feature: 3 block`));
      expect(turn.steps.map((each) => each.after - each.before)).toEqual([1, 1]);
      expect(turn.steps.map((each) => each.doc).sort()).toEqual([doc, plate].sort());
      expect(await placed()).toEqual({ plate: 3, z: 50 });
      expect(await chat.canUndoTurn(turn)).toBe(true);
      expect(await chat.undoTurn(turn)).toBe(true);
      expect(await placed()).toEqual({ plate: 2, z: 30 });
    },
    LONG,
  );

  it(
    "fails a turn that leaves the part empty, and counts the calls past the cap as not run",
    async () => {
      const [item] = chosen("coque");
      const loop = Array.from({ length: 5 }, (_, index) => ({ text: "", calls: [{ id: `c${index}`, name: "describe_part", arguments: {} }], stop: "tools" }));
      const record = await runCase(item, { client, completer: scriptedCompleter(loop), model: "fake", maxToolCalls: 3 });
      expect(record.status).toBe("capped");
      expect(record.checks[0]).toMatchObject({ pass: false, detail: "0 solids" });
      expect(record.pass).toBe(false);
    },
    LONG,
  );
});
