// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { allSolved, apart, appliedForce, arrangementRaises, individuallyPositioned, referenceSetShown, bendCount, components, constraintBetween, constraintOn, constraints, extents, flatBlank, flexible, freedom, gone, holes, holesAt, isHole, kept, numberInReply, numbersIn, partsAt, peakNear, placedAt, pmi, replied, repliedValues, replyNumber, replyNumbers, resultValue, sheets, sheetThickness, solvedStudy, steelAssigned, stressFactor, studies, unchanged, views, yieldOfMaterial } from "./checks.js";

describe("the checks of the other workshops", () => {
  const at = (z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z, 1];
  const assembly = (status = "solved", upper = 10) => ({
    components: [
      { id: 1, name: "lower", matrix: at(0) },
      { id: 2, name: "upper", matrix: at(upper) },
    ],
    constraints: [
      { id: 1, type: "fix", a: { occurrence: [1] }, status: "solved" },
      { id: 2, type: "touchAlign", orientation: "touch", a: { occurrence: [2] }, b: { occurrence: [1] }, status },
    ],
    dof: 2,
  });

  it("count the components and name them, the constraints and their types, solved, and the freedom left", () => {
    const state = { assembly: assembly() };
    expect(components(2, ["upper", "lower"]).test({ state })).toBe(true);
    expect(components(2, ["upper", "base"]).test({ state })).toBe("components lower upper");
    expect(components(3).test({ state })).toBe("2 components: lower upper");
    expect(constraints(2, { types: ["touchAlign", "fix"] }).test({ state })).toBe(true);
    expect(constraints(1).test({ state })).toBe("2 constraints: fix touchAlign");
    expect(constraints(2).test({ state: { assembly: assembly("conflicting") } })).toBe("constraint 2 touchAlign conflicting");
    expect(constraints(2, { solved: false }).test({ state: { assembly: assembly("conflicting") } })).toBe(true);
    expect(constraintBetween("touchAlign", { orientation: "touch" }).test({ state })).toBe(true);
    expect(constraintBetween("touchAlign", { orientation: "align" }).test({ state })).toBe("constraints fix touchAlign:touch");
    expect(freedom(2).test({ state })).toBe(true);
    expect(freedom(0).test({ state })).toBe("dof 2");
    expect(components(0).test({ state: {} })).toBe(true);
  });

  it("measure how far apart two components are along an axis, whichever moved", () => {
    expect(apart("lower", "upper", "z", [9.99, 10.01]).test({ state: { assembly: assembly() } })).toBe(true);
    expect(apart("upper", "lower", "z", [9.99, 10.01]).test({ state: { assembly: assembly("solved", -10) } })).toBe(true);
    expect(apart("lower", "upper", "z", [9.99, 10.01]).test({ state: { assembly: assembly("solved", 30) } })).toBe("30.00 apart");
    expect(apart("lower", "side", "z", [0, 1]).test({ state: { assembly: assembly() } })).toBe("components lower upper");
  });

  it("place components, count those of a part at their places, want every constraint solved, and read a number of the reply", () => {
    const state = { assembly: assembly() };
    expect(placedAt("upper", [0, 0, 10]).test({ state })).toBe(true);
    expect(placedAt("upper", [0, 0, 12]).test({ state })).toBe("upper at (0.00, 0.00, 10.00)");
    const moved = (x, y) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, 0, 1];
    const bolts = { assembly: { components: [{ name: "b", partName: "bolt", matrix: moved(40, 0) }, { name: "c", partName: "bolt", matrix: moved(0, 40) }, { name: "f", partName: "flange", matrix: moved(0, 0) }] } };
    expect(partsAt("bolt", [[0, 40], [40, 0]]).test({ state: bolts })).toBe(true);
    expect(partsAt("bolt", [[0, 40], [-40, 0]]).test({ state: bolts })).toBe("bolt at (40.00, 0.00) (0.00, 40.00)");
    expect(partsAt("bolt", [[0, 40]]).test({ state: bolts })).toBe("2 bolt at (40.00, 0.00) (0.00, 40.00)");
    expect(allSolved().test({ state })).toBe(true);
    expect(allSolved().test({ state: { assembly: assembly("conflicting") } })).toBe("constraint 2 touchAlign conflicting");
    expect(allSolved().test({ state: {} })).toBe("no constraint");
    expect(replyNumber(0.5, 0.01).test({ reply: "Pas d'interférence : le jeu radial est de 0,5 mm." })).toBe(true);
    expect(replyNumber(0.5, 0.01).test({ reply: "clear, gap 0.500 mm" })).toBe(true);
    expect(replyNumber(0.5, 0.01).test({ reply: "le jeu est de 1 mm sur le diamètre" })).toBe("numbers of the reply: 1");
  });

  it("count studies, PMI, sheets and views, of the types given", () => {
    const state = { studies: [{ type: "modal" }, { type: "linearStatics" }], pmi: [{ type: "linear" }], drawing: { sheets: [{}], views: [{ type: "base" }, { type: "projected" }] } };
    expect(studies(2, ["linearStatics", "modal"]).test({ state })).toBe(true);
    expect(studies(2, ["thermal", "modal"]).test({ state })).toBe("studies linearStatics modal");
    expect(studies(1).test({ state })).toBe("2 studies");
    expect(pmi(1, ["linear"]).test({ state })).toBe(true);
    expect(pmi(2).test({ state })).toBe("1 PMI: linear");
    expect(sheets(1).test({ state })).toBe(true);
    expect(sheets(2).test({ state: {} })).toBe("0 sheets");
    expect(views(2, ["projected", "base"]).test({ state })).toBe(true);
    expect(views(3).test({ state })).toBe("2 views");
  });
});

