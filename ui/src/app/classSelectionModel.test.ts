// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { AssemblyComponent } from "../engine/types";
import { applyFound, componentCandidate, componentsWithin, emptyQuery, engineAnswered, engineQuery, evaluate, occurrencesWithin, nameMatcher, parseLayers, readSavedQueries, scopeRoot, setMembers, setTargets, typeFilterClass, withSavedQuery, type Candidate, type Criterion, type SetContext, type ClassQuery } from "./classSelectionModel";
import type { Target } from "./store";

function component(id: number, path: number[], name: string, children: AssemblyComponent[] = [], extra: Partial<AssemblyComponent> = {}): AssemblyComponent {
  return { id, path, part: `p-${name}`, partName: name, name, doc: id + 10, loaded: true, transform: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, matrix: [], referenceSet: "model", suppressed: false, visible: true, bodies: 1, children, ...extra };
}

// The displayed assembly: BOLT-M6 and NUT-M6 at the top, a FRAME holding a BOLT-M8 and a SUB holding WASHER.
const tree: AssemblyComponent[] = [
  component(1, [1], "BOLT-M6"),
  component(2, [2], "NUT-M6", [], { visible: false }),
  component(3, [3], "FRAME", [component(4, [3, 4], "BOLT-M8", [], { color: [1, 0, 0] }), component(5, [3, 5], "SUB", [component(6, [3, 5, 6], "WASHER", [], { loaded: false })])]),
];

const all = (root: number[] = [], depth: number | null = null) => componentsWithin(tree, root, depth).map((each) => componentCandidate(each, each.id === 4 ? "lightweight" : "exact"));
const names = (found: Candidate[]) => found.map((each) => each.name);
const none = new Map<number, Set<number>>();
const query = (patch: Partial<ClassQuery>): ClassQuery => ({ ...emptyQuery("component"), ...patch });

describe("name patterns", () => {
  it("contains, begins with and exactly ignore case unless asked", () => {
    expect(nameMatcher("contains", "m6")!("BOLT-M6")).toBe(true);
    expect(nameMatcher("contains", "m6", true)!("BOLT-M6")).toBe(false);
    expect(nameMatcher("begins", "bolt")!("BOLT-M6")).toBe(true);
    expect(nameMatcher("begins", "m6")!("BOLT-M6")).toBe(false);
    expect(nameMatcher("exactly", "bolt-m6")!("BOLT-M6")).toBe(true);
    expect(nameMatcher("exactly", "bolt")!("BOLT-M6")).toBe(false);
  });

  it("reads * and ? as wildcards over the whole name, and every other character as itself", () => {
    expect(nameMatcher("wildcard", "BOLT-*")!("BOLT-M6")).toBe(true);
    expect(nameMatcher("wildcard", "*-M?")!("NUT-M6")).toBe(true);
    expect(nameMatcher("wildcard", "*-M?")!("NUT-M10")).toBe(false);
    expect(nameMatcher("wildcard", "a.b")!("axb")).toBe(false);
    expect(nameMatcher("wildcard", "a.b")!("a.b")).toBe(true);
  });

  it("takes a regular expression, and refuses one that does not compile", () => {
    expect(nameMatcher("regex", "M[0-9]+$")!("BOLT-M10")).toBe(true);
    expect(nameMatcher("regex", "(")).toBeNull();
  });
});

describe("layers", () => {
  it("reads single layers and ranges, refusing those out of 1 to 256", () => {
    expect([...parseLayers("1, 5-7")!]).toEqual([1, 5, 6, 7]);
    expect(parseLayers("0")).toBeNull();
    expect(parseLayers("300")).toBeNull();
    expect(parseLayers("7-5")).toBeNull();
    expect(parseLayers("")).toBeNull();
  });
});

describe("depth and scope", () => {
  it("walks every level, or as many as the depth says", () => {
    expect(names(all())).toEqual(["BOLT-M6", "NUT-M6", "FRAME", "BOLT-M8", "SUB", "WASHER"]);
    expect(names(all([], 1))).toEqual(["BOLT-M6", "NUT-M6", "FRAME"]);
    expect(names(all([], 2))).toEqual(["BOLT-M6", "NUT-M6", "FRAME", "BOLT-M8", "SUB"]);
  });

  it("searches under a chosen subassembly, its children at depth 1", () => {
    expect(names(all([3], 1))).toEqual(["BOLT-M8", "SUB"]);
    expect(names(all([3, 5]))).toEqual(["WASHER"]);
    expect(all([9])).toEqual([]);
  });

  it("roots the scope at the displayed assembly, the work part, or the chosen component", () => {
    expect(scopeRoot(query({ scope: "displayed" }), [3])).toEqual([]);
    expect(scopeRoot(query({ scope: "work" }), [3])).toEqual([3]);
    expect(scopeRoot(query({ scope: "work" }), null)).toEqual([]);
    expect(scopeRoot(query({ scope: "component", root: [3, 5] }), null)).toEqual([3, 5]);
    expect(scopeRoot(query({ scope: "component" }), null)).toBeNull();
  });
});

