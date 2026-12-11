// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Body, DocumentState, Feature, MeshState, MeshSurface, SimulationStudy } from "../engine/types";
import {
  ANALYSIS_LABELS,
  bodiesKept,
  connectionsKey,
  placedPatches,
  animationPhase,
  arrow,
  COUPLED_FIELDS,
  deformationFactor,
  deformed,
  faceBoundaries,
  joinSurfaces,
  meshProgressStart,
  meshProgressStep,
  fieldShown,
  fieldUnit,
  formatValue,
  itemSummary,
  legendDigits,
  withBodyLabels,
  legendValues,
  loadDirection,
  modeLabel,
  meshFailureStatus,
  newStudy,
  nextItemName,
  nextNode,
  nextStudyName,
  normalized,
  animationRange,
  contourFactor,
  scaledRange,
  probe,
  percent,
  quantityLabel,
  SHAPE_FIELDS,
  STANDARD_GRAVITY,
  spreadVertices,
  studyNodes,
  temperatureShown,
  temperatureStored,
  THERMAL_FIELDS,
  toShown,
  toStored,
  withItem,
  withoutItem,
} from "./simulationModel";

const block = { name: "1", feature: 1, firstFace: 1, faceCount: 6, firstEdge: 1, edgeCount: 12, firstVertex: 1, vertexCount: 8, kind: "solid" as const };
const meshed: MeshState = { meshed: true, current: true, threads: 1, studyBodies: ["1"], failed: [], bodies: [{ body: "1", size: 2, seconds: 1, nodes: 900, elements: 400 }] };

function ready(): SimulationStudy {
  const study = newStudy("Study 1", []);
  return withItem(withItem(study, { name: "Fixed(1)", type: "fixed", faces: ["face:box:1:xmin"] }, "constraint"), { name: "Force(1)", type: "force", faces: ["face:box:1:xmax"], mode: "direction", direction: [0, 0, -1], magnitude: 100 }, "load");
}

describe("Simulation units", () => {
  it("keeps MPa, N·mm and mm/s² of a part in millimetres in SI, and shows them back", () => {
    expect(toStored("pressure", 2, "mm")).toBe(2e6);
    expect(toStored("torque", 1000, "mm")).toBeCloseTo(1, 12);
    expect(toStored("acceleration", 9806.65, "mm")).toBeCloseTo(9.80665, 9);
    expect(toShown("pressure", 2e6, undefined)).toBe(2);
    expect(quantityLabel("pressure", "mm")).toBe("MPa");
  });

  it("shows pound-force and psi in a part in inches", () => {
    expect(toShown("force", 4.4482216152605, "in")).toBeCloseTo(1, 12);
    expect(toShown("pressure", 6894.757293168361, "in")).toBeCloseTo(1, 12);
    expect(quantityLabel("force", "in")).toBe("lbf");
    expect(fieldShown("vonMises", 3e6, "mm")).toBe(3);
    expect(fieldShown("displacement", 25.4, "in")).toBe(1);
  });

  it("derives the inch units from their exact definitions (NIST SP 811, appendix B)", () => {
    const pound = 0.45359237;
    const inch = 0.0254;
    expect(STANDARD_GRAVITY).toBe(9.80665);
    expect(toStored("force", 1, "in")).toBeCloseTo(pound * STANDARD_GRAVITY, 12);
    expect(toStored("pressure", 1, "in")).toBeCloseTo((pound * STANDARD_GRAVITY) / (inch * inch), 8);
    expect(toStored("torque", 1, "in")).toBeCloseTo(pound * STANDARD_GRAVITY * inch, 14);
    expect(toStored("acceleration", 1, "in")).toBe(inch);
    expect(toStored("length", 1, "in")).toBe(25.4);
  });

  it("writes four significant digits, tiny and huge values with an exponent", () => {
    expect(formatValue(123.456)).toBe("123.5");
    expect(formatValue(0.000012)).toBe("1.2e-5");
    expect(formatValue(0)).toBe("0");
  });

  it("writes the legend steps apart, with more digits for a nearly uniform field, and one value for a uniform one", () => {
    expect(legendDigits([0, 2, 4])).toBe(4);
    expect(legendDigits([9.99991, 9.99996, 10.00001])).toBe(6);
    expect(legendDigits([10, 10, 10])).toBeNull();
    expect(legendDigits([9.999999994, 10.000000001, 10.000000008])).toBeNull();
  });
});