/**
 * A mesh of cylindrical faces about axes along Z: each `{ id, at: [x, y], radius, inward, turn }` is two rings of
 * 16 vertices over `turn` radians at z 0 and 10, their normals toward the axis when `inward`.
 */
function cylinders(faces) {
  const positions = [];
  const normals = [];
  const indices = [];
  const faceRanges = [];
  for (const { id, at, radius, inward, turn = 2 * Math.PI } of faces) {
    const first = positions.length / 3;
    const steps = 16;
    const closed = turn >= 2 * Math.PI;
    for (const z of [0, 10]) {
      for (let step = 0; step < steps; step++) {
        const angle = (turn * step) / (closed ? steps : steps - 1);
        const [c, s] = [Math.cos(angle), Math.sin(angle)];
        positions.push(at[0] + radius * c, at[1] + radius * s, z);
        normals.push(inward ? -c : c, inward ? -s : s, 0);
      }
    }
    const start = indices.length;
    for (let step = 0; step + 1 < steps; step++) indices.push(first + step, first + step + 1, first + steps + step);
    indices.push(first + steps - 1, first + steps, first + 2 * steps - 1);
    faceRanges.push(id, start, indices.length - start);
  }
  return {
    faceRanges: new Uint32Array(faceRanges),
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    bodyRanges: new Uint32Array([1, faces.length, 1, 0]),
  };
}

/** A context of checks over such a mesh, the engine answering for its faces. */
function contextOf(faces) {
  const mesh = cylinders(faces);
  const client = {
    selectQuery: async ({ radius }) => ({ ids: faces.filter((each) => each.radius >= radius.min && each.radius <= radius.max).map((each) => each.id) }),
    entityNames: async () => ({ faces: faces.map((each) => `f${each.id}`) }),
    measureAxis: async (_doc, { name }) => ({ point: [...faces.find((each) => `f${each.id}` === name).at, 0], direction: [0, 0, 1] }),
  };
  return { client, doc: 1, mesh: async () => mesh };
}

