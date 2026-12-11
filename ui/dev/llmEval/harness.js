// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The evaluation bench of the Assistant: one case is a prompt sent to a fresh part through the panel's
// conversation and tool set, then checks written as code against the part it leaves.
import http from "node:http";
import https from "node:https";
import vm from "node:vm";

import { headersOf } from "../../../packaging/desktop/llmEndpoint.mjs";
import { createChat } from "../../src/llm/chat";
import { createLlmTools } from "../../src/llm/tools";
import { completionOf, requestOf } from "../../src/llm/wire";
import { asOneStep, dispatch, JOURNAL_METHODS, journalSession } from "../../src/macro/api";
import { runScript } from "../../src/macro/sandbox";
import { memoryFiles } from "../memoryFiles.js";

const { setInterval, setTimeout, structuredClone } = globalThis;

export const MAX_TOOL_CALLS = 30;
const CLIP = 300;
const clip = (text, limit = CLIP) => (text.length > limit ? `${text.slice(0, limit - 3)}...` : text);
const argsOf = (value) => {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? {});
  return text === "{}" ? {} : { args: clip(text, 1200) };
};
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

/** A worker on a separate context of V8, the messages structured clones both ways, as in the browser. */
export function contextWorker(text) {
  const listeners = [];
  let terminated = false;
  const worker = {
    onmessage: null,
    onerror: null,
    postMessage: (data) => setTimeout(() => !terminated && listeners.forEach((listener) => listener({ data: structuredClone(data) })), 0),
    terminate: () => void (terminated = true),
  };
  const scope = {
    postMessage: (data) => setTimeout(() => !terminated && worker.onmessage?.({ data: structuredClone(data) }), 0),
    addEventListener: (type, listener) => type === "message" && listeners.push(listener),
    setTimeout,
    setInterval,
    structuredClone,
  };
  try {
    vm.runInContext(text, vm.createContext(scope), { filename: "journal.js" });
  } catch (error) {
    setTimeout(() => worker.onerror?.({ message: messageOf(error) }), 0);
  }
  return worker;
}

/** Python needs Pyodide in a worker of its own: the bench answers it as a failed run, so the model goes on in JavaScript. */
const PYTHON_REFUSED = 'throw new Error("python is not available here: use javascript")';

/** `shown` lists the documents the run showed, in order: the parts and drawings it made, the files it opened. The user's answer to a file request is the case's `accept`, yes by default. */
const hostOf = (client, name, accept = true) => {
  const shown = [];
  // The session's tabs: the case's part, then the parts journals made, as the window opens them.
  const opened = [];
  return {
    name,
    save: async () => undefined,
    createPart: async (part, units) => {
      const { doc } = await client.createPart(part, units);
      opened.push({ doc, name: part });
      return doc;
    },
    opened,
    documents: async () => opened.map((each) => ({ ...each })),
    show: async (doc) => void shown.push(doc),
    shown,
    files: memoryFiles(client, { accept, shown }),
  };
};

/** A case's `files`, a path for each journal that builds what the file holds: a part file, or the STEP of the part. */
async function prepareFiles(client, host, item) {
  for (const [path, journal] of Object.entries(item.files ?? {})) {
    const { doc } = await client.createPart(`${item.id}-file`);
    const { outcome } = await runJournal(client, doc, host, journal);
    if (outcome.kind !== "done") throw new Error(`case ${item.id}: the journal of ${path} ${outcome.kind}${"message" in outcome ? `: ${outcome.message}` : ""}`);
    const content = /\.mprt$/i.test(path) ? await client.saveToFile(doc) : new TextDecoder().decode(await client.exportStep(doc));
    host.files.stored.set(path, content);
    host.files.given.set(path, content);
  }
}

/** Runs a journal's text on `doc` as one Undo step, as the Journal Editor runs it. */
export async function runJournal(client, doc, host, text) {
  const { api, marks } = journalSession(client, doc, host);
  const output = [];
  const call = (method, args) => dispatch(api, method, args);
  const outcome = await asOneStep(client, doc, () => runScript(text, JOURNAL_METHODS, call, (line) => output.push(line), { worker: contextWorker }).done, marks);
  return { outcome, output };
}