describe("Body names in engine messages", () => {
  const labels: Record<string, string> = { "3": "Block (3)", "3:1": "Block (3) 1" };
  const label = (name: string) => labels[name] ?? name;
  it("writes a part body by its feature and leaves the numbers of pieces and counts", () => {
    expect(withBodyLabels("3 is free to move (UX, UY): add constraints that hold it", ["3"], label)).toBe("Block (3) is free to move (UX, UY): add constraints that hold it");
    expect(withBodyLabels("3:1 and 3, piece 1 of 3, are free to move (UX): add constraints that hold them, and 3 more pieces are free", ["3:1", "3"], label)).toBe(
      "Block (3) 1 and Block (3), piece 1 of 3, are free to move (UX): add constraints that hold them, and 3 more pieces are free",
    );
    expect(withBodyLabels("the material of 3 has no density: give it one", ["3"], label)).toBe("the material of Block (3) has no density: give it one");
    expect(withBodyLabels("glueright slides on the faces it is in contact with", ["glueright"], label)).toBe("glueright slides on the faces it is in contact with");
  });
});

describe("The guided flow", () => {
  it("marks every node but the material missing in a new study, a body without a material taking the default steel", () => {
    const nodes = studyNodes({ study: newStudy("Study 1", []), bodies: [block], mesh: null, results: null });
    expect(nodes.map((node) => node.key)).toEqual(["material", "mesh", "constraints", "loads", "solution", "results"]);
    expect(nodes.map((node) => node.done)).toEqual([true, false, false, false, false, false]);
    expect(nodes[0]!.detail).toBe("Steel S235JR (Default)");
    expect(nextNode(nodes)?.key).toBe("mesh");
    const mixed = studyNodes({ study: newStudy("Study 1", []), bodies: [block, { ...block, name: "2", material: { name: "Aluminium 6061-T6" } }], mesh: null, results: null });
    expect(mixed[0]!.detail).toBe("Steel S235JR (Default), Aluminium 6061-T6");
  });

  it("marks every node done once the study is solved, and the solution to do again when the model changed", () => {
    const facts = { study: ready(), bodies: [{ ...block, material: { name: "Steel" } }], mesh: meshed };
    expect(studyNodes({ ...facts, results: { current: true } }).every((node) => node.done)).toBe(true);
    const stale = studyNodes({ ...facts, results: { current: false } });
    expect(stale.find((node) => node.key === "solution")).toMatchObject({ done: false, detail: "Solve again: the model changed" });
    expect(nextNode(stale)?.key).toBe("solution");
  });

  it("names a body that failed to mesh", () => {
    const nodes = studyNodes({ study: ready(), bodies: [block], mesh: { ...meshed, failed: [{ body: "1", message: "1 could not be meshed: crash" }] }, results: null }, (name) => `Body ${name}`);
    expect(nodes[1]).toMatchObject({ done: false, detail: "Body 1 could not be meshed" });
  });

  it("counts the bodies meshed while only some are", () => {
    const partial: MeshState = { ...meshed, meshed: false, current: false, studyBodies: ["1", "2"] };
    expect(studyNodes({ study: ready(), bodies: [block], mesh: partial, results: null })[1]).toMatchObject({ done: false, detail: "1 of 2 bodies meshed" });
  });

  it("names constraints and loads in sequence, replaces one of the same name and deletes one", () => {
    const study = ready();
    expect(nextItemName(study, "fixed")).toBe("Fixed(2)");
    expect(nextItemName(study, "pressure")).toBe("Pressure(1)");
    const edited = withItem(study, { name: "Force(1)", type: "pressure", faces: ["face:box:1:xmax"], pressure: 1e6 }, "load");
    expect(edited.loads).toHaveLength(1);
    expect(withoutItem(edited, "Fixed(1)").constraints).toEqual([]);
    expect(nextStudyName([{ name: "Study 1" }])).toBe("Study 2");
  });

  it("sums up an item in the part's units", () => {
    expect(itemSummary(ready().loads[0]!, "mm")).toBe("100 N, 1 face");
    expect(itemSummary({ name: "Pressure(1)", type: "pressure", faces: ["a", "b"], pressure: 2e6 }, "mm")).toBe("2 MPa, 2 faces");
  });
});

