// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DocumentState, LaidDimension } from "../engine/types";
import { summarize, summaryDiff, summaryText } from "./describe";
import { createLlmTools, type LlmEngine } from "./tools";
import { LIST_TOPIC, type ReferenceTopic, topicList, TOPICS, topicText, unknownTopic, workshopMap } from "./topics";

const identity = (z = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z, 1];
const component = (id: number, name: string, extra: Record<string, unknown> = {}) => ({ id, path: [id], name, partName: "plate", doc: 7, loaded: true, suppressed: false, matrix: identity(), children: [], ...extra });

/** An assembly of two plates, the lower fixed, the upper held by a touch: what doc.state gives of it. */
const assemblyState = (upperZ = 10) =>
  ({
    features: [],
    bodies: [],
    expressions: [],
    units: "mm",
    current: 0,
    assembly: {
      components: [component(1, "lower", { position: "fixed" }), component(2, "upper", { position: "partiallyConstrained", dof: { count: 2 }, matrix: identity(upperZ) })],
      constraints: [
        { id: 1, type: "fix", a: { occurrence: [1] }, suppressed: false, status: "solved", message: "" },
        { id: 2, type: "touchAlign", a: { occurrence: [2] }, b: { occurrence: [1] }, suppressed: false, status: "solved", message: "" },
      ],
      solved: true,
      dof: 2,
    },
  }) as unknown as DocumentState;

describe("the summary of the other workshops", () => {
  it("says an assembly's kind, components with their placement, constraints between them and the freedom left", () => {
    expect(summaryText(summarize("stack", assemblyState(), null, []))).toBe(
      [
        "assembly stack, mm",
        "components (2):",
        '  1 "lower" of "plate", fixed, at (0 0 0)',
        '  2 "upper" of "plate", partiallyConstrained 2 dof, at (0 0 10)',
        "constraints (2):",
        '  1 fix "lower": solved',
        '  2 touchAlign "upper" to "lower": solved',
        "assembly (1):",
        "  solved, 2 degrees of freedom left",
      ].join("\n"),
    );
    expect(summaryDiff(summarize("stack", assemblyState(30), null, []), summarize("stack", assemblyState(), null, []))).toBe(
      ['- component: 2 "upper" of "plate", partiallyConstrained 2 dof, at (0 0 30)', '+ component: 2 "upper" of "plate", partiallyConstrained 2 dof, at (0 0 10)'].join("\n"),
    );
  });

  it("names the work part's component and assembly in the head", () => {
    const part = { features: [], bodies: [], expressions: [], units: "mm", current: 0 } as unknown as DocumentState;
    expect(summarize("plate", part, null, [], { work: { component: "upper", assembly: "stack" } }).head).toBe('part plate, mm, the work part: component "upper" of assembly "stack"');
  });

  it("gives sheet metal, materials, studies with their results, PMI, and a drawing's sheets and views, each only when there is one", () => {
    const body = { name: "1", kind: "solid", feature: 1, firstFace: 1, stats: { volume: 1, area: 1, faces: 6, edges: 12, valid: true }, material: { name: "Steel", source: "body", density: 7850, densitySource: "material" } };
    const state = {
      features: [
        { id: 1, type: "sheetTab", params: {}, suppressed: false, error: "", info: { sheetMetal: { thickness: 2.5, bends: [] } } },
        { id: 3, type: "sheetFlange", params: { length: "h", angle: 60 }, suppressed: false, error: "", info: { sheetMetal: { thickness: 2.5, bends: [{}] } } },
        { id: 4, type: "sheetHem", params: { length: 8 }, suppressed: false, error: "", info: { sheetMetal: { thickness: 2.5, bends: [{}] } } },
        { id: 2, type: "sheetFlatPattern", params: {}, suppressed: false, error: "", info: { flatPattern: { bends: [{}, {}], curves: [{ kind: "exterior", type: "polyline", points: [[0, 0], [120.5, 0], [120.5, 50], [0, 50], [0, 0]] }] } } },
      ],
      bodies: [body],
      expressions: [],
      units: "mm",
      current: 0,
      sheetMetal: { thickness: 2, radius: 3, reliefDepth: 1, reliefWidth: 1, neutralFactor: 0.44 },
      materials: { local: [], part: "Aluminium" },
      studies: [{ name: "Static", type: "linearStatics", bodies: [], mesh: { size: null }, constraints: [{ name: "F", type: "fixed", faces: ["a"] }], loads: [{ name: "L", type: "force", faces: ["b", "c"], mode: "normal", magnitude: 500 }] }],
      pmi: [{ name: "D1", type: "linear", refs: [{ type: "face", name: "box:1:xmin" }, { type: "face", name: "box:1:xmax" }] }],
      drawing: { sheets: [{ id: 1, name: "Sheet 1", width: 420, height: 297, scale: 1 }], views: [{ id: 3, name: "Front", type: "base", sheet: 1 }] },
    } as unknown as DocumentState;
    const results = new Map([["Static", { type: "linearStatics", current: true, fields: { displacement: { max: 0.012 }, vonMises: { max: 45.6e6 } } }]]) as never;
    const text = summaryText(summarize("bracket", state, null, [], { results }));
    expect(text.split("\n")[0]).toBe("drawing bracket, mm");
    for (const line of [
      "sheet metal (4):\n  thickness 2.5, bend radius 3, neutral factor 0.44, 4 sheet metal features, 2 bends\n  3 flange length h, angle 60\n  4 hem length 8, angle 180\n  flat pattern feature 2, 2 bends, blank 120.5 x 50",
      'materials (2):\n  part: "Aluminium"\n  body 1: "Steel"',
      'studies (1):\n  "Static" linearStatics, bodies all, material "Steel", constraints: fixed on 1 face, loads: force 500 N on 2 faces, mesh auto, results current: displacement max 0.012 mm, von Mises max 45.6 MPa',
      'pmi (2):\n  1 linear\n  "D1" linear on face box:1:xmin, face box:1:xmax',
      'sheets (1):\n  1 "Sheet 1" 420 x 297 mm, scale 1, 1 view',
      'views (1):\n  3 "Front" base on "Sheet 1"',
    ])
      expect(text).toContain(line);
    expect(summaryText(summarize("bracket", { ...state, studies: [state.studies![0]!] }, null, [])).includes("not solved")).toBe(true);
    const bare = summaryText(summarize("p", { features: [], bodies: [], expressions: [], units: "mm", current: 0, sheetMetal: state.sheetMetal, materials: { local: [], part: null }, studies: [], pmi: [] } as unknown as DocumentState, null, []));
    expect(bare).toBe("part p, mm");
  });
});