describe("the checks on holes", () => {
  const faces = [
    { id: 1, at: [10, 10], radius: 4, inward: true },
    { id: 2, at: [50, 10], radius: 4, inward: true },
    { id: 3, at: [30, 30], radius: 4, inward: false },
    { id: 4, at: [70, 30], radius: 4, inward: true, turn: Math.PI },
    { id: 5, at: [90, 30], radius: 10, inward: true },
  ];

  it("takes a whole cylinder the material surrounds for a hole, not a boss nor half a cylinder", () => {
    const mesh = cylinders(faces);
    const axis = (id) => ({ point: [...faces[id - 1].at, 0], direction: [0, 0, 1] });
    expect([1, 2, 3, 4, 5].map((id) => isHole(mesh, id, axis(id)))).toEqual([true, true, false, false, true]);
    expect(isHole(mesh, 4, axis(4), false)).toBe(true);
    expect(isHole(mesh, 3, axis(3), false)).toBe(false);
  });

  it("counts the holes of a diameter in range", async () => {
    const context = contextOf(faces);
    expect(await holes(2, [7.9, 8.1]).test(context)).toBe(true);
    expect(await holes(1, [19, 21]).test(context)).toBe(true);
    expect(await holes(3, [7.9, 8.1]).test(context)).toBe("2 found");
    expect(await holes(0, [2, 3]).test(context)).toBe(true);
  });

  it("finds them where they are along Z, or says where they are", async () => {
    const context = contextOf(faces);
    expect(await holesAt([[10, 10], [50, 10]], [7.9, 8.1]).test(context)).toBe(true);
    expect(await holesAt([[10, 10], [60, 10]], [7.9, 8.1]).test(context)).toBe("holes at (10.00, 10.00) (50.00, 10.00)");
    expect(await holesAt([[70, 30]], [7.9, 8.1]).test(context)).toMatch(/^holes at/);
    expect(await holesAt([[70, 30]], [7.9, 8.1], { whole: false }).test(context)).toBe(true);
  });

  it("measures the box of the mesh, along the axes or sorted", async () => {
    const context = contextOf([{ id: 1, at: [0, 0], radius: 5, inward: false }]);
    expect(await extents({ x: [9.9, 10.1], z: [9.9, 10.1] }).test(context)).toBe(true);
    expect(await extents([[9.9, 10.1], [9.9, 10.1], [9.9, 10.1]]).test(context)).toBe(true);
    expect(await extents([[1, 2], [9.9, 10.1], [9.9, 10.1]]).test(context)).toMatch(/^sizes 10\.00 /);
  });
});

describe("the checks against the start", () => {
  const feature = (id, params, suppressed = false) => ({ id, type: "block", params, suppressed, error: "" });
  const expression = (name, value, extra = {}) => ({ name, formula: String(value), value, unit: "length", usedBy: { features: [1], expressions: [] }, ...extra });
  const body = (volume) => ({ kind: "solid", stats: { volume, area: 1, faces: 6, edges: 12, valid: true } });
  const start = { features: [feature(1, { dx: 10 }), feature(2, { dx: 5 })], expressions: [expression("w", 10), expression("p0", 3, { owner: 1 })], bodies: [body(100)] };

  it("keeps the features not named and the user's expressions, a sketch's own aside", () => {
    expect(kept().test({ start, state: start })).toBe(true);
    const moved = { ...start, features: [feature(1, { dx: 10 }), feature(2, { dx: 6 })], expressions: [expression("w", 10), expression("p0", 4, { owner: 1 })] };
    expect(kept().test({ start, state: moved })).toBe('feature 2 block changed: {"dx":6}');
    expect(kept([2]).test({ start, state: moved })).toBe(true);
    expect(kept([2]).test({ start, state: { ...moved, features: [feature(1, { dx: 10 }, true)] } })).toBe("feature 1 block suppressed");
    expect(kept([2]).test({ start, state: { ...moved, expressions: [expression("w", 12)] } })).toBe("expression w = 12");
  });

  it("finds a feature removed or suppressed", () => {
    expect(gone(2).test({ state: { features: [feature(1, {})] } })).toBe(true);
    expect(gone(2).test({ state: { features: [feature(2, {}, true)] } })).toBe(true);
    expect(gone(2).test({ state: { features: [feature(2, {})] } })).toBe("feature 2 block still there");
  });

  it("finds the part unchanged, or what was added", () => {
    expect(unchanged().test({ start, state: start })).toBe(true);
    expect(unchanged().test({ start, state: { ...start, features: [...start.features, { ...feature(3, {}), type: "cylinder" }] } })).toBe("added 3 cylinder");
    expect(unchanged().test({ start, state: { ...start, expressions: [...start.expressions, expression("d", 20)] } })).toBe("expressions added: d");
    expect(unchanged().test({ start, state: { ...start, bodies: [body(90)] } })).toBe("volume 90.00, was 100.00");
  });

  it("asks for a reply that is not blank", () => {
    expect(replied().test({ reply: "Ce trou est plus large que la barre." })).toBe(true);
    expect(replied().test({ reply: "  " })).toBe("no reply");
  });
});