describe("Contours and deformation", () => {
  it("puts values between 0 and 1 over the range and writes one tick per band boundary", () => {
    expect(Array.from(normalized([0, 5, 10, 12], { min: 0, max: 10 }))).toEqual([0, 0.5, 1, 1]);
    expect(Array.from(normalized([3, 3], { min: 3, max: 3 }))).toEqual([0.5, 0.5]);
    expect(Array.from(normalized([9.999999994, 10.000000008], { min: 9.999999994, max: 10.000000008 }))).toEqual([0.5, 0.5]);
    expect(legendValues({ min: 0, max: 10 }, 5)).toEqual([0, 2, 4, 6, 8, 10]);
  });

  it("scales the colours of a frame with the phase: a static result from none to the whole, a mode shape signed or by its magnitude", () => {
    // Static: half way through, a value of 10 over a range of 0 to 10 reads half the scale.
    expect(contourFactor("vonMises", 0.5)).toBe(0.5);
    expect(Array.from(normalized([0, 5, 10], { min: 0, max: 10 }, contourFactor("vonMises", 0.5)))).toEqual([0, 0.25, 0.5]);
    expect(Array.from(normalized([-4, 0, 4], { min: -4, max: 4 }, contourFactor("displacementZ", 0)))).toEqual([0.5, 0.5, 0.5]);
    // A mode shape at its negative half: a signed component turns over, a magnitude does not.
    expect(contourFactor("displacementZ", -0.5)).toBe(-0.5);
    expect(contourFactor("principal3", -1)).toBe(-1);
    expect(contourFactor("vonMises", -0.5)).toBe(0.5);
    expect(contourFactor("displacement", -1)).toBe(1);
    expect(Array.from(normalized([-4, 0, 4], { min: -4, max: 4 }, contourFactor("displacementZ", -1)))).toEqual([1, 0.5, 0]);
    // A state and an input temperature keep their values.
    expect(contourFactor("contactStatus", 0.25)).toBe(1);
    expect(contourFactor("temperature", 0.25)).toBe(1);
    expect(scaledRange({ min: -2, max: 6 }, -0.5)).toEqual({ min: -3, max: 1 });
  });

  it("spans the legend over every frame of the cycle by default, over the frame alone when updated at each frame", () => {
    const stress = { min: 2, max: 10 };
    expect(animationRange(stress, "vonMises", false, 0.3, false)).toEqual({ min: 0, max: 10 });
    expect(animationRange(stress, "vonMises", false, 0.5, true)).toEqual({ min: 1, max: 5 });
    expect(animationRange(stress, "vonMises", true, -0.5, false)).toEqual({ min: 0, max: 10 });
    expect(animationRange(stress, "vonMises", true, -0.5, true)).toEqual({ min: 1, max: 5 });
    const component = { min: -1, max: 4 };
    expect(animationRange(component, "displacementY", false, 0.5, false)).toEqual({ min: -1, max: 4 });
    expect(animationRange(component, "displacementY", true, 0.2, false)).toEqual({ min: -4, max: 4 });
    expect(animationRange(component, "displacementY", true, -0.5, true)).toEqual({ min: -2, max: 0.5 });
    expect(animationRange(component, "displacementY", false, 0, true)).toEqual({ min: 0, max: 0 });
    expect(animationRange({ min: 293, max: 350 }, "temperature", false, 0.5, false)).toEqual({ min: 293, max: 350 });
  });

  it("draws the largest displacement as the percent of the model asked for, or multiplies by an absolute factor", () => {
    expect(deformationFactor({ type: "percent", value: 5 }, [0, 0, 0, 0, 0, 0.5], 100)).toBeCloseTo(10, 12);
    expect(deformationFactor({ type: "absolute", value: 3 }, [0, 0, 1], 100)).toBe(3);
    expect(Array.from(deformed([1, 2, 3], [0, 0, 1], 10))).toEqual([1, 2, 13]);
  });

  it("outlines the edges between triangles of different faces only", () => {
    const surface: MeshSurface = { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1], triangles: [0, 1, 2, 1, 3, 2, 0, 2, 4], edges: [], bodies: [], faces: [{ body: "1", face: "a", firstTriangle: 0, triangleCount: 2 }, { body: "1", face: "b", firstTriangle: 2, triangleCount: 1 }] };
    expect(Array.from(faceBoundaries(surface))).toEqual([0, 2]);
  });

  it("adds the surface of bodies meshed later after those shown, its indices moved past them", () => {
    const first: MeshSurface = { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], triangles: [0, 1, 2], edges: [0, 1], bodies: [{ body: "1", firstVertex: 0, vertexCount: 3, firstTriangle: 0, triangleCount: 1 }], faces: [{ body: "1", face: "a", firstTriangle: 0, triangleCount: 1 }] };
    const second: MeshSurface = { positions: [5, 0, 0, 6, 0, 0, 5, 1, 0], triangles: [0, 2, 1], edges: [1, 2], bodies: [{ body: "2", firstVertex: 0, vertexCount: 3, firstTriangle: 0, triangleCount: 1 }], faces: [{ body: "2", face: "b", firstTriangle: 0, triangleCount: 1 }] };
    const joined = joinSurfaces(first, second);
    expect(joined.positions).toHaveLength(18);
    expect(joined.triangles).toEqual([0, 1, 2, 3, 5, 4]);
    expect(joined.edges).toEqual([0, 1, 4, 5]);
    expect(joined.bodies[1]).toEqual({ body: "2", firstVertex: 3, vertexCount: 3, firstTriangle: 1, triangleCount: 1 });
    expect(joined.faces[1]).toEqual({ body: "2", face: "b", firstTriangle: 1, triangleCount: 1 });
    expect(joinSurfaces(null, second)).toBe(second);
  });

  it("shows each body's mesh as it comes, the bodies under way meshing, and a failure on its own line", () => {
    const one = (body: string, x: number): MeshSurface => ({ positions: [x, 0, 0, x + 1, 0, 0, x, 1, 0], triangles: [0, 1, 2], edges: [0, 1], bodies: [{ body, firstVertex: 0, vertexCount: 3, firstTriangle: 0, triangleCount: 1 }], faces: [{ body, face: "f", firstTriangle: 0, triangleCount: 1 }] });
    let view = meshProgressStart(["a", "b", "c"]);
    expect(view).toEqual({ states: { a: "waiting", b: "waiting", c: "waiting" }, surface: null });
    view = meshProgressStep(view, [], ["b", "c"]);
    expect(view.states).toEqual({ a: "waiting", b: "meshing", c: "meshing" });
    expect(view.surface).toBeNull();
    view = meshProgressStep(view, [{ body: "c", error: null, surface: one("c", 5) }], ["b", "a"]);
    expect(view.states).toEqual({ a: "meshing", b: "meshing", c: "done" });
    expect(view.surface?.bodies.map((body) => body.body)).toEqual(["c"]);
    // A report read twice adds nothing; a body the study does not hold is left out.
    const again = meshProgressStep(view, [{ body: "c", error: null, surface: one("c", 5) }, { body: "z", error: null, surface: one("z", 9) }], ["b", "a"]);
    expect(again).toEqual(view);
    view = meshProgressStep(view, [{ body: "a", error: null, surface: one("a", 0) }, { body: "b", error: "b could not be meshed", surface: null }], []);
    expect(view.states).toEqual({ a: "done", b: "failed", c: "done" });
    expect(view.surface?.bodies.map((body) => [body.body, body.firstVertex, body.firstTriangle])).toEqual([
      ["c", 0, 0],
      ["a", 3, 1],
    ]);
    expect(view.surface?.triangles).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("probes the nearest triangle under the cursor and reads its nearest vertex", () => {
    const positions = [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, -5, 10, 0, -5, 0, 10, -5];
    const hit = probe(positions, [0, 1, 2, 3, 4, 5], [8, 1, 20], [0, 0, -1]);
    expect(hit).toMatchObject({ vertex: 1, distance: 20 });
    expect(probe(positions, [0, 1, 2], [20, 20, 20], [0, 0, -1])).toBeNull();
  });

  it("draws an arrow ending at its tip with a head of four strokes", () => {
    const lines = arrow([0, 0, 0], [0, 0, -1], 10);
    expect(lines.slice(0, 6)).toEqual([0, 0, 10, 0, 0, 0]);
    expect(lines).toHaveLength(30);
  });
});

