// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineClient } from "../engine/client";
import type { EntityNames, Mesh, PartDocumentState, SelectQuery, Vec3 } from "../engine/types";
import { asOneStep, dispatch, JOURNAL_METHODS, type JournalEngine, type JournalHost, journalSession, type LevelEngine, revertTo, stepsOf } from "../macro/api";
import { journalPmiOf } from "../macro/pmi";
import { runPython } from "../macro/python";
import { type JournalLanguage, recorder } from "../macro/recorder";
import { type RunOptions, runScript, type ScriptRun, statusOf } from "../macro/sandbox";
import { formatNumber, type PartSummary, summarize, summaryDiff, summaryText, withParametricLine } from "./describe";
import { checkedApi } from "./checks";
import { explained, repeatedHint } from "./hints";
import { apiReference } from "./reference";
import { type CheckContext, compileRequirements, evaluateRequirements, type Requirement, type RequirementResult, verdictLine, verdictText } from "./requirements";
import { LIST_TOPIC, topicNames, topicText, unknownTopic } from "./topics";
import type { LlmContent, LlmToolDefinition, LlmToolResult, LlmToolSet } from "./types";

export type LlmEngine = JournalEngine &
  Pick<EngineClient, "steps" | "joinSteps" | "revert" | "undo" | "tessellate" | "measureRadius" | "measureAxis" | "evaluatePlane" | "evaluateAxis">;

/** What a ledger of Undo steps is kept with: reading the steps of each document and joining them. */
export type LedgerEngine = LevelEngine & Pick<EngineClient, "joinSteps" | "undo">;

export const RENDER_VIEWS = ["iso", "top", "bottom", "front", "back", "left", "right"] as const;
export type RenderView = (typeof RENDER_VIEWS)[number];

export interface RenderRequest {
  doc: number;
  view: RenderView;
  /** The names of the faces seen are written over them. */
  labels: boolean;
  /** Faces and edges drawn in the highlight colour, by name. */
  highlight: string[];
}

export interface RenderedView {
  png: string;
  /** Each tag written on the image and the persistent name of its face. */
  legend?: string;
}

/** What the tools act through: the window of the panel, or the page of the MCP server. */
export interface LlmToolContext {
  engine: LlmEngine;
  /** The part the tools act on, the work part of an assembly displayed; null when none is open. */
  doc(): number | null;
  /** The document displayed, when it may differ from `doc()`: an assembly whose work part is a component. */
  displayed?(): number | null;
  host: JournalHost;
  /** The persistent names of what is selected. */
  selection?(): readonly string[];
  /** Runs a journal's text with the API calls carried by `call`; the sandbox of the Journal Editor by default. */
  run?(text: string, language: JournalLanguage, call: (method: unknown, args: unknown) => Promise<unknown>, print: (text: string) => void, options: Pick<RunOptions, "settle" | "globals">): ScriptRun;
  /** After a run or an undo changed the part: what shows it is brought up to date. */
  changed?(doc: number): Promise<void>;
  /** A PNG of the part as base64 and the labels written on it; `render_view` is offered only when given. */
  render?(request: RenderRequest): Promise<RenderedView>;
}

/** The datum planes as globals of a model's journal, for `plane: XY`. */
export const DATUM_GLOBALS: Readonly<Record<string, unknown>> = Object.freeze({ XY: { type: "datum", name: "XY" }, XZ: { type: "datum", name: "XZ" }, YZ: { type: "datum", name: "YZ" } });

/** Lines printed by a run that a result keeps, the last ones. */
export const PRINT_LINES = 200;
export const LINEAR_DEFLECTION = 0.08;
const ENTITIES = 50;
type Surface = NonNullable<SelectQuery["surface"]>[number];
type Curve = NonNullable<SelectQuery["curve"]>[number];