/** A completer over HTTP in either wire format; `socket` posts to a Unix socket instead of the address's host. Counts bytes and tokens. */
export function httpCompleter({ url, format, model, key = "", socket = "" }) {
  const stats = { requests: 0, sent: 0, received: 0, input: 0, output: 0, tokens: false, turns: [] };
  const base = new URL(url.replace(/\/+$/, "").replace(/\/v1$/, ""));
  const path = `${base.pathname.replace(/\/+$/, "")}${format === "anthropic" ? "/v1/messages" : "/v1/chat/completions"}`;
  const post = (body, signal) =>
    new Promise((resolve, reject) => {
      const options = { method: "POST", path, headers: { ...headersOf(format, key), "content-length": Buffer.byteLength(body) }, signal };
      const target = socket ? { ...options, socketPath: socket } : { ...options, hostname: base.hostname, port: base.port || (base.protocol === "https:" ? 443 : 80), protocol: base.protocol };
      const request = (base.protocol === "https:" && !socket ? https.request : http.request)(target, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
        response.on("error", reject);
      });
      request.on("error", reject);
      request.end(body);
    });
  return {
    stats,
    async complete(request, signal) {
      const body = JSON.stringify({ ...requestOf(format, request), model });
      stats.requests += 1;
      stats.sent += Buffer.byteLength(body);
      const answer = await post(body, signal);
      stats.received += Buffer.byteLength(answer.text);
      if (answer.status < 200 || answer.status >= 300) throw new Error(`HTTP ${answer.status}: ${clip(answer.text.replace(/\s+/g, " "), 200)}`);
      const parsed = JSON.parse(answer.text);
      const usage = parsed?.usage;
      const output = usage ? Number(usage.output_tokens ?? usage.completion_tokens) || 0 : null;
      if (usage) {
        stats.tokens = true;
        stats.input += Number(usage.input_tokens ?? usage.prompt_tokens) || 0;
        stats.output += output;
      }
      stats.turns.push({ stop: parsed?.stop_reason ?? parsed?.choices?.[0]?.finish_reason ?? null, output });
      return { ...completionOf(format, parsed), by: { profile: "eval", model } };
    },
  };
}

/**
 * A completer answering from a script: each step is a completion, or a function of the request giving one;
 * past the last step it answers `done`.
 */
export function scriptedCompleter(steps) {
  const requests = [];
  const stats = { requests: 0, sent: 0, received: 0, input: 0, output: 0, tokens: false, turns: [] };
  return {
    requests,
    stats,
    async complete(request) {
      requests.push(request);
      stats.requests += 1;
      stats.sent += JSON.stringify(requestOf("openai", request)).length;
      const step = steps[requests.length - 1];
      if (step === undefined) return { text: "done", calls: [], stop: "end" };
      return typeof step === "function" ? step(request) : step;
    },
  };
}

/** What the last run of a journal printed, from the results the request sends back. */
function printedOf(request) {
  const last = request.messages.at(-1);
  const texts = last?.role === "tool" ? last.results.flatMap((each) => each.result.content.filter((part) => part.type === "text").map((part) => part.text)) : [];
  return (texts.find((each) => each.startsWith("printed:\n")) ?? "").slice("printed:\n".length);
}

/**
 * The fake model of `--fake`: reads the part, runs the case's own solution when it has one, then answers with the
 * case's `fakeReply`; `fakeReply: "printed"` answers what its journal printed, and a function answers from it, for
 * a case asking a question; `fakeRequirements` are set before the solution runs.
 */
export function fakeCompleter(item) {
  const steps = [{ text: "", calls: [{ id: "f0", name: "describe_part", arguments: {} }], stop: "tools" }];
  if (item.fakeRequirements) steps.push({ text: "", calls: [{ id: "fr", name: "set_requirements", arguments: { checks: item.fakeRequirements } }], stop: "tools" });
  if (item.fake) steps.push({ text: "", calls: [{ id: "f1", name: "run_journal", arguments: { code: item.fake } }], stop: "tools" });
  if (item.fake && item.fakeReply === "printed") steps.push((request) => ({ text: printedOf(request) || "nothing printed", calls: [], stop: "end" }));
  else if (typeof item.fakeReply === "function") steps.push((request) => ({ text: item.fakeReply(printedOf(request)), calls: [], stop: "end" }));
  else if (item.fakeReply) steps.push({ text: item.fakeReply, calls: [], stop: "end" });
  return scriptedCompleter(steps);
}