describe("Vibration modes", () => {
  it("makes a modal study of its modes, and guides it without loads, a free part taken as it is", () => {
    const study = newStudy("Study 2", [], { count: 6, low: null, high: null });
    expect(study.type).toBe("modal");
    expect(study.modes).toEqual({ count: 6, low: null, high: null });
    expect(newStudy("Study 3", [])).not.toHaveProperty("modes");
    const nodes = studyNodes({ study, bodies: [{ ...block, material: { name: "Steel" } }], mesh: meshed, results: null });
    expect(nodes.map((node) => node.key)).toEqual(["material", "mesh", "constraints", "solution", "results"]);
    expect(nodes[2]).toMatchObject({ done: true, detail: "None: free, rigid modes first" });
    expect(nextNode(nodes)?.key).toBe("solution");
    expect(nodes[3]!.detail).toBe("Not solved: Solve for 6 modes");
  });

  it("names modes by their frequency, offers displacements only, and animates a shape both ways", () => {
    expect(modeLabel({ mode: 3, frequency: 1234.56, rigid: false })).toBe("Mode 3, 1235 Hz");
    expect(modeLabel({ mode: 1, frequency: 1e-4, rigid: true })).toBe("Mode 1, rigid");
    expect(percent(0.61349)).toBe("61.3");
    expect(SHAPE_FIELDS.map(([field]) => field)).toEqual(["displacement", "displacementX", "displacementY", "displacementZ"]);
    expect(animationPhase(12, 24, false)).toBe(0.5);
    expect(animationPhase(36, 24, false)).toBe(0.5);
    expect(animationPhase(12, 24, true)).toBeCloseTo(1, 12);
    expect(animationPhase(36, 24, true)).toBeCloseTo(-1, 12);
  });
});