describe("the topics of api_reference", () => {
  it("are read from the files of the topics folder, each named once with a one-line summary and its examples in its text", () => {
    expect(TOPICS.map((each) => each.name)).toEqual(["appearance", "assemblies", "drafting", "files", "history", "layers", "parametric", "pmi", "profiles", "recipes", "requirements", "shapes", "sheetmetal", "simulation", "terms"]);
    for (const topic of TOPICS) {
      expect(topic.summary).not.toMatch(/\n/);
      const text = topic.text();
      for (const example of topic.examples) expect(text, `${topic.name}: ${example.title}`).toContain(example.code);
    }
  });

  it('list themselves under "workshops", and an unknown one is refused with the list', () => {
    const extra: ReferenceTopic = { name: "welding", summary: "weld beads and their symbols", workshop: "welds", text: () => "welding text", examples: [] };
    const topics = [...TOPICS, extra];
    expect(topicText(LIST_TOPIC, topics)).toBe(topicList(topics));
    expect(topicList(topics)).toContain("- welding (welds): weld beads and their symbols");
    expect(topicText("welding", topics)).toBe("welding text");
    expect(topicText("nope", topics)).toBeNull();
    expect(unknownTopic("nope", topics)).toMatch(/^no topic nope; topic is workshops, appearance, assemblies, drafting, files, history, layers, parametric, pmi, profiles, recipes, requirements, shapes, sheetmetal, simulation, terms, welding\nTopics of api_reference/);
    expect(workshopMap(topics)).toContain("welding (welds)");
    expect(workshopMap([TOPICS.find((each) => each.name === "recipes")!])).toBe("");
  });

  it("are what the api_reference tool takes and refuses", async () => {
    const tools = createLlmTools({ engine: {} as LlmEngine, doc: () => null, host: { name: "p", save: async () => {}, createPart: async () => 1, show: async () => {} } });
    const schema = tools.definitions.find((each) => each.name === "api_reference")?.inputSchema.properties.topic as { enum: string[] };
    expect(schema.enum).toEqual(["workshops", "appearance", "assemblies", "drafting", "files", "history", "layers", "parametric", "pmi", "profiles", "recipes", "requirements", "shapes", "sheetmetal", "simulation", "terms"]);
    expect((await tools.call("api_reference", { topic: "assemblies" })).content[0]).toMatchObject({ text: expect.stringContaining("part.setWorkPart(") });
    expect((await tools.call("api_reference", { topic: "workshops" })).content[0]).toMatchObject({ text: expect.stringContaining("- assemblies (assemblies): ") });
    const refused = await tools.call("api_reference", { topic: "welding" });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]).toMatchObject({ text: expect.stringMatching(/^no topic welding; topic is workshops, /) });
  });
});

describe("the summary of a drawing's dimensions", () => {
  it("gives each with its type, value, text and view, a retained one marked", () => {
    const state = { features: [], bodies: [], expressions: [], units: "mm", current: 0, drawing: { sheets: [{ id: 1, name: "Sheet 1", width: 420, height: 297, scale: 1 }], views: [{ id: 1, name: "Top", type: "base", sheet: 1 }] } } as unknown as DocumentState;
    const dimensions = [
      { id: 1, view: 1, type: "horizontal", value: 100, text: "100", state: "upToDate" },
      { id: 2, view: 1, type: "diameter", value: 20.0000004, text: "Ø20", state: "retained" },
    ] as unknown as LaidDimension[];
    expect(summaryText(summarize("plate-drawing", state, null, [], { dimensions }))).toContain('dimensions (2):\n  1 horizontal 100 "100" in view 1\n  2 diameter 20 "Ø20" in view 1 retained');
  });
});