describe("a part parametric on its own choices", () => {
  /** A part whose expressions the api sets, rebuilt as `rebuild` says from their values. */
  function partOf(expressions, rebuild) {
    const values = new Map(expressions.map((each) => [each.name, each.formula]));
    const state = () => ({
      expressions: expressions.map((each) => ({ ...each, formula: values.get(each.name), value: Number(values.get(each.name)) })),
      ...rebuild(Object.fromEntries([...values].map(([name, formula]) => [name, Number(formula)]))),
    });
    const set = [];
    return { set, values, context: { state: state(), reread: async () => state(), api: { setExpression: async (name, formula) => void (set.push([name, formula]), values.set(name, formula)) } } };
  }
  const used = { usedBy: { features: [1], expressions: [] }, unit: "length" };
  const sound = () => ({ features: [], bodies: [{ kind: "solid", stats: { valid: true } }] });

  it("sets each used length expression 5 % higher and back", async () => {
    const { set, values, context } = partOf([{ name: "w", formula: "40", ...used }, { name: "n", formula: "4", ...used, unit: "none" }, { name: "free", formula: "3", unit: "length", usedBy: { features: [], expressions: [] } }], sound);
    expect(await flexible().test(context)).toBe(true);
    expect(set).toEqual([["w", "42"], ["w", "40"]]);
    expect(values.get("w")).toBe("40");
  });

  it("names the expression that breaks the part, and wants one", async () => {
    const breaks = ({ ep }) => (ep > 4 ? { features: [{ id: 2, type: "hole", error: "the hole leaves the body", suppressed: false }], bodies: [] } : sound());
    expect(await flexible().test(partOf([{ name: "ep", formula: "4", ...used }], breaks).context)).toBe("ep 5 % higher: feature 2 hole: the hole leaves the body");
    expect(await flexible().test(partOf([], sound).context)).toBe("no length expression used; found none");
  });
});