describe("Thermal", () => {
  it("makes a thermal study, needs a temperature or a convection, and no load", () => {
    const study = newStudy("Study 4", [], undefined, "thermal");
    expect(study.type).toBe("thermal");
    const nodes = studyNodes({ study, bodies: [{ ...block, material: { name: "Steel" } }], mesh: meshed, results: null });
    expect(nodes.map((node) => node.key)).toEqual(["material", "mesh", "constraints", "loads", "solution", "results"]);
    expect(nextNode(nodes)?.key).toBe("constraints");
    const held = withItem(study, { name: nextItemName(study, "temperature"), type: "temperature", faces: ["face:box:1:xmin"], temperature: 373.15 }, "constraint");
    expect(held.constraints[0]!.name).toBe("Temperature(1)");
    expect(nextNode(studyNodes({ study: held, bodies: [{ ...block, material: { name: "Steel" } }], mesh: meshed, results: null }))?.key).toBe("solution");
  });

  it("shows temperatures in degrees Celsius, or Fahrenheit in inches, and fluxes in W/m²", () => {
    expect(temperatureShown(373.15, "mm")).toBeCloseTo(100, 12);
    expect(temperatureShown(373.15, "in")).toBeCloseTo(212, 12);
    expect(temperatureStored(32, "in")).toBeCloseTo(273.15, 12);
    expect(fieldShown("temperature", 293.15, undefined)).toBeCloseTo(20, 12);
    expect(fieldUnit("temperature", "in")).toBe("°F");
    expect(fieldShown("heatFlux", 4e4, "in")).toBe(4e4);
    expect(fieldUnit("heatFluxX", "mm")).toBe("W/m²");
    expect(THERMAL_FIELDS[0]![0]).toBe("temperature");
    expect(itemSummary({ name: "Air", type: "convection", faces: ["a", "b"], coefficient: 25, ambient: 293.15 }, "mm")).toBe("25 W/(m²·K), 20 °C, 2 faces");
    expect(itemSummary({ name: "Coil", type: "heatGeneration", bodies: [], power: 1e5 }, "mm")).toBe("100000 W/m³, all bodies");
  });

  it("makes a thermal-structural study at 20 °C, loaded by a temperature on a face or a Temperature Load", () => {
    const study = newStudy("Study 5", [], undefined, "thermalStructural");
    expect(study.referenceTemperature).toBe(293.15);
    const fixedOnly = withItem(study, { name: "Fixed(1)", type: "fixed", faces: ["face:box:1:xmin"] }, "constraint");
    const nodesOf = (each: typeof study) => studyNodes({ study: each, bodies: [{ ...block, material: { name: "Steel" } }], mesh: meshed, results: null });
    expect(nextNode(nodesOf(fixedOnly))?.key).toBe("loads");
    const heated = withItem(fixedOnly, { name: "Temperature(1)", type: "temperature", faces: ["face:box:1:xmax"], temperature: 373.15 }, "constraint");
    expect(nextNode(nodesOf(heated))?.key).toBe("solution");
    const onlyHeat = withItem(study, { name: "Temperature(1)", type: "temperature", faces: ["face:box:1:xmax"], temperature: 373.15 }, "constraint");
    expect(nextNode(nodesOf(onlyHeat))?.key).toBe("constraints");
    expect(itemSummary({ name: "Oven", type: "bodyTemperature", bodies: [], temperature: 393.15 }, "mm")).toBe("120 °C, all bodies");
    expect(COUPLED_FIELDS.map(([field]) => field).slice(-2)).toEqual(["temperature", "thermalStrain"]);
    expect(fieldUnit("thermalStrain", "in")).toBe("mm/mm");
    expect(fieldShown("thermalStrain", 1.2e-3, "in")).toBe(1.2e-3);
    expect(ANALYSIS_LABELS.thermalStructural).toBe("Thermal-Structural");
  });

  it("points a heat flux into the faces, out when negative", () => {
    expect(loadDirection({ name: "In", type: "heatFlux", faces: [], flux: 10 }, [1, 0, 0])).toEqual([-1, -0, -0]);
    expect(loadDirection({ name: "Out", type: "heatFlux", faces: [], flux: -10 }, [1, 0, 0])).toEqual([1, 0, 0]);
  });

  it("spreads flux arrows one per cell", () => {
    expect(spreadVertices([0, 0, 0, 0.1, 0, 0, 2, 0, 0, 2.1, 0.1, 0], 1)).toEqual([0, 2]);
    expect(spreadVertices([0, 0, 0], 0)).toEqual([]);
  });
});