const DEFINITIONS: LlmToolDefinition[] = [
  {
    name: "describe_part",
    description: "The work part as text: part, assembly or drawing; features, expressions, bodies with their measures; then, when there are some, components, constraints, sheet metal, materials, studies, PMI, sheets and views; selection.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "describe_entities",
    description: "Faces and edges by persistent name: surface or curve type, normal or axis, radius, area or length, feature that made them.",
    inputSchema: { type: "object", properties: { names: { type: "array", items: { type: "string" }, maxItems: ENTITIES } }, required: ["names"] },
  },
  {
    name: "run_journal",
    description: "Runs a journal on the work part (`part`, `print`, the datum planes `XY`, `XZ`, `YZ`; 10 s, 10000 calls) as one Undo step of each document it changes. Answers what it printed, its error and line, and the change of describe_part of each document.",
    inputSchema: { type: "object", properties: { code: { type: "string" }, language: { type: "string", enum: ["javascript", "python"], default: "javascript" } }, required: ["code"] },
  },
  {
    name: "render_view",
    description:
      "A PNG of the part, or of the displayed assembly with its components in place and colours, from a standard view; labels writes tags on the faces seen (on the components of an assembly) and answers the name of each; highlight draws faces and edges by name (components by name in an assembly) in the selection colour.",
    inputSchema: { type: "object", properties: { view: { type: "string", enum: [...RENDER_VIEWS] }, labels: { type: "boolean" }, highlight: { type: "array", items: { type: "string" } } }, required: ["view"] },
  },
  {
    name: "set_requirements",
    description:
      'Before building a part or assembly: the request\'s requirements as checks, each an object of one key (solids, valid, box, volume, mass, material, expressions, holes, chamfer, round, follows, placed, clearance, solved, dof; topic "requirements"). They replace any set before; [] clears them. Every run_journal then ends with a line of which pass and why the others fail.',
    inputSchema: { type: "object", properties: { checks: { type: "array", items: { type: "object" } } }, required: ["checks"] },
  },
  { name: "check_requirements", description: "The requirements set, each on a line: pass, or what the part has instead.", inputSchema: { type: "object", properties: {} } },
  { name: "undo", description: "Undoes the last step of the part. Answers the change of describe_part.", inputSchema: { type: "object", properties: {} } },
  {
    name: "api_reference",
    description: `The journal API: methods of \`part\`, feature types and examples. Given a feature type: its parameters, the types they use expanded, and a working example; given a method of part: its signature; "part": every method. Given a topic, a whole subject with tested examples; topic "${LIST_TOPIC}" lists them with what each covers.`,
    inputSchema: { type: "object", properties: { feature: { type: "string" }, topic: { type: "string", enum: topicNames() } } },
  },
];

const NO_PART =
  'no part is open: run_journal works on a new empty part, shown in the window, and part.newPart("name") as its first call names it; or ask the user to open one';

const text = (value: string): LlmContent => ({ type: "text", text: value });
const failure = (message: string): LlmToolResult => ({ content: [text(message)], isError: true });
const argsOf = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const vector = (xyz: Vec3) => `(${xyz.map(formatNumber).join(" ")})`;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const defaultRun: NonNullable<LlmToolContext["run"]> = (source, language, call, print, options) =>
  language === "python" ? runPython(source, JOURNAL_METHODS, call, print) : runScript(source, JOURNAL_METHODS, call, print, options);

