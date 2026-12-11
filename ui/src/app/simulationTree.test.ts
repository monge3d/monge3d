// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { ContactRegion, FieldRange, MeshState, ModalSummary, ResultField, SimulationStudy, StaticSummary } from "../engine/types";
import { newStudy, withItem } from "./simulationModel";
import { denoise, FOLDED_FROM, flatten, focusOf, isExpanded, lineOfBody, modeTable, nodeById, nodeDetails, regionLabel, studyTree, type TreeFacts } from "./simulationTree";

const block = { name: "1", feature: 1, firstFace: 1, faceCount: 6, firstEdge: 1, edgeCount: 12, firstVertex: 1, vertexCount: 8, kind: "solid" as const, material: { name: "Steel" } };
const quality = { aspectMax: 4.2, aspectMean: 1.8, poor: 0, jacobianMin: 0.7, straightened: 3 };
const meshed: MeshState = { meshed: true, current: true, threads: 1, studyBodies: ["1"], failed: [], bodies: [{ body: "1", size: 2, seconds: 1, nodes: 900, elements: 400, quality }] };

function held(): SimulationStudy {
  const study = newStudy("Study 1", []);
  return withItem(withItem(study, { name: "Fixed(1)", type: "fixed", faces: ["face:box:1:xmin"] }, "constraint"), { name: "Force(1)", type: "force", faces: ["face:box:1:xmax"], mode: "direction", direction: [0, 0, -1], magnitude: 100 }, "load");
}

const region = (patch: Partial<ContactRegion> = {}): ContactRegion => ({ id: "auto:A|B", key: ["A", "B"], scope: "automatic", type: "bonded", name: "", suppressed: false, flipped: false, searchDistance: 0.01, contact: { faces: ["A/1"], bodies: [{ body: "A", piece: 0 }], area: 100 }, target: { faces: ["B/2"], bodies: [{ body: "B", piece: 0 }], area: 100 }, ...patch });

const facts = (patch: Partial<TreeFacts> = {}): TreeFacts => ({ study: held(), bodies: [block], mesh: meshed, results: null, summary: null, regions: [], problems: [], error: "", hidden: new Set(), ...patch });