describe("Assemblies", () => {
  it("an assembly study lists its contacts after the mesh, its materials coming from the components", () => {
    const nodes = studyNodes({ study: newStudy("Study 1", []), bodies: [], mesh: meshed, results: null, gluing: { regions: 1, assembly: true } });
    expect(nodes.map((node) => node.key)).toEqual(["material", "mesh", "gluing", "constraints", "loads", "solution", "results"]);
    expect(nodes[0]).toMatchObject({ done: true, detail: "Components" });
    expect(nodes[2]).toMatchObject({ label: "Contacts", done: true, detail: "1 contact region" });
    expect(studyNodes({ study: newStudy("Study 1", []), bodies: [block], mesh: meshed, results: null }).some((node) => node.key === "gluing")).toBe(false);
  });
});

describe("the symbols on a component", () => {
  it("are placed by the occurrence's matrix", () => {
    // A quarter turn about Z, then 50 along X.
    const matrix = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 50, 0, 0, 1];
    const [placed] = placedPatches([{ centre: [10, 0, 5], normal: [1, 0, 0] }], matrix);
    expect(placed!.centre[0]).toBeCloseTo(50);
    expect(placed!.centre[1]).toBeCloseTo(10);
    expect(placed!.centre[2]).toBeCloseTo(5);
    expect(placed!.normal[0]).toBeCloseTo(0);
    expect(placed!.normal[1]).toBeCloseTo(1);
  });
});