describe("the checks of sheet metal", () => {
  const record = (bends) => ({ thickness: 2, bends: Array.from({ length: bends }, () => ({})) });
  const exterior = { kind: "exterior", type: "polyline", points: [[0, 0], [88.18, 0], [88.18, 40], [0, 40], [0, 0]] };
  const pattern = { id: 9, type: "sheetFlatPattern", params: {}, suppressed: false, error: "", info: { flatPattern: { view: "FLAT-PATTERN#1", curves: [exterior], bends: [], interiorCutouts: 0, totalCutLength: 0 } } };
  const state = {
    features: [
      { id: 2, type: "sheetTab", params: {}, suppressed: false, error: "", info: { sheetMetal: record(0) } },
      { id: 3, type: "sheetFlange", params: {}, suppressed: false, error: "", info: { sheetMetal: record(1) } },
      { id: 4, type: "sheetJog", params: {}, suppressed: true, error: "", info: { sheetMetal: record(2) } },
    ],
  };

  it("read the thickness and count the bends of the live features", () => {
    expect(sheetThickness(2).test({ state })).toBe(true);
    expect(sheetThickness(3).test({ state })).toBe("thickness 2");
    expect(sheetThickness(2).test({ state: { features: [] } })).toBe("no sheet metal feature");
    expect(bendCount(1).test({ state })).toBe(true);
    expect(bendCount(2).test({ state })).toBe("1 bends");
  });

  it("size the blank of the last flat pattern, or of one added for the check and taken away", async () => {
    expect(await flatBlank([[39.9, 40.1], [88, 88.3]]).test({ state: { features: [...state.features, pattern] } })).toBe(true);
    const calls = [];
    const api = { addFeature: async (type) => (calls.push(type), 9), removeFeature: async (id) => void calls.push(id) };
    const reread = async () => ({ features: [...state.features, pattern] });
    expect(await flatBlank([[1, 2], [3, 4]]).test({ state, api, reread })).toBe("blank 40.00 x 88.18");
    expect(calls).toEqual(["sheetFlatPattern", 9]);
  });

  it("find the values asked for among the numbers of the reply, a decimal comma read as a point", () => {
    expect(replyNumbers("Le flan mesure 88,18 x 40 mm, 1 pli.")).toEqual([88.18, 40, 1]);
    expect(repliedValues([88.178, 40], 0.1).test({ reply: "88,18 x 40 mm" })).toBe(true);
    expect(repliedValues([88.178, 40], 0.1).test({ reply: "about 90 by 40" })).toBe("missing 88.18; the reply: about 90 by 40");
  });
});