/**
 * What the checks read: the state of the part, its mesh, a journal session on it, the state the start journal
 * left (`start`) and the turn's reply.
 */
async function checkContext(client, doc, host, { start, reply = "" }) {
  const state = await client.documentState(doc);
  const { api } = journalSession(client, doc, host);
  let mesh = null;
  return {
    state,
    start: start ?? { features: [], expressions: [], bodies: [] },
    reply,
    api,
    client,
    doc,
    shown: host.shown ?? [],
    files: host.files,
    reread: async () => client.documentState(doc),
    mesh: () => (mesh ??= client.tessellate(doc, 0.01)),
    forget: () => void (mesh = null),
  };
}

/** Runs the checks in their order: those that change the part (`parametric`) come last in a case. */
export async function score(item, client, doc, host, given = {}) {
  const context = await checkContext(client, doc, host, given);
  const results = [];
  for (const check of item.checks) {
    try {
      const answer = await check.test(context);
      results.push({ name: check.name, pass: answer === true, ...(answer === true ? {} : { detail: clip(String(answer)) }) });
    } catch (error) {
      results.push({ name: check.name, pass: false, detail: clip(messageOf(error)) });
    }
    if (check.mutates) {
      context.state = await context.reread();
      context.forget();
    }
  }
  return results;
}

/**
 * One case on a part of its own: its start journal, the prompt sent with its selection, the turn run with the
 * real tool set (no `render_view`), then its checks. Never throws for a failure of the model.
 */
export async function runCase(item, { client, completer, model = "", maxToolCalls = MAX_TOOL_CALLS }) {
  const started = Date.now();
  const before = { ...completer.stats, turns: completer.stats.turns.length };
  const { doc } = await client.createPart(item.id);
  const host = hostOf(client, item.id, item.accept);
  host.opened.push({ doc, name: item.id });
  await prepareFiles(client, host, item);
  if (item.start) {
    // An `imported` case starts from the STEP export of what its start journal builds: a body without history.
    const built = item.imported ? (await client.createPart(`${item.id}-source`)).doc : doc;
    const { outcome } = await runJournal(client, built, host, item.start);
    if (outcome.kind !== "done") throw new Error(`case ${item.id}: its start journal ${outcome.kind}${"message" in outcome ? `: ${outcome.message}` : ""}`);
    if (item.imported) await client.importStep(doc, new TextDecoder().decode(await client.exportStep(built)));
  }
  const start = await client.documentState(doc);
  const selection = item.selection ? await item.selection(journalSession(client, doc, host).api) : [];
  const own = createLlmTools({
    engine: client,
    doc: () => doc,
    host,
    selection: () => selection,
    run: (text, language, call, print, options) => runScript(language === "python" ? PYTHON_REFUSED : text, JOURNAL_METHODS, call, print, { ...options, worker: contextWorker }),
  });
  // Whether the model set requirements, and the last verdict the tools gave on them.
  const requirements = { set: false, pass: null };
  const tools = {
    ...own,
    call: async (name, args) => {
      const result = await own.call(name, args);
      if (name === "set_requirements" && !result.isError) requirements.set = Array.isArray(args?.checks) && args.checks.length > 0;
      for (const each of result.content ?? [])
        for (const line of each.type === "text" ? each.text.split("\n") : []) {
          const found = /^requirements: (\d+)\/(\d+) pass/.exec(line);
          if (found) requirements.pass = found[1] === found[2];
        }
      return result;
    },
  };
  const chat = createChat({ completer, tools, engine: client, doc: () => doc, maxToolCalls: () => maxToolCalls });
  const turn = await chat.send(item.prompt, { selection });
  const checks = await score(item, client, doc, host, { start, reply: turn.reply });
  const { stats } = completer;
  return {
    case: item.id,
    tier: item.tier ?? 1,
    selection,
    model,
    pass: checks.every((each) => each.pass) && ["answered", "cut"].includes(turn.status),
    status: turn.status,
    error: turn.error,
    checks,
    requirements: requirements.set ? { pass: requirements.pass, agrees: requirements.pass === null ? null : requirements.pass === checks.every((each) => each.pass) } : null,
    toolCalls: turn.calls.length,
    toolErrors: turn.calls.filter((each) => each.error !== null).length,
    calls: turn.calls.map((each) => ({ name: each.name, ...argsOf(each.arguments), ...(each.error ? { error: clip(each.error, 200) } : {}) })),
    reply: clip(turn.reply, 400),
    requests: stats.requests - before.requests,
    bytes: { sent: stats.sent - before.sent, received: stats.received - before.received },
    tokens: stats.tokens ? { input: stats.input - before.input, output: stats.output - before.output } : null,
    // The endpoint's own finish reason and output tokens per request: a turn that ends on "length" was cut, not done.
    stops: stats.turns.slice(before.turns),
    lastStop: stats.turns.at(-1)?.stop ?? null,
    seconds: Math.round((Date.now() - started) / 100) / 10,
  };
}