describe("meshFailureStatus", () => {
  const name = (message: string) => message.replace(/\bextrude:(\d+)/g, "Extrude ($1)");
  const missing = "the mesher program is missing from this installation (monge3d-mesher)";

  it("says a reason every body shares once, with the count", () => {
    const failed = ["extrude:1", "extrude:2", "extrude:3"].map((body) => ({ body, message: `${body} could not be meshed: ${missing}` }));
    expect(meshFailureStatus(failed, name)).toBe(`3 bodies not meshed: ${missing}`);
  });

  it("names each body when the reasons differ or one body failed", () => {
    const failed = [
      { body: "extrude:1", message: "extrude:1 could not be meshed: the mesher crashed on this solid (signal 11)" },
      { body: "extrude:2", message: `extrude:2 could not be meshed: ${missing}` },
    ];
    expect(meshFailureStatus(failed, name)).toBe(`Extrude (1) could not be meshed: the mesher crashed on this solid (signal 11); Extrude (2) could not be meshed: ${missing}`);
    expect(meshFailureStatus(failed.slice(0, 1), name)).toBe("Extrude (1) could not be meshed: the mesher crashed on this solid (signal 11)");
  });
});

describe("bodiesKept", () => {
  const body = (name: string, faceCount = 6): Body => ({ name, kind: "solid", feature: 1, firstFace: 1, faceCount, firstEdge: 1, edgeCount: 12, firstVertex: 1, vertexCount: 8 }) as Body;
  const block = { id: 1, type: "block", params: { length: 100 } } as unknown as Feature;
  const state = (patch: Partial<DocumentState> = {}): DocumentState => ({ features: [block], bodies: [body("1:0")], hasSolid: true, current: 1, studies: [], ...patch }) as DocumentState;

  it("keeps the bodies of a document whose studies or materials alone changed", () => {
    const study = { name: "Study 1" } as SimulationStudy;
    const material = { ...body("1:0"), attributes: { material: "Steel" } } as Body;
    expect(bodiesKept(state(), state({ studies: [study], bodies: [material] }))).toBe(true);
  });

  it("draws again after a feature changed, a rollback, or other bodies", () => {
    expect(bodiesKept(state(), state({ features: [{ ...block, params: { length: 120 } } as unknown as Feature] }))).toBe(false);
    expect(bodiesKept(state(), state({ current: 0 }))).toBe(false);
    expect(bodiesKept(state(), state({ bodies: [body("1:0", 7)] }))).toBe(false);
    expect(bodiesKept(state(), state({ bodies: [body("1:0"), body("2:0")] }))).toBe(false);
    expect(bodiesKept(state(), state({ hasSolid: false }))).toBe(false);
  });
});

describe("connectionsKey", () => {
  const study = { name: "Study 1", type: "linearStatics", bodies: [], constraints: [], loads: [] } as unknown as SimulationStudy;

  it("does not move with a constraint, a load or the mesh settings", () => {
    const placed = { ...study, constraints: [{ name: "Fixed(1)", type: "fixed", faces: ["face:1"] }], loads: [{ name: "Force(1)", type: "force", faces: ["face:2"] }], mesh: { size: 3 } } as unknown as SimulationStudy;
    expect(connectionsKey(placed)).toBe(connectionsKey(study));
  });

  it("moves with the bodies, the contact regions or another study", () => {
    expect(connectionsKey({ ...study, bodies: ["1:0"] })).not.toBe(connectionsKey(study));
    expect(connectionsKey({ ...study, connections: { searchDistance: 0.1, regions: [] } })).not.toBe(connectionsKey(study));
    expect(connectionsKey({ ...study, name: "Study 2" })).not.toBe(connectionsKey(study));
  });
});