describe("The Simulation Navigator tree", () => {
  it("has one group per step and one line per object, the mesh statistics left to the details", () => {
    const tree = studyTree(facts(), (name) => `Body ${name}`);
    expect(tree.map((node) => node.label)).toEqual(["Material", "Mesh", "Constraints", "Loads", "Solution", "Results"]);
    const mesh = tree.find((node) => node.id === "mesh")!;
    expect(mesh.children.map((node) => [node.label, node.status])).toEqual([["Body 1", "done"]]);
    expect(tree.find((node) => node.id === "constraints")!.children.map((node) => node.id)).toEqual(["constraints/Fixed(1)"]);
    expect(tree.find((node) => node.id === "loads")!.children.map((node) => node.label)).toEqual(["Force(1)"]);
    expect(tree.find((node) => node.id === "material")!.children.map((node) => [node.label, node.status, node.note])).toEqual([["Body 1", "done", "Steel"]]);
    const bare = studyTree({ ...facts(), bodies: [{ ...block, material: {} }] }, (name) => `Body ${name}`).find((node) => node.id === "material")!.children[0]!;
    expect([bare.status, bare.note]).toEqual(["done", "Steel S235JR (Default)"]);
    expect(nodeDetails(bare, { study: held(), summary: null, units: "mm", bodyLabel: (name) => name })).toEqual([{ label: "Material", value: "Steel S235JR (Default)" }]);
    const rows = nodeDetails(mesh.children[0]!, { study: held(), summary: null, units: "mm", bodyLabel: (name) => name });
    expect(Object.fromEntries(rows.map((row) => [row.label, row.value]))).toMatchObject({ Nodes: "900", Elements: "400", "Element Size": "2 mm", "Aspect Ratio Max": "4.2", Straightened: "3" });
  });

  it("shows each body's state on its line under Mesh while the study is meshed", () => {
    const tree = studyTree(facts({ meshStates: { "1": "done", "2": "meshing", "3": "waiting", "4": "failed" } }), (name) => `Body ${name}`);
    const lines = tree.find((node) => node.id === "mesh")!.children;
    expect(lines.map((node) => [node.label, node.meshing, node.status])).toEqual([
      ["Body 1", "done", "done"],
      ["Body 2", "meshing", "missing"],
      ["Body 3", "waiting", "missing"],
      ["Body 4", "failed", "error"],
    ]);
    expect(lines[0]!.object).toMatchObject({ kind: "meshBody", body: { body: "1", elements: 400 } });
    expect(studyTree(facts()).find((node) => node.id === "mesh")!.children[0]!.meshing).toBeUndefined();
  });

  it("puts one contact region per pair of bodies under Connections, named by its definition until renamed", () => {
    const tree = studyTree(facts({ gluing: { regions: 2, assembly: true }, regions: [region(), region({ id: "manual:1", scope: "manual", type: "frictionless", name: "Shim" })] }), (name) => `Solid Body "${name}"`);
    expect(tree.map((node) => node.id)).toEqual(["material", "mesh", "objects", "constraints", "loads", "solution", "results"]);
    const objects = tree.find((node) => node.id === "objects")!;
    expect(objects.label).toBe("Connections");
    expect(objects.children.map((node) => [node.label, node.counted])).toEqual([["Contacts", true]]);
    expect(objects.children[0]!.children.map((node) => [node.id, node.label])).toEqual([
      ["connection/auto:A|B", "Bonded - A To B"],
      ["connection/manual:1", "Shim"],
    ]);
    expect(tree.find((node) => node.id === "material")!.children).toEqual([]);
  });

  it("details a region by its bodies, face counts and areas, type and formulation; a suppressed one is greyed", () => {
    const suppressed = region({ suppressed: true, target: { faces: ["B/2", "B/3"], bodies: [{ body: "B", piece: 2 }, { body: "C", piece: 0 }], area: 150 } });
    const line = studyTree(facts({ gluing: { regions: 1 }, regions: [suppressed] })).find((node) => node.id === "objects")!.children[0]!.children[0]!;
    expect(line.label).toBe("Bonded - A To Multiple");
    expect(line.hidden).toBe(true);
    expect(Object.fromEntries(nodeDetails(line, { study: held(), summary: null, units: "mm", bodyLabel: (name) => name }).map((row) => [row.label, row.value]))).toEqual({
      "Scope Mode": "Automatic",
      "Contact Bodies": "A",
      Contact: "1 face, 100 mm²",
      "Target Bodies": "B piece 2, C",
      Target: "2 faces, 150 mm²",
      Type: "Bonded",
      Formulation: "Program Controlled (Mortar Tie)",
      Suppressed: "Yes",
    });
    const group = studyTree(facts({ gluing: { regions: 1 }, regions: [suppressed] })).find((node) => node.id === "objects")!.children[0]!;
    expect(Object.fromEntries(nodeDetails(group, { study: held(), summary: null, units: "mm", bodyLabel: (name) => name, tolerance: 0.01 }).map((row) => [row.label, row.value]))).toMatchObject({ "Tolerance Value": "0.01 mm", "Group By": "Bodies" });
    expect(regionLabel(region({ type: "frictionless" }))).toBe("Frictionless - A To B");
  });

  it("shows in the view what a line stands for: a body, the faces of a load or a support, the two sides of a region or of every region of a group", () => {
    const side = (faces: string[]) => ({ faces, bodies: [], area: 1 });
    const given = region({ id: "manual:1", scope: "manual", contact: side(["box:3:ymax"]), target: side(["box:4:ymin", "box:4:zmin"]) });
    const off = region({ id: "auto:C|D", suppressed: true, contact: side(["C/1"]), target: side(["D/1"]) });
    const tree = studyTree(facts({ gluing: { regions: 3 }, regions: [region(), given, off] }));
    const focus = (id: string) => focusOf(nodeById(tree, id)!);
    expect(focus("mesh/1")).toEqual({ kind: "bodies", bodies: ["1"] });
    expect(focus("material/1")).toEqual({ kind: "bodies", bodies: ["1"] });
    expect(focus("loads/Force(1)")).toEqual({ kind: "faces", faces: ["face:box:1:xmax"], bodies: [] });
    expect(focus("constraints/Fixed(1)")).toEqual({ kind: "faces", faces: ["face:box:1:xmin"], bodies: [] });
    expect(focus("connection/auto:A|B")).toEqual({ kind: "sides", source: ["A/1"], target: ["B/2"] });
    expect(focus("connection/manual:1")).toEqual({ kind: "sides", source: ["box:3:ymax"], target: ["box:4:ymin", "box:4:zmin"] });
    expect(focus("connection/auto:C|D")).toEqual({ kind: "sides", source: ["C/1"], target: ["D/1"] });
    expect(focus("gluing")).toEqual({ kind: "sides", source: ["A/1", "box:3:ymax"], target: ["B/2", "box:4:ymin", "box:4:zmin"] });
    expect(focus("objects")).toEqual(focus("gluing"));
    expect([focus("mesh"), focus("loads"), focus("solution")]).toEqual([null, null, null]);
  });

  it("finds the line of a body picked in the view: its mesh, else its material", () => {
    expect(lineOfBody(studyTree(facts()), "1")).toBe("mesh/1");
    expect(lineOfBody(studyTree(facts({ mesh: null })), "1")).toBe("material/1");
    expect(lineOfBody(studyTree(facts()), "9")).toBeNull();
  });

  it("has no Simulation Objects for a single solid", () => {
    expect(studyTree(facts()).some((node) => node.id === "objects")).toBe(false);
  });

  it("marks a body that could not be meshed and a solution with problems as failed", () => {
    const failed: MeshState = { ...meshed, failed: [{ body: "1", message: "1 could not be meshed" }], bodies: [{ body: "1", size: 2, seconds: 1, error: "1 could not be meshed" }] };
    const tree = studyTree(facts({ mesh: failed, problems: ["Body 1 is free"] }));
    expect(tree.find((node) => node.id === "mesh")!.children[0]!.status).toBe("error");
    const solution = tree.find((node) => node.id === "solution")!;
    expect(solution.status).toBe("error");
    expect(solution.children.map((node) => node.label)).toEqual(["Body 1 is free"]);
  });

  it("lists nothing under a mesh not made yet, and hides the items asked", () => {
    const tree = studyTree(facts({ mesh: null, hidden: new Set(["Fixed(1)"]) }));
    expect(tree.find((node) => node.id === "mesh")!.children).toEqual([]);
    const constraints = tree.find((node) => node.id === "constraints")!;
    expect(constraints.hidden).toBe(true);
    expect(constraints.children[0]!.hidden).toBe(true);
    expect(tree.find((node) => node.id === "loads")!.hidden).toBe(false);
  });

  it("lists every study body under Mesh with its own state: meshed, out of date or not meshed", () => {
    const partial: MeshState = {
      meshed: false,
      current: false,
      threads: 1,
      studyBodies: ["1", "2", "3"],
      failed: [],
      bodies: [
        { body: "1", size: 2, seconds: 1, nodes: 900, elements: 400, quality, current: true },
        { body: "3", size: 2, seconds: 1, nodes: 90, elements: 40, quality, current: false },
      ],
    };
    const tree = studyTree(facts({ mesh: partial }), (name) => `Body ${name}`);
    const mesh = tree.find((node) => node.id === "mesh")!;
    expect(mesh.status).toBe("missing");
    expect(mesh.children.map((node) => [node.label, node.status])).toEqual([
      ["Body 1", "done"],
      ["Body 2", "missing"],
      ["Body 3", "missing"],
    ]);
    const details = (k: number) => nodeDetails(mesh.children[k]!, { study: held(), summary: null, units: "mm", bodyLabel: (name) => name });
    expect(details(1)).toEqual([{ label: "Status", value: "Not meshed" }]);
    expect(details(2)[0]).toEqual({ label: "Status", value: "Out of date", error: true });
    expect(details(0)[0]).toEqual({ label: "Nodes", value: "900" });
  });

  it("lists the modes of a modal study under Results, each with its mass participation in the details", () => {
    const summary: ModalSummary & { current: boolean } = {
      type: "modal",
      modes: [
        { mode: 1, frequency: 120.5, rigid: false, effectiveMass: [0.1, 0, 0], participation: [0.6131, 0, 0.02] },
        { mode: 2, frequency: 340, rigid: false, effectiveMass: [0, 0.1, 0], participation: [0, 0.5, 0] },
      ],
      mass: 1,
      participationTotal: [0.6131, 0.5, 0.02],
      rigidModes: 0,
      freeBodies: [],
      unknowns: 2700,
      method: "lanczos",
      iterations: 40,
      residual: 1e-9,
      shift: 0,
      threads: 1,
      seconds: 1.5,
      current: true,
    };
    const study = { ...newStudy("Study 1", [], { count: 2, low: null, high: null }, "modal") };
    const tree = studyTree(facts({ study, results: summary, summary }));
    const results = tree.find((node) => node.id === "results")!;
    expect(results.children.map((node) => node.label)).toEqual(["Mode 1, 120.5 Hz", "Mode 2, 340 Hz"]);
    expect(results.children.map((node) => node.status)).toEqual(["done", "done"]);
    const stale = { ...summary, current: false };
    const outOfDate = studyTree(facts({ study, results: stale, summary: stale })).find((node) => node.id === "results")!;
    // Results of an earlier solve are kept and marked out of date, not shown as missing.
    expect(outOfDate.children.map((node) => node.status)).toEqual(["stale", "stale"]);
    expect(outOfDate.status).toBe("stale");
    const rows = nodeDetails(results.children[0]!, { study, summary, units: "mm", bodyLabel: (name) => name });
    expect(rows.find((row) => row.label === "Mass X")?.value).toBe("61.3 %");
    const solution = nodeDetails(tree.find((node) => node.id === "solution")!, { study, summary, units: "mm", bodyLabel: (name) => name });
    expect(Object.fromEntries(solution.map((row) => [row.label, row.value]))).toMatchObject({ Unknowns: "2700", Solver: "Lanczos", Iterations: "40", Time: "1.5 s" });
  });

  it("lists a Force Reaction per support under Results, and the total reaction against the applied loads in the solution", () => {
    const range: FieldRange = { unit: "mm", min: 0, max: 1, minAt: { body: "1", point: [0, 0, 0] }, maxAt: { body: "1", point: [0, 0, 0] } };
    const fields = Object.fromEntries((["displacement", "displacementX", "displacementY", "displacementZ", "vonMises", "principal1", "principal2", "principal3"] as ResultField[]).map((field) => [field, range])) as StaticSummary["fields"];
    const contacts = [{ name: "Shim", id: "manual:1", normalForce: [0, 0, -30] as [number, number, number] }];
    const summary: StaticSummary & { current: boolean } = {
      type: "linearStatics",
      fields,
      contact: { iterations: 3, steps: [{ penetration: 1e-4, forceChange: 0.001, closed: 10, changed: 0 }], contacts },
      reactions: [
        { constraint: "Fixed(1)", force: [3, 0, 40] },
        { constraint: "Fixed(2)", force: [-3, 0, 60] },
      ],
      reactionTotal: [0, 0, 100],
      applied: [0, 0, -100],
      torqueAxes: [],
      unknowns: 900,
      method: "cholmod",
      iterations: 0,
      residual: 1e-12,
      threads: 1,
      seconds: 0.4,
      current: true,
    };
    const study = held();
    const tree = studyTree(facts({ study, results: summary, summary, gluing: { regions: 1 }, regions: [region({ id: "manual:1", scope: "manual", type: "frictionless", name: "Shim" })] }));
    const results = tree.find((node) => node.id === "results")!;
    expect(results.children.slice(-2).map((node) => node.label)).toEqual(["Force Reaction (Fixed(1))", "Force Reaction (Fixed(2))"]);
    const details = (id: string, units: "mm" | "in" = "mm") => Object.fromEntries(nodeDetails(flatten(tree).find((node) => node.id === id)!, { study, summary, units, bodyLabel: (name) => name }).map((row) => [row.label, row.value]));
    expect(details("results/reaction/Fixed(1)")).toEqual({ "Boundary Condition": "Fixed(1)", "X Axis": "3 N", "Y Axis": "0 N", "Z Axis": "40 N", Total: "40.11 N" });
    expect(details("solution")).toMatchObject({ "Total Reaction": "0, 0, 100 N", "Applied Loads": "0, 0, -100 N" });
    expect(details("solution", "in")["Total Reaction"]).toBe("0, 0, 22.48 lbf");
    expect(details("connection/manual:1")).toMatchObject({ "Normal Force Z Axis": "-30 N", "Normal Force": "30 N" });
  });

  it("tabulates a modal solution: frequency, effective mass per direction and cumulative mass ratio, closed by the totals", () => {
    const summary: ModalSummary = {
      type: "modal",
      modes: [
        { mode: 1, frequency: 120.5, rigid: false, effectiveMass: [0.6, 0, 0.02], participation: [0.6, 0, 0.02] },
        { mode: 2, frequency: 340, rigid: false, effectiveMass: [0.25, 0.5, 0], participation: [0.25, 0.5, 0] },
      ],
      mass: 1,
      participationTotal: [0.85, 0.5, 0.02],
      rigidModes: 0,
      freeBodies: [],
      unknowns: 2700,
      method: "lanczos",
      iterations: 40,
      residual: 1e-9,
      shift: 0,
      threads: 1,
      seconds: 1.5,
    };
    const table = modeTable(summary);
    expect(table.columns).toEqual(["Mode", "Frequency (Hz)", "Mass X (kg)", "Mass Y (kg)", "Mass Z (kg)", "Ratio X (%)", "Ratio Y (%)", "Ratio Z (%)"]);
    expect(table.rows).toEqual([
      ["1", "120.5", "0.6", "0", "0.02", "60.0", "0.0", "2.0"],
      ["2", "340", "0.25", "0.5", "0", "85.0", "50.0", "2.0"],
      ["Total", "", "0.85", "0.5", "0.02", "85.0", "50.0", "2.0"],
    ]);
  });

  it("shows a value below a millionth of the largest of its set as 0, others to four significant digits", () => {
    expect(denoise([8.859e-11, 0.09603, -3.457e-9, 1.2e-7])).toEqual([0, 0.09603, 0, 1.2e-7]);
    expect(denoise([0, 0, 0])).toEqual([0, 0, 0]);
    const summary: ModalSummary = {
      type: "modal",
      modes: [
        { mode: 1, frequency: 838.94, rigid: false, effectiveMass: [8.859e-11, 3.457e-9, 0.0123456], participation: [0, 0, 0.61] },
        { mode: 2, frequency: 1634.2, rigid: false, effectiveMass: [7.107e-11, 0.09603, 1.8e-12], participation: [0, 0.6, 0] },
      ],
      mass: 0.16,
      participationTotal: [0, 0.6, 0.61],
      rigidModes: 0,
      freeBodies: [],
      unknowns: 2700,
      method: "lanczos",
      iterations: 40,
      residual: 1e-9,
      shift: 0,
      threads: 1,
      seconds: 1.5,
    };
    expect(modeTable(summary).rows).toEqual([
      ["1", "838.9", "0", "0", "0.01235", "0.0", "0.0", "61.0"],
      ["2", "1634", "0", "0.09603", "0", "0.0", "60.0", "61.0"],
      ["Total", "", "0", "0.09603", "0.01235", "0.0", "60.0", "61.0"],
    ]);
  });

  it("finds every node by its id, and folds a group of many lines until the user opens it", () => {
    const bodies = Array.from({ length: FOLDED_FROM }, (_, k) => ({ ...block, name: String(k + 1) }));
    const many: MeshState = { ...meshed, studyBodies: bodies.map((body) => body.name), bodies: bodies.map((body) => ({ body: body.name, size: 2, seconds: 1, nodes: 10, elements: 4 })) };
    const tree = studyTree(facts({ bodies, mesh: many }));
    const mesh = tree.find((node) => node.id === "mesh")!;
    expect(flatten(tree).some((node) => node.id === `mesh/${FOLDED_FROM}`)).toBe(true);
    expect(isExpanded(mesh, new Map())).toBe(false);
    expect(isExpanded(mesh, new Map([["mesh", true]]))).toBe(true);
    expect(isExpanded(tree.find((node) => node.id === "loads")!, new Map())).toBe(true);
    expect(isExpanded(tree.find((node) => node.id === "loads")!, new Map([["loads", false]]))).toBe(false);
  });
});

describe("Suppressed constraints and loads", () => {
  it("stay listed, greyed and marked, and count for nothing in the guided flow", () => {
    const study = held();
    const suppressed = { ...study, loads: study.loads.map((item) => ({ ...item, suppressed: true })) };
    const tree = studyTree(facts({ study: suppressed }));
    const loads = tree.find((node) => node.id === "loads")!;
    expect(loads.children.map((node) => [node.label, node.status, node.hidden, node.suppressed])).toEqual([["Force(1)", null, true, true]]);
    expect(loads.status).toBe("missing");
    expect(nodeDetails(loads.children[0]!, { study: suppressed, summary: null, units: "mm", bodyLabel: (name) => name }).find((row) => row.label === "Suppressed")?.value).toBe("Yes");
  });

  it("stays suppressed when edited from its dialog", () => {
    const study = held();
    const suppressed = { ...study, loads: study.loads.map((item) => ({ ...item, suppressed: true })) };
    const edited = withItem(suppressed, { name: "Force(1)", type: "force", faces: ["face:box:1:xmax"], mode: "normal", magnitude: 50 }, "load");
    expect(edited.loads[0]).toMatchObject({ mode: "normal", suppressed: true });
  });
});