/** One line per case: verdict, checks passed, tool calls, kilobytes sent, seconds, first failure. */
export function summaryLine(record) {
  const passed = record.checks.filter((each) => each.pass).length;
  const failed = record.checks.find((each) => !each.pass);
  const why = !["answered", "cut"].includes(record.status) ? `${record.status}${record.error ? `: ${record.error}` : ""}` : failed ? `${failed.name}: ${failed.detail ?? ""}` : "";
  const kb = (record.bytes.sent / 1024).toFixed(1);
  return `${record.pass ? "PASS" : "FAIL"}  ${record.case.padEnd(18)} checks ${passed}/${record.checks.length}  calls ${String(record.toolCalls).padStart(2)} (${record.toolErrors} err)  ${kb.padStart(6)} KB sent  ${String(record.seconds).padStart(6)} s  ${clip(why, 120)}`;
}

/** Per case over its runs: passes out of runs and mean ratio of checks passed; then a line per tier when the runs span several, and a total. */
export function aggregateLines(records) {
  const byCase = new Map();
  for (const record of records) byCase.set(record.case, [...(byCase.get(record.case) ?? []), record]);
  const ratio = (record) => (record.checks.length ? record.checks.filter((each) => each.pass).length / record.checks.length : 0);
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
  const lines = [...byCase].map(([id, runs]) => {
    const stops = runs.map((each) => each.lastStop ?? "-").join(",");
    return `CASE  ${id.padEnd(18)} passed ${runs.filter((each) => each.pass).length}/${runs.length}  checks ${mean(runs.map(ratio)).toFixed(2)}  last stop ${stops}`;
  });
  const total = (head, some) => {
    const cases = [...byCase.values()].filter((runs) => some.includes(runs[0]));
    const kb = some.reduce((sum, each) => sum + each.bytes.sent, 0) / 1024;
    const calls = some.reduce((sum, each) => sum + each.toolCalls, 0);
    const errors = some.reduce((sum, each) => sum + each.toolErrors, 0);
    const passed = cases.map((runs) => mean(runs.map((each) => (each.pass ? 1 : 0))));
    return `${head} ${cases.length} cases, passed ${mean(passed).toFixed(2)} of runs (${some.filter((each) => each.pass).length}/${some.length})  checks ${mean(some.map(ratio)).toFixed(2)}  calls ${calls} (${errors} err)  ${kb.toFixed(0)} KB sent`;
  };
  const tiers = [...new Set(records.map((each) => each.tier ?? 1))].sort();
  if (tiers.length > 1) for (const tier of tiers) lines.push(total(`TIER ${tier}`, records.filter((each) => (each.tier ?? 1) === tier)));
  lines.push(total("TOTAL", records));
  if (records.some((each) => each.requirements)) {
    const set = records.filter((each) => each.requirements);
    const judged = set.filter((each) => each.requirements.agrees !== null);
    lines.push(`REQUIREMENTS set in ${set.length}/${records.length} runs; their last verdict agrees with the checks in ${judged.filter((each) => each.requirements.agrees).length}/${judged.length}`);
  }
  return lines;
}