describe("the checks of a solved study", () => {
  const study = (extra = {}) => ({ name: "Static", type: "linearStatics", constraints: [{ name: "Fixed(1)", type: "fixed", faces: ["box:1:xmin"] }], loads: [{ name: "Force(1)", type: "force", faces: ["box:1:xmax"] }], ...extra });
  const results = (current = true) => ({ current, applied: [0, 0, -100], fields: { vonMises: { max: 120e6, maxAt: { body: "1", point: [101, 26, 5] } }, displacement: { max: 0.19 } } });
  const steel = { name: "Steel S235JR", category: "Steel", yieldStrength: 235e6 };
  const context = ({ studies: list = [study()], answer = results(), reply = "", material = "Steel S235JR" } = {}) => ({
    state: { studies: list, bodies: [{ name: "1", kind: "solid", material: material ? { name: material } : undefined }], materials: { local: [], part: null } },
    doc: 3,
    reply,
    client: { resultsSummary: async () => (answer ? answer : Promise.reject(new Error("not solved"))), materialLibrary: async () => [steel, { name: "Aluminium 6061-T6", category: "Aluminium" }] },
  });

  it("find a study held and loaded whose results are current, its force, its peak and where it lies", async () => {
    expect(await solvedStudy().test(context())).toBe(true);
    expect(await solvedStudy("static").test(context())).toBe(true);
    expect(await solvedStudy("Other").test(context())).toBe("studies Static");
    expect(await solvedStudy().test(context({ studies: [study({ constraints: [] })] }))).toBe("Static: no constraint");
    expect(await solvedStudy().test(context({ answer: results(false) }))).toBe("Static: results out of date");
    expect(await solvedStudy().test(context({ answer: null }))).toBe("Static: not solved");
    expect(constraintOn("box:1:xmin").test(context())).toBe(true);
    expect(constraintOn("box:1:ymin").test(context())).toBe("constraints on box:1:xmin");
    expect(await appliedForce(100).test(context())).toBe(true);
    expect(await appliedForce(500).test(context())).toBe("100.00 N applied");
    expect(await stressFactor(50e6, [1.8, 3.2]).test(context())).toBe(true);
    expect(await stressFactor(100e6, [1.8, 3.2]).test(context())).toBe("1.20 times");
    expect(await peakNear([100, 25], 7.5).test(context())).toBe(true);
    expect(await peakNear([0, 0], 7.5).test(context())).toMatch(/^at \(101.00, 26.00\)/);
    expect(await appliedForce(100).test(context({ answer: results(false) }))).toBe("no current results");
  });

  it("want a steel on every solid body", async () => {
    expect(await steelAssigned().test(context())).toBe(true);
    expect(await steelAssigned().test(context({ material: "Aluminium 6061-T6" }))).toBe("1 is Aluminium 6061-T6 (Aluminium)");
    expect(await steelAssigned().test(context({ material: null }))).toBe("1 has no material");
  });

  it("read the numbers of a reply, a decimal comma and grouped thousands included, against a value or the results", async () => {
    expect(numbersIn("La flèche est de 0,19 mm sous 10 000 N, soit 1.5e-1 ou -3.")).toEqual([0.19, 10000, 0.15, -3]);
    expect(await numberInReply("the tip", 0.1905, { scales: [1, 1e-3] }).test(context({ reply: "Elle fléchit de 190 µm." }))).toBe(true);
    expect(await numberInReply("the tip", 0.1905).test(context({ reply: "Elle fléchit de 0,25 mm." }))).toMatch(/^no number within 10 % of 0.1905 in "Elle/);
    expect(await numberInReply("the stress", resultValue((r) => r.fields.vonMises.max / 1e6), { scales: [1, 1e-6] }).test(context({ reply: "von Mises 1.2e8 Pa" }))).toBe(true);
    expect(await numberInReply("the yield", yieldOfMaterial(), { tolerance: 0.01 }).test(context({ reply: "limite 235 MPa" }))).toBe(true);
    expect(await numberInReply("the stress", resultValue((r) => r.fields.vonMises.max)).test(context({ answer: null, reply: "1" }))).toBe("nothing to compare: no current results");
  });
});

describe("the checks of reference sets and arrangements", () => {
  const lid = (extra = {}) => ({ id: 2, name: "couvercle", doc: 7, referenceSet: "bloc seul", individuallyPositioned: true, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 20, 1], ...extra });
  const client = (used = []) => ({
    arrangementsAndSets: async () => ({ arrangements: [{ id: 1, name: "closed" }, { id: 2, name: "ouvert" }], activeArrangement: 1, referenceSets: [{ id: 1, name: "bloc seul", bodies: ["block:1"] }] }),
    useArrangement: async (_doc, id) => (used.push(id), [{ id: 2, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 70, 1] }]),
  });

  it("read the set a component shows and what it holds", async () => {
    const state = { assembly: { components: [lid()] } };
    expect(await referenceSetShown("couvercle", "bloc seul", 1).test({ state, client: client() })).toBe(true);
    expect(await referenceSetShown("couvercle", "bloc seul", 2).test({ state, client: client() })).toBe("the set holds 1");
    expect(await referenceSetShown("couvercle", "autre", 1).test({ state: { assembly: { components: [lid({ referenceSet: "model" })] } }, client: client() })).toBe("couvercle shows model");
  });

  it("read whether a component is placed for each arrangement", () => {
    expect(individuallyPositioned("couvercle").test({ state: { assembly: { components: [lid()] } } })).toBe(true);
    expect(individuallyPositioned("couvercle").test({ state: { assembly: { components: [lid({ individuallyPositioned: undefined })] } } })).toBe("couvercle is placed once for all arrangements");
  });

  it("use an arrangement to measure the rise of a component, then use the one that was in use again", async () => {
    const state = { assembly: { components: [lid()] } };
    const used = [];
    expect(await arrangementRaises("ouvert", "couvercle", 50).test({ state, client: client(used), doc: 4 })).toBe(true);
    expect(used).toEqual([2, 1]);
    expect(await arrangementRaises("ouvert", "couvercle", 30).test({ state, client: client(), doc: 4 })).toBe("couvercle 50.00 mm higher");
    expect(await arrangementRaises("closed", "couvercle", 0).test({ state, client: client(), doc: 4 })).toBe("closed is the arrangement in use");
    expect(await arrangementRaises("autre", "couvercle", 0).test({ state, client: client(), doc: 4 })).toBe("arrangements closed ouvert");
  });
});