describe("criteria", () => {
  it("keeps every candidate without an active criterion, a blank row counting for nothing", () => {
    expect(evaluate(query({ criteria: [{ kind: "name", mode: "contains", text: "" }] }), all(), none)).toHaveLength(6);
  });

  it("combines criteria with and, or with or", () => {
    const criteria = [
      { kind: "name", mode: "begins", text: "BOLT" },
      { kind: "state", state: "lightweight" },
    ] as ClassQuery["criteria"];
    expect(names(evaluate(query({ criteria }), all(), none))).toEqual(["BOLT-M8"]);
    expect(names(evaluate(query({ criteria, combine: "any" }), all(), none))).toEqual(["BOLT-M6", "BOLT-M8"]);
  });

  it("finds components by state: hidden, not loaded", () => {
    expect(names(evaluate(query({ criteria: [{ kind: "state", state: "hidden" }] }), all(), none))).toEqual(["NUT-M6"]);
    expect(names(evaluate(query({ criteria: [{ kind: "state", state: "unloaded" }] }), all(), none))).toEqual(["WASHER"]);
  });

  it("compares attributes as text or as numbers, and tells whether one exists", () => {
    const attribute = (name: string, op: "exists" | "=" | ">" | "<=", value = "") => evaluate(query({ criteria: [{ kind: "attribute", name, op, value }] }), all(), none);
    expect(names(attribute("partName", "=", "frame"))).toEqual(["FRAME"]);
    expect(names(attribute("components", ">", "0"))).toEqual(["FRAME", "SUB"]);
    expect(names(attribute("components", "<=", "abc"))).toEqual([]);
    expect(names(attribute("color", "exists"))).toEqual(["BOLT-M8"]);
  });

  it("matches a colour exactly or within a tolerance", () => {
    expect(names(evaluate(query({ criteria: [{ kind: "color", rgb: [0.95, 0, 0], tolerance: 0 }] }), all(), none))).toEqual([]);
    expect(names(evaluate(query({ criteria: [{ kind: "color", rgb: [0.95, 0, 0], tolerance: 0.05 }] }), all(), none))).toEqual(["BOLT-M8"]);
  });

  it("asks the engine for the geometry of faces, one query per criterion, and reads its answer by id", () => {
    const radius = { kind: "radius", min: 8, max: 12 } as const;
    expect(engineQuery("face", radius)).toEqual({ kind: "face", radius: { min: 8, max: 12 } });
    expect(engineQuery("face", { kind: "layer", layers: "2-3" })).toEqual({ kind: "face", layers: [2, 3] });
    expect(engineQuery("face", { kind: "name", mode: "contains", text: "wall" })).toBeNull();
    expect(engineQuery("body", { kind: "layer", layers: "2" })).toBeNull();
    const faces: Candidate[] = [1, 2, 3].map((id) => ({ target: { kind: "face", id }, label: `f${id}`, name: id === 3 ? "cylinder:3:wall" : `f${id}`, values: {}, states: [] }));
    const faceQuery: ClassQuery = { ...emptyQuery("face"), criteria: [radius, { kind: "name", mode: "contains", text: "wall" }] };
    expect(evaluate(faceQuery, faces, new Map([[0, new Set([2, 3])]])).map((each) => each.target.id)).toEqual([3]);
    expect(evaluate({ ...faceQuery, combine: "any" }, faces, new Map([[0, new Set([2])]])).map((each) => each.target.id)).toEqual([2, 3]);
    // Not answered yet: nothing is found by it.
    expect(evaluate({ ...faceQuery, criteria: [radius] }, faces, none)).toEqual([]);
  });
});

describe("actions on the selection", () => {
  const same = (a: Target, b: Target) => a.kind === b.kind && a.id === b.id;
  const t = (id: number): Target => ({ kind: "body", id });
  it("selects, adds, removes and inverts", () => {
    const held = [t(1), t(2)];
    const found = [t(2), t(3)];
    expect(applyFound(held, found, "select", same)).toEqual([t(2), t(3)]);
    expect(applyFound(held, found, "add", same)).toEqual([t(1), t(2), t(3)]);
    expect(applyFound(held, found, "remove", same)).toEqual([t(1)]);
    expect(applyFound(held, found, "invert", same)).toEqual([t(1), t(3)]);
  });

  it("maps the Type Filter to a class for Select All", () => {
    expect(typeFilterClass("none")).toBeNull();
    expect(typeFilterClass("datumPlane")).toBe("datum");
    expect(typeFilterClass("component")).toBe("component");
  });
});