/** The feature id a face name starts with, `<type>:<id>:...` or `imported:<id>#n`; pieces and copies name their source after it. */
const featureOfName = (name: string): number | null => {
  const found = /^[A-Za-z]+:(\d+)[:#]/.exec(name);
  return found ? Number(found[1]) : null;
};

/** The tools on the part `context.doc()` answers at each call. Calls are taken one at a time. */
export function createLlmTools(context: LlmToolContext): LlmToolSet {
  const { engine } = context;
  const definitions = DEFINITIONS.filter((each) => each.name !== "render_view" || context.render !== undefined);
  let queue: Promise<unknown> = Promise.resolve();
  // Per part, the expressions added by runs that failed and were taken back, for the refusals that name them.
  const forgotten = new Map<number, Set<string>>();
  const forgottenOf = (doc: number): Set<string> => {
    const known = forgotten.get(doc) ?? new Set<string>();
    forgotten.set(doc, known);
    return known;
  };

  let requirements: Requirement[] = [];
  /** Runs the requirements; a trial value of `follows` leaves no step of Undo behind. */
  const judged = async (doc: number): Promise<RequirementResult[]> => {
    const displayed = context.displayed?.() ?? doc;
    const marks = new Map([[doc, await stepsOf(engine, doc)]]);
    const contextOf = async (assembly: boolean): Promise<CheckContext> => {
      const at = assembly ? displayed : doc;
      let mesh: Promise<Mesh> | null = null;
      return {
        client: engine,
        doc: at,
        state: await engine.documentState(at),
        api: journalSession(engine, at, context.host, { displayed }).api,
        mesh: () => (mesh ??= engine.tessellate(at, 0.01)),
        reread: () => engine.documentState(at),
        forget: () => void (mesh = null),
      };
    };
    try {
      return await evaluateRequirements(requirements, contextOf);
    } finally {
      if ((await stepsOf(engine, doc)) !== marks.get(doc)) await revertTo(engine, marks);
    }
  };

  let ledger: Map<number, number> | null = null;
  const note = (marks: ReadonlyMap<number, number>) => {
    if (ledger) for (const [doc, mark] of marks) if (!ledger.has(doc)) ledger.set(doc, mark);
  };

  /** The component of the displayed assembly whose part `doc` is, when it is the work part. */
  const workOf = async (doc: number, displayed: number) => {
    if (displayed === doc || !engine.assemblyStateInContext) return undefined;
    const assembly = await engine.assemblyStateInContext(displayed);
    if (assembly.workPart?.doc !== doc) return undefined;
    const path = assembly.workPart.occurrence;
    let level = assembly.components;
    let component;
    for (const id of path) {
      component = level.find((each) => each.id === id);
      level = component?.children ?? [];
    }
    return component ? { component: component.name, assembly: context.host.name } : undefined;
  };

  /** The name the displayed assembly's components give the part `doc`, as the Assembly Navigator shows it. */
  const partNameIn = async (displayed: number, doc: number): Promise<string | undefined> => {
    const all = (list: readonly { doc: number; partName: string; children: unknown[] }[]): { doc: number; partName: string }[] =>
      list.flatMap((each) => [each, ...all(each.children as typeof list)]);
    return all((await engine.assemblyState(displayed)).components).find((each) => each.doc === doc)?.partName;
  };

  /** `doc` the start of the run, the only one the selection belongs to. */
  const describe = async (doc: number, start = true): Promise<PartSummary> => {
    const state = await engine.documentState(doc);
    const mesh = state.bodies.length > 0 ? await engine.tessellate(doc, LINEAR_DEFLECTION) : null;
    const displayed = context.displayed?.() ?? context.doc() ?? doc;
    const results = new Map<string, Awaited<ReturnType<LlmEngine["resultsSummary"]>> | null>();
    // A study not solved is refused in words: it reads as not solved.
    for (const study of state.studies ?? []) results.set(study.name, await engine.resultsSummary(doc, study.name).catch(() => null));
    const work = await workOf(doc, displayed);
    const pmi = (state.pmi ?? []).length > 0 ? (await Promise.resolve().then(() => engine.listPmi(doc)).catch(() => [])).map(journalPmiOf) : undefined;
    const name = doc === displayed ? context.host.name : ((await partNameIn(displayed, doc)) ?? (state as Partial<PartDocumentState>).part?.name ?? `document ${doc}`);
    const drawn = (state as Partial<PartDocumentState>).drawing?.dimensions?.length ? (await engine.listDrawingDimensions(doc)).dimensions : [];
    return summarize(name, state, mesh, start ? (context.selection?.() ?? []) : [], { results, ...(work ? { work } : {}), ...(drawn.length > 0 ? { dimensions: drawn } : {}), ...(pmi ? { pmi } : {}) });
  };

  const solids = async (doc: number) => (await engine.documentState(doc)).bodies.filter((each) => !each.facet && (each.kind ?? "solid") === "solid").length;

  const entities = async (doc: number, names: string[]): Promise<string> => {
    const all: EntityNames = await engine.entityNames(doc);
    const features = new Map((await engine.documentState(doc)).features.map((each) => [each.id, each]));
    const types = new Map<string, string>();
    const typed = async (query: (each: string) => SelectQuery, kind: "face" | "edge", kinds: readonly string[]) => {
      const list = kind === "face" ? all.faces : all.edges;
      for (const each of kinds) for (const found of (await engine.selectQuery(query(each))).ids) types.set(`${kind} ${list[found - 1] ?? ""}`, each);
    };
    if (names.some((name) => all.faces.includes(name))) await typed((each) => ({ doc, kind: "face", surface: [each as Surface] }), "face", ["plane", "cylinder", "cone", "sphere", "torus"]);
    if (names.some((name) => all.edges.includes(name))) await typed((each) => ({ doc, kind: "edge", curve: [each as Curve] }), "edge", ["line", "circle"]);
    const lines: string[] = [];
    for (const name of names) {
      try {
        if (all.faces.includes(name)) {
          const ref = { type: "face" as const, name };
          const surface = types.get(`face ${name}`) ?? "other";
          const parts = [`face ${name}: ${surface}`];
          if (surface === "plane") parts.push(`normal ${vector((await engine.evaluatePlane(doc, { reference: ref })).normal)}`);
          if (surface === "cylinder" || surface === "cone" || surface === "torus" || surface === "sphere") {
            const axis = await engine.measureAxis(doc, ref);
            parts.push("centre" in axis ? `centre ${vector(axis.centre)}` : `axis ${vector(axis.point)} ${vector(axis.direction)}`);
          }
          if (surface === "cylinder" || surface === "sphere") parts.push(`radius ${formatNumber((await engine.measureRadius(doc, ref)).radius)}`);
          parts.push(`area ${formatNumber(await engine.measureArea(doc, ref))}`);
          const id = featureOfName(name);
          const feature = id === null ? undefined : features.get(id);
          if (feature) parts.push(`feature ${feature.id} ${feature.type}${feature.name ? ` "${feature.name}"` : ""}`);
          lines.push(parts.join(", "));
        } else if (all.edges.includes(name)) {
          const ref = { type: "edge" as const, name };
          const curve = types.get(`edge ${name}`) ?? "other";
          const parts = [`edge ${name}: ${curve}`];
          if (curve === "line") parts.push(`direction ${vector((await engine.evaluateAxis(doc, { reference: ref })).direction)}`);
          if (curve === "circle") {
            const axis = await engine.measureAxis(doc, ref);
            if (!("centre" in axis)) parts.push(`axis ${vector(axis.point)} ${vector(axis.direction)}`);
            parts.push(`radius ${formatNumber((await engine.measureRadius(doc, ref)).radius)}`);
          }
          parts.push(`length ${formatNumber(await engine.measureLength(doc, ref))}`);
          lines.push(parts.join(", "));
        } else if (all.vertices.includes(name)) {
          lines.push(`vertex ${name}`);
        } else {
          lines.push(`${name}: the part has no face, edge or vertex of this name`);
        }
      } catch (error) {
        lines.push(`${name}: ${messageOf(error)}`);
      }
    }
    return lines.join("\n");
  };

  const runJournal = async (doc: number, code: string, language: JournalLanguage, blank = false): Promise<LlmToolResult> => {
    const before = new Map<number, PartSummary>([[doc, await describe(doc)]]);
    const printed: string[] = [];
    const print = (line: string) => {
      printed.push(line);
      if (printed.length > PRINT_LINES) printed.shift();
    };
    const solidsBefore = await solids(doc);
    const displayed = context.displayed?.() ?? doc;
    const session = journalSession(engine, doc, context.host, { displayed, blank, reached: async (each) => void before.set(each, await describe(each, false)) });
    const { api, marks } = session;
    const lost = forgottenOf(doc);
    const checked = checkedApi(api, undefined, () => lost);
    const added: string[] = [];
    const call = (method: unknown, args: unknown) =>
      dispatch(checked, method, args).then((value) => {
        if (method === "addExpression" && Array.isArray(args) && typeof args[0] === "string") added.push(args[0]);
        return value;
      });
    // A failed run is taken back whole: what it did halfway would refuse its corrected retry at line 1.
    const ended = await asOneStep(
      engine,
      doc,
      async () => {
        const done = await recorder.silently(() => (context.run ?? defaultRun)(code, language, call, print, { settle: true, globals: { ...DATUM_GLOBALS } }).done);
        if (done.kind !== "done") {
          await revertTo(engine, marks);
          await session.restoreWorkPart();
          await session.discardMade();
        }
        return done;
      },
      marks,
    );
    note(marks);
    for (const name of added) {
      if (ended.kind === "done") lost.delete(name);
      else lost.add(name);
    }
    const outcome =
      ended.kind === "failed" ? { ...ended, message: explained(ended.message, { code, language, expressions: (await engine.documentState(doc)).expressions.map((each) => each.name), forgotten: lost }) } : ended;
    await context.changed?.(doc);
    const content = [text(statusOf(outcome))];
    if (printed.length > 0) content.push(text(`printed:\n${printed.join("\n")}`));
    const changes: { doc: number; head: string; change: string }[] = [];
    for (const [each, was] of before) {
      const now = await describe(each, each === doc);
      changes.push({ doc: each, head: now.head, change: summaryDiff(was, now) });
    }
    const [own, ...others] = changes as [(typeof changes)[number], ...typeof changes];
    if (outcome.kind !== "done" && changes.every((each) => each.change === "no change")) content.push(text(`nothing was kept; ${others.length > 0 ? "every document is" : "the part is"} as before this run`));
    else {
      const count = await solids(doc);
      content.push(text(`change:\n${own.change}${count > solidsBefore && count > 1 ? `\nthe part now has ${count} solid bodies` : ""}`));
      for (const each of others) if (each.change !== "no change") content.push(text(`change of ${each.head.split(",")[0]} (document ${each.doc}):\n${each.change}`));
    }
    if (outcome.kind === "done") {
      const added: { type: string; params: unknown }[] = [];
      for (const [each, was] of before) {
        const known = new Set(was.sections.flatMap((section) => section.lines.map((line) => line.key)));
        added.push(...(await engine.documentState(each)).features.filter((feature) => !known.has(`feature ${feature.id}`)));
      }
      const hint = repeatedHint(added);
      if (hint) content.push(text(hint));
    }
    if (requirements.length > 0) content.push(text(verdictLine(await judged(doc))));
    return { content, ...(outcome.kind === "done" ? {} : { isError: true }) };
  };

  const undo = async (doc: number): Promise<LlmToolResult> => {
    if (!(await engine.documentState(doc)).canUndo) return failure("nothing to undo");
    const before = await describe(doc);
    note(new Map([[doc, await stepsOf(engine, doc)]]));
    await engine.undo(doc);
    await context.changed?.(doc);
    return { content: [text(`change:\n${summaryDiff(before, await describe(doc))}`)] };
  };

  const strings = (value: unknown, what: string): string[] => {
    if (!Array.isArray(value) || value.some((each) => typeof each !== "string")) throw new Error(`${what} is a list of strings`);
    return value as string[];
  };

  const handle = async (name: string, given: Record<string, unknown>): Promise<LlmToolResult> => {
    if (!definitions.some((each) => each.name === name)) return failure(`no tool ${name}`);
    if (name === "api_reference") {
      if (given.feature !== undefined && typeof given.feature !== "string") return failure("feature is a string");
      if (given.topic !== undefined) {
        const answer = typeof given.topic === "string" ? topicText(given.topic) : null;
        return answer === null ? failure(unknownTopic(given.topic)) : { content: [text(answer)] };
      }
      return { content: [text(apiReference(given.feature))] };
    }
    const doc = context.doc();
    if (name === "set_requirements") {
      if (Array.isArray(given.checks) && given.checks.length === 0) {
        requirements = [];
        return { content: [text("requirements cleared")] };
      }
      const compiled = compileRequirements(given.checks);
      if (typeof compiled === "string") return failure(compiled);
      requirements = compiled;
      const set = `${compiled.length} requirement${compiled.length === 1 ? "" : "s"} set, checked after each run_journal`;
      return { content: [text(doc === null ? set : `${set}\n${verdictText(await judged(doc))}`)] };
    }
    if (name === "check_requirements") {
      if (requirements.length === 0) return failure('no requirements set: set_requirements({ checks: [{ "solids": 1 }, ...] }) first');
      return doc === null ? failure(NO_PART) : { content: [text(verdictText(await judged(doc)))] };
    }
    if (doc === null) {
      if (name === "describe_part") return { content: [text(NO_PART)] };
      if (name !== "run_journal") return failure(NO_PART);
    }
    if (name === "run_journal") {
      if (typeof given.code !== "string" || given.code.trim() === "") return failure("code is the text of a journal");
      const language = given.language ?? "javascript";
      if (language !== "javascript" && language !== "python") return failure("language is javascript or python");
      if (doc !== null) return runJournal(doc, given.code, language);
      const created = await context.host.createPart("model1", "mm");
      await context.changed?.(created);
      return runJournal(created, given.code, language, true);
    }
    if (doc === null) return failure(NO_PART);
    switch (name) {
      case "describe_part":
        return { content: [text(withParametricLine(summaryText(await describe(doc)), await engine.documentState(doc)))] };
      case "describe_entities": {
        const names = strings(given.names, "names");
        if (names.length === 0 || names.length > ENTITIES) return failure(`names holds 1 to ${ENTITIES} names`);
        return { content: [text(await entities(doc, names))] };
      }
      case "undo":
        return undo(doc);
      case "render_view": {
        const render = context.render as NonNullable<LlmToolContext["render"]>;
        if (!(RENDER_VIEWS as readonly unknown[]).includes(given.view)) return failure(`view is ${RENDER_VIEWS.join(", ")}`);
        const highlight = given.highlight === undefined ? [] : strings(given.highlight, "highlight");
        // The window shows the displayed assembly whole, its work part in place among the other components.
        const drawn = await render({ doc: context.displayed?.() ?? doc, view: given.view as RenderView, labels: given.labels === true, highlight });
        return { content: [{ type: "image", mimeType: "image/png", data: drawn.png }, ...(drawn.legend === undefined ? [] : [text(drawn.legend)])] };
      }
    }
    return failure(`no tool ${name}`);
  };

  return {
    definitions,
    call(name, args) {
      const result = queue.then(() => handle(name, argsOf(args))).catch((error: unknown) => failure(messageOf(error)));
      queue = result;
      return result;
    },
    track(given) {
      ledger = given;
    },
    async verdict() {
      const doc = context.doc();
      if (requirements.length === 0 || doc === null) return { set: requirements.length > 0, failing: null };
      const results = await judged(doc);
      return { set: true, failing: results.every((each) => each.pass) ? null : verdictText(results) };
    },
  };
}