describe("saved sets", () => {
  it("replaces a set of the same name and leaves out what cannot be read", () => {
    const first = { name: "bolts", query: query({ criteria: [{ kind: "name", mode: "wildcard", text: "BOLT*" }] }) };
    const sets = withSavedQuery(withSavedQuery([], first), { ...first, query: query({ depth: 1 }) });
    expect(sets).toHaveLength(1);
    expect(sets[0]!.query.depth).toBe(1);
    const read = readSavedQueries(JSON.parse(JSON.stringify([...sets, { name: "bad", query: { type: "nothing" } }, 4])));
    expect(read).toEqual(sets);
    expect(readSavedQueries("x")).toEqual([]);
  });
});

describe("selection sets", () => {
  const context = (faces: string[], extra: Partial<SetContext> = {}): SetContext => ({
    faces,
    edges: ["e:1", "e:2"],
    bodies: ["Body", "Block"],
    features: new Set([1, 4]),
    hasComponent: (path) => path.join("/") === "3/4",
    ...extra,
  });

  it("keeps faces, edges and bodies by name, features by id, components by path, once each, and not what it cannot name", () => {
    const selection: Target[] = [
      { kind: "face", id: 2 },
      { kind: "face", id: 2 },
      { kind: "edge", id: 1 },
      { kind: "body", id: 2 },
      { kind: "feature", id: 4 },
      { kind: "component", id: 4, path: [3, 4] },
      { kind: "vertex", id: 1 },
      { kind: "face", id: 9 },
    ];
    expect(setMembers(selection, context(["f:a", "f:b"]))).toEqual([
      { kind: "face", name: "f:b" },
      { kind: "edge", name: "e:1" },
      { kind: "body", name: "Block" },
      { kind: "feature", id: 4 },
      { kind: "component", path: [3, 4] },
    ]);
  });

  it("finds the members again by name after the faces moved, and counts what is gone", () => {
    const members = setMembers([{ kind: "face", id: 2 }, { kind: "feature", id: 1 }, { kind: "component", id: 4, path: [3, 4] }], context(["f:a", "f:b"]));
    const later = setTargets([...members, { kind: "feature", id: 7 }, { kind: "component", path: [2] }], context(["f:new", "f:a", "f:b"]));
    expect(later.targets).toEqual([{ kind: "face", id: 3 }, { kind: "feature", id: 1 }, { kind: "component", id: 4, path: [3, 4] }]);
    expect(later.missing).toBe(2);
    expect(setTargets(members, context(["f:a"])).missing).toBe(1);
  });
});

describe("geometry of components", () => {
  const occurrences = [
    { path: [], visible: true },
    { path: [1], visible: true },
    { path: [1, 2], visible: true },
    { path: [1, 2, 3], visible: true },
    { path: [4], visible: false },
  ];
  it("searches the occurrences under the root down to the depth, shown ones only, never the displayed part", () => {
    expect(occurrencesWithin(occurrences, [], null).map((each) => each.path)).toEqual([[1], [1, 2], [1, 2, 3]]);
    expect(occurrencesWithin(occurrences, [1], 1).map((each) => each.path)).toEqual([[1, 2]]);
    expect(occurrencesWithin(occurrences, [], 2).map((each) => each.path)).toEqual([[1], [1, 2]]);
  });
  it("asks the engine what a body of a component takes from its part, and the page its name", () => {
    const colour: Criterion = { kind: "color", rgb: [1, 0, 0], tolerance: 0 };
    expect(engineAnswered("body", colour, { inComponent: true })).toBe(true);
    expect(engineAnswered("body", colour, {})).toBe(false);
    expect(engineAnswered("body", { kind: "name", mode: "contains", text: "a" }, { inComponent: true })).toBe(false);
    expect(engineQuery("body", colour)).toBeNull();
    expect(engineQuery("body", colour, true)).toEqual({ kind: "body", color: { rgb: [1, 0, 0], tolerance: 0 } });
    const own: Candidate = { target: { kind: "body", id: 1 }, label: "a", name: "a", values: {}, color: [1, 0, 0], states: [] };
    const inside: Candidate = { target: { kind: "face", id: 41 }, label: "b", name: "b", values: {}, states: [], inComponent: true };
    const query: ClassQuery = { ...emptyQuery("body"), criteria: [colour] };
    expect(evaluate(query, [own, inside], new Map([[0, new Set([41])]])).map((each) => each.name)).toEqual(["a", "b"]);
    expect(evaluate(query, [own, inside], new Map()).map((each) => each.name)).toEqual(["a"]);
  });
  it("reads the attributes of a component over those of its part", () => {
    const found = componentCandidate(component(7, [7], "bracket", [], { partAttributes: { Supplier: "ACME", Revision: 2 }, attributes: { Revision: 3 } }), "exact");
    const query = (name: string, value: string): ClassQuery => ({ ...emptyQuery("component"), criteria: [{ kind: "attribute", name, op: "=", value }] });
    expect(evaluate(query("supplier", "acme"), [found], new Map())).toHaveLength(1);
    expect(evaluate(query("Revision", "3"), [found], new Map())).toHaveLength(1);
    expect(evaluate(query("Revision", "2"), [found], new Map())).toHaveLength(0);
  });
});
