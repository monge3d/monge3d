// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { AssemblyComponent, AssemblyConstraint, AssemblyOccurrence, Vec3, Wireframe } from "../engine/types";
import { MOVE_ANGLE_HANDLE, MOVE_DISTANCE_HANDLE, motionHandles, reversedAxis, brokenFormula, componentsHeld, constraintsToShow, exceptionOf, withException, CLEARANCE_KINDS, LINK_STATES, isOpening, openingBatches, mirrorProblem, mirrorRows, planarFace, type MirrorAssemblyDialog, inWorkFrame, locationFrame, withoutSuppressed, NO_TURN, placedAxes, placedMatrix, activeWorkPart, backgroundAssemblyCommands, addCount, EMPTY_PART_GAP, listSelection, meshExtent, placedChoices, scatteredOrigins, linkCopies, locateEntity, withoutBodies, withPartCounts, placedFeatures, placedFrame, placedWireframe, unplacedPoint, UndoTrail, placedMesh, componentAt, insideWorkPart, workPartTitle, closedEdgeOfFace, componentDatumsOf, constraintObjectPicks, constraintInError, constraintInputOf, constraintSteps, constraintTitle, furtherBonds, moveOptionsOf, nextMoveStep, withObject, datumChoices, withComponent, withoutActive, draggedMatrix, DYNAMIC_HANDLE, dynamicHandles, editDialogOf, highlightsOf, interferenceText, loadedParts, motionOf, refOf, type AssemblyPickRef, navigatorRows, occurrenceOf, placementOf, replacedComponents, uniqueRows, uniqueNameProblem, type MakeUniqueDialog, type ConstraintsDialog, type MoveComponentDialog, type ReplaceComponentDialog } from "./assemblyModel";

const constraints = (patch: Partial<ConstraintsDialog>): ConstraintsDialog => ({ kind: "constraints", type: "touchAlign", orientation: "preferTouch", value: "0", first: null, second: null, step: "first", editing: null, last: null, error: "", ...patch });
const face = (id: number) => ({ ref: { type: "face" as const, assemblyId: id }, label: `Face ${id}` });
const names = (path: readonly number[]) => (path[0] === 1 ? "plate" : path[0] === 2 ? "pin" : "the assembly");

describe("constraintInputOf", () => {
  it("asks for the objects the type takes, in order", () => {
    expect(constraintInputOf(constraints({}))).toBe("Select First Object");
    expect(constraintInputOf(constraints({ first: face(4) }))).toBe("Select Second Object");
    expect(constraintInputOf(constraints({ type: "concentric", first: face(4) }))).toBe("Select Second Circular Edge");
  });
  it("gives a Touch Align with its orientation, and no value", () => {
    expect(constraintInputOf(constraints({ first: face(4), second: face(1), orientation: "align" }))).toEqual({ type: "touchAlign", a: face(4).ref, b: face(1).ref, orientation: "align" });
  });
  it("gives a Distance its value, a number or a formula, and refuses none", () => {
    expect(constraintInputOf(constraints({ type: "distance", first: face(4), second: face(1), value: "35" }))).toMatchObject({ type: "distance", value: 35 });
    expect(constraintInputOf(constraints({ type: "distance", first: face(4), second: face(1), value: "gap*2" }))).toMatchObject({ value: "gap*2" });
    expect(constraintInputOf(constraints({ type: "angle", first: face(4), second: face(1), value: " " }))).toBe("Type an angle");
  });
  it("makes a Fix of one component, without a second object", () => {
    expect(constraintInputOf(constraints({ type: "fix", first: { ref: { occurrence: [1] }, label: "plate" }, second: face(3) }))).toEqual({ type: "fix", a: { occurrence: [1] } });
  });
});

describe("constraintTitle", () => {
  const stored = (patch: Partial<AssemblyConstraint>): AssemblyConstraint => ({ id: 1, type: "touchAlign", a: { occurrence: [2], ref: { type: "face", id: 3 } }, b: { occurrence: [1], ref: { type: "face", id: 2 } }, suppressed: false, status: "solved", message: "", ...patch });
  it("names a Touch Align by what it does, then its components", () => {
    expect(constraintTitle(stored({}), names)).toBe("Touch (pin, plate)");
    expect(constraintTitle(stored({ aligned: true }), names)).toBe("Align (pin, plate)");
    expect(constraintTitle(stored({ orientation: "inferCenterAxis" }), names)).toBe("Align (pin, plate)");
  });
  it("shows the value of a Distance and the single component of a Fix", () => {
    expect(constraintTitle(stored({ type: "distance", value: 35 }), names)).toBe("Distance (pin, plate) = 35");
    expect(constraintTitle(stored({ type: "fix", a: { occurrence: [1] }, b: undefined }), names)).toBe("Fix (plate)");
  });
  it("files conflicts, failures and lost references under Error, not redundancy", () => {
    expect(["conflicting", "notConverged", "lost", "redundant", "solved"].map(constraintInError)).toEqual([true, true, true, false, false]);
  });
  it("redefines a stored constraint from its own references", () => {
    const edit = editDialogOf(stored({ type: "distance", value: 5, id: 7 }), names);
    expect(edit).toMatchObject({ type: "distance", value: "5", editing: 7, first: { label: "Face of pin" }, second: { label: "Face of plate" } });
    const planes = editDialogOf(stored({ a: { occurrence: [2], ref: { type: "feature", id: 4 } }, b: { occurrence: [1], ref: { type: "datum", name: "XY" } } }), names);
    expect([planes.first?.label, planes.second?.label]).toEqual(["Datum (4) of pin", "XY Plane of DCS (0) of plate"]);
    expect(editDialogOf(stored({ a: { occurrence: [2], ref: { type: "edge", id: 1 } }, b: { occurrence: [1], ref: { type: "feature", id: 6, axis: "Z" } } }), names).second?.label).toBe("Z Axis of DCS (6) of plate");
    expect(constraintInputOf(edit)).toMatchObject({ a: { occurrence: [2] }, b: { occurrence: [1] }, value: 5 });
  });
});

describe("highlightsOf", () => {
  it("keeps the faces and edges of one occurrence, selection over preselection", () => {
    const occurrence = { faceBase: 6, faceCount: 6, edgeBase: 12, edgeCount: 12 } as unknown as AssemblyOccurrence;
    const found = highlightsOf(occurrence, [{ kind: "face", id: 7 }, { kind: "face", id: 3 }], [{ kind: "face", id: 7 }, { kind: "edge", id: 24 }, { kind: "edge", id: 25 }]);
    expect([...found]).toEqual([["f:7", "selected"], ["e:24", "preselected"]]);
  });
});

describe("interferenceText", () => {
  const name = (path: readonly number[]) => (path[0] === 1 ? "casing" : "bolt");
  it("gives the volume in common of a clash", () => {
    expect(interferenceText({ a: [1], b: [2], type: "hard", volume: 1250.00004, distance: 0 }, name)).toEqual({ pair: "casing / bolt", type: "Hard", value: "1250 mm³ in common" });
  });
  it("gives the distance of two parts apart", () => {
    expect(interferenceText({ a: [1], b: [2], type: "clear", volume: 0, distance: 5 }, name).value).toBe("5 mm apart");
  });
});

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const occurrence = (path: number[], faceBase: number, faceCount: number): AssemblyOccurrence => ({ path, part: "p", doc: 1, matrix: IDENTITY, visible: true, referenceSet: "model", faceBase, edgeBase: faceBase * 2, vertexBase: 0, faceCount, edgeCount: faceCount * 2, vertexCount: 0 });

const dialog = (patch: Partial<MoveComponentDialog>): MoveComponentDialog => ({ kind: "moveComponent", components: [1], motion: "distance", vector: "+X", distance: "", angle: "", axisPoint: null, vectorRef: null, from: null, to: null, step: "components", dragged: null, error: "", ...patch });

describe("occurrenceOf", () => {
  const occurrences = [occurrence([], 0, 2), occurrence([1], 2, 6), occurrence([2], 8, 6)];
  it("finds the occurrence whose range holds the id", () => {
    expect(occurrenceOf(occurrences, "face", 3)?.path).toEqual([1]);
    expect(occurrenceOf(occurrences, "face", 8)?.path).toEqual([1]);
    expect(occurrenceOf(occurrences, "face", 9)?.path).toEqual([2]);
    expect(occurrenceOf(occurrences, "edge", 17)?.path).toEqual([2]);
  });
  it("leaves the assembly's own geometry and ids beyond the last to the part", () => {
    expect(occurrenceOf(occurrences, "face", 1)).toBeNull();
    expect(occurrenceOf(occurrences, "face", 15)).toBeNull();
  });
});

describe("navigatorRows", () => {
  it("lists the tree depth first with its depth", () => {
    const node = (id: number, children: AssemblyComponent[] = []) => ({ id, children }) as unknown as AssemblyComponent;
    expect(navigatorRows([node(1, [node(3)]), node(2)]).map((row) => [row.component.id, row.depth])).toEqual([[1, 0], [3, 1], [2, 0]]);
  });
});

describe("loadedParts", () => {
  it("names the parts of the session and leaves the displayed one out", () => {
    const documents = [{ doc: 1, content: '{"name":"casing"}' }, { doc: 2, content: '{"name":"","features":[{"id":1}]}' }, { doc: 3, content: "{}" }];
    expect(loadedParts(documents, 3, new Map([[2, "bolt"]]))).toEqual([{ doc: 1, name: "casing", named: true }, { doc: 2, name: "bolt", named: false }]);
  });

  it("leaves out the empty documents File > New left behind", () => {
    const documents = [{ doc: 4, content: '{"name":"","features":[]}' }, { doc: 6, content: '{"name":"","features":[{"id":0,"type":"datumCsys"}]}' }, { doc: 5, content: '{"name":"","assembly":{"components":[{"id":1}]}}' }];
    expect(loadedParts(documents, null, new Map([[4, "model1"]]))).toEqual([{ doc: 5, name: "Untitled part 5", named: false }]);
  });

  it("leaves out drawings", () => {
    const documents = [{ doc: 1, content: '{"name":"casing","features":[{"id":1}]}' }, { doc: 2, content: '{"name":"casing_dwg","drawing":{"sheets":[]}}' }];
    expect(loadedParts(documents, null, new Map())).toEqual([{ doc: 1, name: "casing", named: true }]);
  });
});

describe("motionOf", () => {
  it("builds a distance along an axis", () => {
    expect(motionOf(dialog({ distance: "25", vector: "-Y" }), [0, 0, 0])).toEqual({ type: "distance", vector: [0, -1, 0], distance: 25 });
  });
  it("turns about the component origin unless a point is given", () => {
    expect(motionOf(dialog({ motion: "angle", angle: "90", vector: "+Z" }), [5, 0, 0])).toEqual({ type: "angle", axis: { point: [5, 0, 0], direction: [0, 0, 1] }, angle: 90 });
  });
  it("says what is missing", () => {
    expect(motionOf(dialog({ distance: "abc" }), [0, 0, 0])).toBe("Type a distance");
    expect(motionOf(dialog({ motion: "pointToPoint" }), [0, 0, 0])).toBe("Specify the From Point");
    const from = { kind: "edge" as const, id: 4, label: "Edge" };
    expect(motionOf(dialog({ motion: "pointToPoint", from, to: { ...from, id: 9 } }), [0, 0, 0])).toEqual({ type: "pointToPoint", from: { type: "edge", assemblyId: 4 }, to: { type: "edge", assemblyId: 9 } });
  });
  it("sends a snapped location as its coordinates", () => {
    const at = (x: number): AssemblyPickRef => ({ kind: "location", id: 0, label: "Mid Point", at: [x, 2, 3] });
    expect(motionOf(dialog({ motion: "pointToPoint", from: at(1), to: at(7) }), [0, 0, 0])).toEqual({ type: "pointToPoint", from: [1, 2, 3], to: [7, 2, 3] });
    expect(motionOf(dialog({ motion: "pointToPoint", from: { kind: "vertex", id: 5, label: "Vertex" }, to: at(7) }), [0, 0, 0])).toEqual({ type: "pointToPoint", from: { type: "vertex", assemblyId: 5 }, to: [7, 2, 3] });
    expect(motionOf(dialog({ motion: "angle", angle: "45", vector: "+Z", axisPoint: at(4) }), [0, 0, 0])).toEqual({ type: "angle", axis: { point: [4, 2, 3], direction: [0, 0, 1] }, angle: 45 });
    expect(refOf(at(4))).toEqual({ type: "point", at: [4, 2, 3] });
  });
});

describe("Dynamic handles", () => {
  const placed = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1];
  it("puts an arrow along each axis of the component and a ball about it", () => {
    const handles = dynamicHandles(placed, 50);
    expect(handles.map((handle) => handle.id)).toEqual([51, 52, 53, 54, 55, 56]);
    expect(handles[0]!.direction).toEqual([0, 1, 0]);
    expect(handles[3]!.radial).toEqual([-40, 0, 0]);
  });
  it("moves along the axis of the component", () => {
    expect(placementOf(draggedMatrix(placed, DYNAMIC_HANDLE, 5)).origin).toEqual([10, 25, 30]);
  });
  it("turns about an axis through the origin, keeping the frame rigid", () => {
    const turned = placementOf(draggedMatrix(placed, DYNAMIC_HANDLE + 5, 90));
    expect(turned.origin).toEqual([10, 20, 30]);
    expect(turned.x.map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([-1, 0, 0]);
    expect(turned.z).toEqual([0, 0, 1]);
  });
});

describe("selection paths of the assembly dialogs", () => {
  const label = (id: number) => (id === 1 ? "plate" : "pin");
  it("gives a component of the tree to Move Component, toggling it", () => {
    const added = withComponent(dialog({ components: [] }), 2, label) as MoveComponentDialog;
    expect(added.components).toEqual([2]);
    expect((withComponent(added, 2, label) as MoveComponentDialog).components).toEqual([]);
    expect(withComponent(dialog({ step: "vector" }), 2, label)).toBeNull();
  });
  it("fills Fix and Bond with whole components, refuses them for geometry types", () => {
    const bond = withComponent(constraints({ type: "bond" }), 1, label) as ConstraintsDialog;
    expect(bond.first).toEqual({ ref: { occurrence: [1] }, label: "Component plate" });
    expect(bond.step).toBe("second");
    expect(withComponent(constraints({ type: "touchAlign" }), 1, label)).toBeNull();
  });
  it("refuses the same component twice in Simple Interference", () => {
    const compare = { kind: "interference" as const, first: 1, second: null, step: "second" as const, result: null, error: "" };
    expect(withComponent(compare, 1, label)).toMatch(/another component/);
    expect(withComponent(compare, 2, label)).toMatchObject({ first: 1, second: 2 });
  });
  it("empties the active step on a click in the background, and leaves a step already empty alone", () => {
    const compare = { kind: "interference" as const, first: 1, second: 2, step: "second" as const, result: null, error: "" };
    expect(withoutActive(compare)).toMatchObject({ first: 1, second: null });
    expect(withoutActive({ ...compare, second: null })).toBeNull();
    const bond = withComponent(constraints({ type: "bond" }), 1, label) as ConstraintsDialog;
    expect(withoutActive({ ...bond, step: "first" })).toMatchObject({ first: null });
    expect(withoutActive(bond)).toBeNull();
  });
  it("lists datum planes, axes and the planes and axes of a coordinate system, wrapped in their occurrence", () => {
    const listed = datumChoices([{ id: 1, type: "datumCsys" }, { id: 2, type: "extrude" }, { id: 3, type: "datumPlane" }, { id: 4, type: "datumAxis", suppressed: true }], { occurrence: [5], label: "pin" }, (feature) => `F${feature.id}`);
    expect(listed.slice(0, 6).map((each) => each.ref)).toContainEqual({ occurrence: [5], ref: { type: "datum", name: "XZ" } });
    expect(listed.slice(6).map((each) => each.label)).toEqual(["XY Plane of F1 of pin", "XZ Plane of F1 of pin", "YZ Plane of F1 of pin", "X Axis of F1 of pin", "Y Axis of F1 of pin", "Z Axis of F1 of pin", "F3 of pin"]);
    expect(listed[6]!.ref).toEqual({ occurrence: [5], ref: { type: "feature", id: 1, plane: "XY" } });
    expect(datumChoices([{ id: 3, type: "datumPlane" }], null, () => "D").at(-1)!.ref).toEqual({ type: "feature", id: 3 });
  });
  it("takes a datum chosen as the vector of a motion, and a vector alone as the axis of an angle", () => {
    const ref = { occurrence: [1], ref: { type: "feature" as const, id: 3, axis: "Z" as const } };
    const vectorRef = { kind: "reference" as const, id: 0, label: "Z", ref };
    expect(motionOf(dialog({ distance: "5", vectorRef }), [0, 0, 0])).toEqual({ type: "distance", vector: ref, distance: 5 });
    expect(motionOf(dialog({ motion: "angle", angle: "90", vectorRef }), [0, 0, 0])).toEqual({ type: "angle", axis: ref, angle: 90 });
    const edge = { kind: "edge" as const, id: 7, label: "Edge" };
    expect(motionOf(dialog({ motion: "angle", angle: "90", vectorRef: edge, axisPoint: { kind: "vertex", id: 2, label: "V" } }), [0, 0, 0])).toEqual({ type: "angle", axis: { point: { type: "vertex", assemblyId: 2 }, direction: { type: "edge", assemblyId: 7 } }, angle: 90 });
  });
  it("finds the closed edge that bounds a face, the circle of a cylinder", () => {
    // A band of triangles between two squares standing for circles; edge 2 is the top loop, edge 3 an open line elsewhere.
    const ring = (z: number) => [1, 0, z, 0, 1, z, -1, 0, z, 0, -1, z];
    const positions = new Float32Array([...ring(0), ...ring(1), 5, 5, 5]);
    const indices = new Uint32Array([0, 1, 4, 1, 5, 4, 1, 2, 5, 2, 6, 5, 2, 3, 6, 3, 7, 6, 3, 0, 7, 0, 4, 7, 8, 8, 8]);
    const loop = (z: number) => [...ring(z), 1, 0, z];
    const edgePositions = new Float32Array([...loop(1), 5, 5, 5, 6, 6, 6, 7, 7, 7]);
    const mesh = { faceRanges: new Uint32Array([1, 0, 24, 2, 24, 3]), edgeRanges: new Uint32Array([3, 5, 3, 2, 0, 5]), positions, indices, edgePositions };
    expect(closedEdgeOfFace(mesh, 1)).toBe(2);
    expect(closedEdgeOfFace(mesh, 2)).toBeNull();
    expect(closedEdgeOfFace(mesh, 9)).toBeNull();
  });
  it("takes the circle nearest the point clicked on a round face", () => {
    // A band between two loops: edge 1 at z = 0, edge 2 at z = 1.
    const ring = (z: number) => [1, 0, z, 0, 1, z, -1, 0, z, 0, -1, z];
    const positions = new Float32Array([...ring(0), ...ring(1)]);
    const indices = new Uint32Array([0, 1, 4, 1, 5, 4, 1, 2, 5, 2, 6, 5, 2, 3, 6, 3, 7, 6, 3, 0, 7, 0, 4, 7]);
    const loop = (z: number) => [...ring(z), 1, 0, z];
    const mesh = { faceRanges: new Uint32Array([1, 0, 24]), edgeRanges: new Uint32Array([1, 0, 5, 2, 5, 5]), positions, indices, edgePositions: new Float32Array([...loop(0), ...loop(1)]) };
    expect(closedEdgeOfFace(mesh, 1)).toBe(1);
    expect(closedEdgeOfFace(mesh, 1, [0.7, 0.7, 0.9])).toBe(2);
    expect(closedEdgeOfFace(mesh, 1, [0.7, 0.7, 0.2])).toBe(1);
  });
});

describe("datums of components in the graphics window", () => {
  const display = { size: 80, width: 1.5, color: null };
  const wire = {
    planes: [{ feature: 4, frame: { origin: [0, 0, 5] as [number, number, number], x: [1, 0, 0] as [number, number, number], y: [0, 1, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] }, extent: { min: [-1, -1] as [number, number], max: [1, 1] as [number, number] }, ref: { type: "feature" as const, id: 4 } }],
    axes: [{ feature: 5, point: [0, 0, 0] as [number, number, number], direction: [0, 0, 1] as [number, number, number], extent: [0, 10] as [number, number], ref: { type: "feature" as const, id: 5 } }],
    systems: [],
  };
  const occurrence = (patch: Partial<AssemblyOccurrence>): AssemblyOccurrence => ({ path: [2], part: "pin", doc: 9, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1], visible: true, referenceSet: "entire", faceBase: 10, edgeBase: 20, vertexBase: 30, faceCount: 3, edgeCount: 3, vertexCount: 2, ...patch });
  const options = { firstId: 1000, hidden: new Set<string>(), label: () => "pin", csys: display, absolute: { ...display, size: 100 } };
  it("places the datums of a part where its component is, each with what a pick of it refers to", () => {
    const { objects, systems, table } = componentDatumsOf([occurrence({})], new Map([[9, { wire, csys: {} }]]), options);
    expect(systems).toHaveLength(1);
    expect(systems[0]!.origin).toEqual([100, 0, 0]);
    expect(systems[0]!.display.size).toBe(100);
    const plane = objects.find((object) => object.kind === "plane")!;
    expect(plane.kind === "plane" && plane.frame.origin).toEqual([100, 0, 5]);
    expect(table.get(plane.id)).toEqual({ kind: "datum", component: 2, ref: { occurrence: [2], ref: { type: "feature", id: 4 } }, label: "Datum Plane (4) of pin" });
    expect(table.get(systems[0]!.planes[0])!.ref).toEqual({ occurrence: [2], ref: { type: "datum", name: "XY" } });
    expect(table.size).toBe(8);
  });
  it("leaves out a component in the Model display set, the types hidden and the components not shown", () => {
    const parts = new Map([[9, { wire, csys: {} }]]);
    expect(componentDatumsOf([occurrence({ referenceSet: "model", features: [] })], parts, options).table.size).toBe(0);
    expect(componentDatumsOf([occurrence({ visible: false })], parts, options).table.size).toBe(0);
    // A part that deleted DCS (0) shows only its own datums.
    expect(componentDatumsOf([occurrence({})], new Map([[9, { wire, csys: {}, absoluteCsys: false }]]), options).table.size).toBe(2);
    const narrowed = componentDatumsOf([occurrence({ referenceSet: "custom" as AssemblyOccurrence["referenceSet"], features: [5] })], parts, options);
    expect([...narrowed.table.values()].map((each) => each.label)).toEqual(["Datum Axis (5) of pin"]);
    const hidden = componentDatumsOf([occurrence({})], parts, { ...options, hidden: new Set(["csys", "datumAxis"]) });
    expect([...hidden.table.values()].map((each) => each.label)).toEqual(["Datum Plane (4) of pin"]);
  });
  it("draws the absolute system of the work part where its component is, whatever its display set, and none of its features", () => {
    const parts = new Map([[9, { wire, csys: {} }]]);
    const { objects, systems, table } = componentDatumsOf([occurrence({ referenceSet: "model", features: [] })], parts, { ...options, work: [2] });
    expect(objects).toHaveLength(0);
    expect(systems.map((system) => system.origin)).toEqual([[100, 0, 0]]);
    expect([...table.values()].every((each) => each.own === true)).toBe(true);
    const narrowed = componentDatumsOf([occurrence({})], parts, { ...options, work: [2], workHidden: new Set(["XZ"]) });
    expect(narrowed.systems[0]!.shownPlanes).toEqual([true, false, true]);
    expect(componentDatumsOf([occurrence({})], parts, { ...options, work: [2], workHidden: new Set(["csys"]) }).systems).toHaveLength(0);
    const axes = componentDatumsOf([occurrence({})], parts, { ...options, work: [2], workHidden: new Set(["axis:Y"]) });
    expect(axes.systems[0]!.shownAxes).toEqual([true, false, true]);
    expect(axes.systems[0]!.shownPlanes).toEqual([true, true, true]);
    // Without Display As Entire Part the work part follows its reference set.
    expect(componentDatumsOf([occurrence({ referenceSet: "model", features: [] })], parts, { ...options, work: [2], entirePart: false }).systems).toHaveLength(0);
    expect(componentDatumsOf([occurrence({ referenceSet: "entire" })], parts, { ...options, work: [2], entirePart: false }).systems).toHaveLength(1);
    // What is hidden of the work part's system does not reach another component's.
    expect(componentDatumsOf([occurrence({})], parts, { ...options, work: [7], workHidden: new Set(["csys"]) }).systems).toHaveLength(1);
  });
  it("finds the objects of a stored constraint in the graphics window", () => {
    const occurrences = [occurrence({}), occurrence({ path: [1], doc: 8, faceBase: 0, edgeBase: 0 })];
    const { table } = componentDatumsOf(occurrences, new Map([[9, { wire, csys: {} }]]), options);
    const plane = [...table].find(([, datum]) => datum.label === "Datum Plane (4) of pin")![0];
    const found = constraintObjectPicks({ a: { occurrence: [2], ref: { id: 4, type: "feature" } }, b: { occurrence: [1], ref: { type: "face", name: "F2" } } }, occurrences, () => ({ faces: ["F1", "F2"], edges: [], vertices: [] }), table);
    expect(found).toEqual({ picks: [{ kind: "datum", id: plane }, { kind: "face", id: 2 }], components: [] });
    expect(constraintObjectPicks({ a: { occurrence: [1] } }, occurrences, () => undefined, table)).toEqual({ picks: [], components: [1] });
  });
});

describe("work part", () => {
  const leaf = (id: number, path: number[], children: AssemblyComponent[] = []) => ({ id, path, name: `c${id}`, children }) as unknown as AssemblyComponent;
  it("is a component only when its path is not empty", () => {
    expect(activeWorkPart(null)).toBeNull();
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 80, 0, 0, 1];
    expect(activeWorkPart({ workPart: { occurrence: [], doc: 1, matrix } })).toBeNull();
    expect(activeWorkPart({ workPart: { occurrence: [2], doc: 5, matrix } })).toEqual({ occurrence: [2], doc: 5, matrix });
  });
  it("moves a preview of the work part where the work part is, its normals turned and not moved", () => {
    const turned = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 80, 0, 0, 1];
    const mesh = { faceRanges: new Uint32Array(), edgeRanges: new Uint32Array(), indices: new Uint32Array(), bodyRanges: new Uint32Array(), positions: new Float32Array([1, 2, 3]), normals: new Float32Array([1, 0, 0]), edgePositions: new Float32Array([0, 0, 0]) };
    const placed = placedMesh(mesh, turned);
    expect([...placed.positions]).toEqual([78, 1, 3]);
    expect([...placed.normals]).toEqual([0, 1, 0]);
    expect([...placed.edgePositions]).toEqual([80, 0, 0]);
  });
  it("holds the occurrences below it, and the assembly holds everything", () => {
    expect(insideWorkPart([2], [2])).toBe(true);
    expect(insideWorkPart([2, 1], [2])).toBe(true);
    expect(insideWorkPart([1], [2])).toBe(false);
    expect(insideWorkPart([2], [2, 1])).toBe(false);
    expect(insideWorkPart([1], null)).toBe(true);
  });
  it("finds a component at any depth, and titles the window", () => {
    const tree = [leaf(1, [1]), leaf(2, [2], [leaf(3, [2, 3])])];
    expect(componentAt(tree, [2, 3])?.id).toBe(3);
    expect(componentAt(tree, [3])).toBeUndefined();
    expect(workPartTitle("assembly1", "plate")).toBe("plate in assembly1");
    expect(workPartTitle("assembly1", null)).toBe("assembly1");
  });
});

describe("modelling in context", () => {
  const shifted = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 80, 0, 0, 1];
  const turned = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 80, 0, 0, 1];
  const occurrence = (path: number[], doc: number, faceBase: number, faceCount: number) => ({ path, doc, matrix: shifted, faceBase, faceCount, edgeBase: faceBase * 2, edgeCount: faceCount * 2, vertexBase: 0, vertexCount: 0 }) as unknown as AssemblyOccurrence;
  it("finds the occurrence of a face picked in the assembly and its id inside the part", () => {
    const occurrences = [occurrence([], 1, 0, 0), occurrence([1], 2, 0, 6), occurrence([2], 3, 6, 6)];
    expect(locateEntity(occurrences, "face", 7)).toEqual({ path: [2], doc: 3, local: 1, matrix: shifted });
    expect(locateEntity(occurrences, "face", 6)?.path).toEqual([1]);
    expect(locateEntity(occurrences, "edge", 13)).toMatchObject({ path: [2], local: 1 });
    expect(locateEntity(occurrences, "face", 13)).toBeNull();
  });
  it("gives the occurrences of a part rolled back for an edit its counts, the ranges after them shifted", () => {
    const occurrences = [occurrence([], 1, 0, 0), occurrence([1], 2, 0, 6), occurrence([2], 3, 6, 6), occurrence([3], 2, 12, 6)];
    const rolled = withPartCounts(occurrences, 2, { faces: 4, edges: 9, vertices: 0 });
    expect(rolled.map((each) => [each.faceBase, each.faceCount])).toEqual([[0, 0], [0, 4], [4, 6], [10, 4]]);
    expect(rolled.map((each) => [each.edgeBase, each.edgeCount])).toEqual([[0, 0], [0, 9], [9, 12], [21, 9]]);
    expect(locateEntity(rolled, "face", 5)?.path).toEqual([2]);
    const narrowed = withPartCounts([{ ...occurrences[1]!, bodies: [0] }, occurrences[2]!], 2, { faces: 4, edges: 9, vertices: 0 });
    expect(narrowed.map((each) => each.faceBase)).toEqual([0, 6]);
  });
  it("leaves out of the drawing the copy a link of the pin made of a face of the plate, which would take the plate's picks", () => {
    // The pin (doc 3) after an extrusion until a face of the plate: its block, then the plate's face linked as a sheet.
    const plate = { ...occurrence([1], 2, 0, 6), part: "plate", visible: true };
    const pin = { ...occurrence([2], 3, 6, 9), part: "pin", visible: true };
    const root = { ...occurrence([], 1, 0, 0), part: "asm", visible: true };
    const link = (to: number[], from: number[], extra: object = {}) => ({ id: 4, type: "waveLink", suppressed: false, params: { kind: "face", ...extra }, info: { link: { state: "upToDate", source: { assembly: "asm", from, to } } } });
    const bodies = [{ feature: 1 }, { feature: 4 }];
    const occurrences = [root, plate, pin];
    expect(linkCopies(pin, occurrences, [link([2], [1])], bodies)).toEqual([1]);
    expect(withoutBodies(pin, 2, [1]).bodies).toEqual([0]);
    expect(withoutBodies({ ...pin, bodies: [0, 1] }, 2, [1]).bodies).toEqual([0]);
    expect(withoutBodies(pin, 2, [])).toBe(pin);
    // The copy stays where it does not lie on what it copies, or where that is not shown.
    expect(linkCopies(pin, occurrences, [link([2], [1], { positionIndependent: true })], bodies)).toEqual([]);
    expect(linkCopies(pin, occurrences, [link([3], [1])], bodies)).toEqual([]);
    expect(linkCopies(pin, [root, { ...plate, visible: false }, pin], [link([2], [1])], bodies)).toEqual([]);
    expect(linkCopies(pin, [{ ...root, part: "other" }, plate, pin], [link([2], [1])], bodies)).toEqual([]);
    expect(linkCopies(pin, occurrences, [{ ...link([2], [1]), info: { link: { state: "broken", source: { assembly: "asm", from: [1], to: [2] } } } }], bodies)).toEqual([]);
  });
  it("places a frame of the work part in the assembly, and takes a point of the assembly back into the part", () => {
    const frame = { origin: [1, 2, 3] as Vec3, x: [1, 0, 0] as Vec3, y: [0, 1, 0] as Vec3, normal: [0, 0, 1] as Vec3 };
    expect(placedFrame(frame, turned)).toEqual({ origin: [78, 1, 3], x: [0, 1, 0], y: [-1, 0, 0], normal: [0, 0, 1] });
    expect(unplacedPoint([78, 1, 3], turned)).toEqual([1, 2, 3]);
  });
  it("places the points, curves and datums of the work part, and the frames its features report", () => {
    const wire = { points: [{ feature: 1, at: [0, 0, 0], ref: { type: "feature", id: 1 } }], curves: [], planes: [], axes: [{ feature: 2, point: [0, 0, 0], direction: [1, 0, 0], extent: [0, 1], ref: { type: "feature", id: 2 } }], systems: [], wcs: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] }, firstEdge: 0, firstVertex: 0, positions: new Float32Array([1, 0, 0]) } as unknown as Wireframe & { positions: Float32Array };
    const placed = placedWireframe(wire, turned);
    expect(placed.points[0]!.at).toEqual([80, 0, 0]);
    expect(placed.axes[0]!.direction).toEqual([0, 1, 0]);
    expect([...placed.positions]).toEqual([80, 1, 0]);
    const features = placedFeatures([{ info: { frame: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] } } }, { info: {} }], shifted);
    expect((features[0]!.info as unknown as { frame: { origin: Vec3 } }).frame.origin).toEqual([80, 0, 0]);
    expect(features[1]!.info).toEqual({});
  });
  it("undoes and redoes in the order the steps were made, whichever document took them", () => {
    const trail = new UndoTrail();
    trail.record(5);
    trail.record(1);
    trail.record(5);
    expect(trail.undo()).toBe(5);
    expect(trail.undo()).toBe(1);
    expect(trail.redo()).toBe(1);
    trail.record(1);
    expect(trail.redo()).toBeNull();
    expect([trail.undo(), trail.undo(), trail.undo(), trail.undo()]).toEqual([1, 1, 5, null]);
  });
  it("undoes a change of placement asked before it ended: Undo waits for the step it records", async () => {
    const trail = new UndoTrail();
    trail.record(2);
    trail.begin();
    expect(trail.pending).toBe(true);
    // Undo asked once the components are drawn moved, before the placement recorded its step in the assembly.
    const undone = trail.settled().then(() => trail.undo());
    await Promise.resolve();
    trail.record(3);
    trail.end();
    expect(await undone).toBe(3);
    expect(trail.pending).toBe(false);
    expect(trail.undo()).toBe(2);
  });
  it("waits for every step in flight, and for none when there is none", async () => {
    const trail = new UndoTrail();
    let done = false;
    await trail.settled();
    trail.begin();
    trail.begin();
    const waited = trail.settled().then(() => void (done = true));
    trail.end();
    await Promise.resolve();
    expect(done).toBe(false);
    trail.clear();
    trail.end();
    await waited;
    expect(done).toBe(true);
  });
});

describe("multiple Add Component", () => {
  const box = (lo: Vec3, hi: Vec3) => ({ lo, hi });

  it("places the first part at the location and each next one beyond the box of the one before", () => {
    // A casing 120 long from its origin, a bolt 10 long centred on its origin, the casing again.
    const casing = box([0, 0, 0], [120, 80, 40]);
    const bolt = box([-5, -5, 0], [5, 5, 50]);
    const extents = [casing, bolt, casing];
    const origins = scatteredOrigins(extents, [7, 2, 3]);
    expect(origins[0]).toEqual([7, 2, 3]);
    // The casing ends at 127; a quarter of the longer (120) further, the box of the bolt starts at 157.
    expect(origins[1]).toEqual([162, 2, 3]);
    // The bolt ends at 167; the casing after it starts 30 further.
    expect(origins[2]).toEqual([197, 2, 3]);
    const spans = origins.map((at, k) => [at[0] + extents[k]!.lo[0], at[0] + extents[k]!.hi[0]]);
    for (let k = 1; k < spans.length; k++) expect(spans[k]![0]!).toBeGreaterThan(spans[k - 1]![1]!);
  });

  it("leaves a fixed gap between empty parts and keeps a single part where it is told", () => {
    expect(scatteredOrigins([null, null], [0, 0, 0])).toEqual([
      [0, 0, 0],
      [EMPTY_PART_GAP, 0, 0],
    ]);
    expect(scatteredOrigins([box([1, 1, 1], [2, 2, 2])], [5, 6, 7])).toEqual([[5, 6, 7]]);
  });

  it("reads the extent of a mesh", () => {
    expect(meshExtent({ positions: new Float32Array([1, 2, 3, -4, 5, 0]) })).toEqual({ lo: [-4, 2, 0], hi: [1, 5, 3] });
    expect(meshExtent(null)).toBeNull();
  });

  it("repeats each part Count times and checks the count", () => {
    expect(placedChoices(["a", "b"], 2)).toEqual(["a", "a", "b", "b"]);
    expect(addCount("3")).toBe(3);
    expect(typeof addCount("0")).toBe("string");
    expect(typeof addCount("1.5")).toBe("string");
  });

  it("selects rows as lists do with a click, Ctrl and Shift", () => {
    const order = [1, 2, 3, 4];
    expect(listSelection(order, [1, 2], 3, "replace", 1)).toEqual([3]);
    expect(listSelection(order, [1], 3, "toggle", 1)).toEqual([1, 3]);
    expect(listSelection(order, [1, 3], 3, "toggle", 1)).toEqual([1]);
    expect(listSelection(order, [4], 2, "range", 4)).toEqual([2, 3, 4]);
    expect(listSelection(order, [], 2, "range", null)).toEqual([2]);
  });
});

describe("backgroundAssemblyCommands", () => {
  const work = (occurrence: number[]) => ({ workPart: { occurrence, doc: 3, matrix: [] as number[] } });
  it("offers Work on Displayed Assembly only while a component is the work part", () => {
    expect(backgroundAssemblyCommands(work([2]))).toEqual(["workOnDisplayedAssembly"]);
    expect(backgroundAssemblyCommands(work([1, 4]))).toEqual(["workOnDisplayedAssembly"]);
    expect(backgroundAssemblyCommands(work([]))).toEqual([]);
    expect(backgroundAssemblyCommands({})).toEqual([]);
    expect(backgroundAssemblyCommands(null)).toEqual([]);
  });
});

describe("placedAxes", () => {
  const close = (a: readonly number[], b: readonly number[]) => a.forEach((value, k) => expect(value).toBeCloseTo(b[k]!, 9));
  it("keeps the part's axes off a face and lays Z along the normal of a face snapped to", () => {
    const flat = placedAxes(null, NO_TURN, null);
    close(flat.x, [1, 0, 0]);
    close(flat.z, [0, 0, 1]);
    const side = placedAxes([0, -1, 0], NO_TURN, null);
    close(side.z, [0, -1, 0]);
    close(side.x, [1, 0, 0]);
    close(side.y, [0, 0, 1]);
    // Along X, the absolute Y gives the X of the anchor.
    close(placedAxes([1, 0, 0], NO_TURN, null).x, [0, 1, 0]);
  });

  it("reverses Z about X, turns X to Y by quarters, and takes the WCS axes", () => {
    const reversed = placedAxes(null, { ...NO_TURN, reverse: true }, null);
    close(reversed.x, [1, 0, 0]);
    close(reversed.y, [0, -1, 0]);
    close(reversed.z, [0, 0, -1]);
    const turned = placedAxes(null, { ...NO_TURN, quarters: 1 }, null);
    close(turned.x, [0, 1, 0]);
    close(turned.y, [-1, 0, 0]);
    close(placedAxes(null, { ...NO_TURN, quarters: 4 }, null).x, [1, 0, 0]);
    const wcs = placedAxes([0, 0, 1], { ...NO_TURN, wcs: true }, { origin: [5, 0, 0], x: [0, 1, 0], y: [-1, 0, 0], normal: [0, 0, 1] });
    close(wcs.x, [0, 1, 0]);
    close(wcs.y, [-1, 0, 0]);
  });

  it("expresses a placement of the displayed assembly in the frame of a moved and turned work part", () => {
    // Work part at x 100, turned a quarter about Z: its X is the assembly's Y.
    const work = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1];
    const local = inWorkFrame([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 20, 5, 1], work);
    close(local.slice(12, 15), [20, 0, 5]);
    close(local.slice(0, 3), [0, -1, 0]);
    close(local.slice(4, 7), [1, 0, 0]);
  });

  it("places the origin at the anchor plus an offset in the anchor's axes", () => {
    const m = placedMatrix([10, 0, 0], placedAxes(null, { ...NO_TURN, quarters: 1 }, null), [5, 0, 0]);
    close(m.slice(12, 15), [10, 5, 0]);
    close(m.slice(0, 3), [0, 1, 0]);
  });
});

describe("Replace Component", () => {
  const components = [
    { id: 1, part: "plate" },
    { id: 2, part: "pin" },
    { id: 3, part: "pin" },
    { id: 4, part: "pin" },
    { id: 5, part: "washer" },
  ];
  it("counts the components chosen, every one of their part with Replace All, and the instances of a seed chosen", () => {
    expect(replacedComponents(components, [], [3], false)).toEqual([3]);
    expect(replacedComponents(components, [], [3], true)).toEqual([2, 3, 4]);
    expect(replacedComponents(components, [], [5, 1], true)).toEqual([1, 5]);
    expect(replacedComponents(components, [{ seed: 5, instances: [{ component: 4 }] }], [5], false)).toEqual([4, 5]);
    // A seed given as a path belongs to a subassembly, not to the components listed.
    expect(replacedComponents(components, [{ seed: [5], instances: [{ component: 4 }] }], [5], false)).toEqual([5]);
    expect(replacedComponents(components, [], [], true)).toEqual([]);
  });

  const replace = (patch: Partial<ReplaceComponentDialog>): ReplaceComponentDialog => ({ kind: "replaceComponent", components: [], part: null, step: "components", maintainRelationships: true, all: false, nameRule: "maintain", name: "", referenceSet: "maintain", error: "", ...patch });
  it("takes or gives back a component designated while its step is active, and empties the step on a click in the background", () => {
    const label = (id: number) => `c${id}`;
    const one = withComponent(replace({}), 2, label) as ReplaceComponentDialog;
    expect(one.components).toEqual([2]);
    expect((withComponent(one, 3, label) as ReplaceComponentDialog).components).toEqual([2, 3]);
    expect((withComponent(one, 2, label) as ReplaceComponentDialog).components).toEqual([]);
    expect(withComponent(replace({ step: "part" }), 2, label)).toBeNull();
    expect((withoutActive(one) as ReplaceComponentDialog).components).toEqual([]);
    expect(withoutActive(replace({}))).toBeNull();
  });
});

describe("Make Unique", () => {
  const components = [
    { id: 1, part: "p-brick", partName: "brick" },
    { id: 2, part: "p-brick", partName: "brick" },
    { id: 3, part: "p-cube", partName: "cube" },
    { id: 4, part: "p-cube", partName: "cube" },
  ];
  const unique = (patch: Partial<MakeUniqueDialog>): MakeUniqueDialog => ({ kind: "makeUnique", components: [], edited: {}, taken: ["brick", "cube"], error: "", ...patch });

  it("proposes one copy per part shown, named from the part with the first free number", () => {
    const rows = uniqueRows(components, [], unique({ components: [1, 2, 3] }));
    expect(rows).toEqual([
      { part: "p-brick", from: "brick", name: "brick 2", components: [1, 2] },
      { part: "p-cube", from: "cube", name: "cube 2", components: [3] },
    ]);
    expect(uniqueRows(components, [], unique({ components: [1], taken: ["brick", "brick 2", "brick 3"] }))[0]!.name).toBe("brick 4");
    expect(uniqueRows(components, [], unique({ components: [] }))).toEqual([]);
  });

  it("keeps a name typed, and never proposes one a typed name takes", () => {
    const rows = uniqueRows(components, [], unique({ components: [1, 3], edited: { "p-cube": "brick 2" } }));
    expect(rows.map((row) => row.name)).toEqual(["brick 3", "brick 2"]);
  });

  it("follows the instances of a pattern with their seed", () => {
    const rows = uniqueRows(components, [{ seed: 3, instances: [{ component: 4 }] }], unique({ components: [3] }));
    expect(rows[0]!.components).toEqual([3, 4]);
  });

  it("refuses an empty name, a name of an open part and a name given twice", () => {
    const row = (name: string, part = "p-brick") => ({ part, from: "brick", name, components: [1] });
    expect(uniqueNameProblem([row("long brick")], ["brick"])).toBeNull();
    expect(uniqueNameProblem([row("  ")], [])).toMatch(/Name the copy/);
    expect(uniqueNameProblem([row("brick")], ["brick"])).toMatch(/open already/);
    expect(uniqueNameProblem([row("same"), row("same", "p-cube")], [])).toMatch(/open already/);
  });

  it("takes or gives back a component designated, and empties the selection on a click in the background", () => {
    const label = (id: number) => `c${id}`;
    const one = withComponent(unique({}), 2, label) as MakeUniqueDialog;
    expect(one.components).toEqual([2]);
    expect((withComponent(one, 3, label) as MakeUniqueDialog).components).toEqual([2, 3]);
    expect((withComponent(one, 2, label) as MakeUniqueDialog).components).toEqual([]);
    expect((withoutActive(one) as MakeUniqueDialog).components).toEqual([]);
    expect(withoutActive(unique({}))).toBeNull();
  });
});

describe("Mirror Assembly", () => {
  const mirror = (patch: Partial<MirrorAssemblyDialog>): MirrorAssemblyDialog => ({ kind: "mirrorAssembly", components: [1, 2, 3], step: "plane", plane: { kind: "face", id: 9, label: "Face" }, types: {}, setup: {}, prefix: "mirror_", taken: [], error: "", ...patch });
  const partName = (id: number) => (id === 1 ? "brick" : "bracket");
  const partOf = (id: number) => (id === 1 ? "p-brick" : "p-bracket");
  const setup = {
    1: { component: 1, symmetric: true, type: "reuse" as const },
    2: { component: 2, symmetric: false, type: "associative" as const },
    3: { component: 3, symmetric: false, type: "associative" as const },
  };

  it("proposes the engine's default and names one new part for each part and type", () => {
    const rows = mirrorRows(mirror({ setup }), partName);
    expect(rows.map((row) => [row.type, row.newPart])).toEqual([["reuse", null], ["associative", "mirror_bracket"], ["associative", "mirror_bracket"]]);
    expect(mirrorProblem(mirror({ setup }), rows, partOf)).toBeNull();
  });

  it("waits for the setup, and refuses what cannot be mirrored or named", () => {
    expect(mirrorProblem(mirror({}), mirrorRows(mirror({}), partName), partOf)).toMatch(/Looking/);
    expect(mirrorProblem(mirror({ setup, plane: null }), [], partOf)).toMatch(/mirror plane/);
    const split = mirror({ setup, types: { 3: "nonAssociative" } });
    expect(mirrorProblem(split, mirrorRows(split, partName), partOf)).toMatch(/Two new parts would be named mirror_bracket/);
    const taken = mirror({ setup, taken: ["mirror_bracket"] });
    expect(mirrorProblem(taken, mirrorRows(taken, partName), partOf)).toMatch(/open already/);
    const none = mirror({ setup, types: { 1: "exclude", 2: "exclude", 3: "exclude" } });
    expect(mirrorProblem(none, mirrorRows(none, partName), partOf)).toMatch(/excluded/);
    const refused = mirror({ setup: { ...setup, 2: { component: 2, refused: "a subassembly" } } });
    expect(mirrorRows(refused, partName)[1]?.type).toBe("exclude");
    const forced = mirror({ ...refused, types: { 2: "associative" } });
    expect(mirrorProblem(forced, mirrorRows(forced, partName), partOf)).toBe("a subassembly");
  });

  it("names new parts after the part as the engine knows it, and waits for the names of open parts", () => {
    const renamed = mirror({ setup: { ...setup, 2: { ...setup[2], partName: "arm" } }, types: { 3: "exclude" } });
    expect(mirrorRows(renamed, partName)[1]?.newPart).toBe("mirror_arm");
    expect(mirrorProblem({ ...renamed, taken: null }, mirrorRows(renamed, partName), partOf)).toMatch(/names of the open parts/);
  });

  it("lets a type be chosen when the engine could not answer, and warns of a reuse not confirmed", () => {
    const failed = mirror({ setup: { ...setup, 2: { component: 2, error: "timed out" } }, types: { 3: "exclude" } });
    const rows = mirrorRows(failed, partName);
    expect(rows[1]).toMatchObject({ type: "associative", error: "timed out", unconfirmed: false });
    expect(mirrorProblem(failed, rows, partOf)).toBeNull();
    const forced = mirror({ setup, types: { 2: "reuse" } });
    expect(mirrorRows(forced, partName).map((row) => row.unconfirmed)).toEqual([false, true, false]);
  });

  it("tells a planar face from a curved one by the normals of its mesh", () => {
    const mesh = { faceRanges: new Uint32Array([1, 0, 3, 2, 3, 3]), indices: new Uint32Array([0, 1, 2, 3, 4, 5]), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0.7071, 0.7071, 0]) };
    expect(planarFace(mesh, 1)).toBe(true);
    expect(planarFace(mesh, 2)).toBe(false);
    expect(planarFace(mesh, 3)).toBe(false);
  });

  it("takes components in its first step and lets a click in the background empty the active step", () => {
    const picking = mirror({ step: "components", components: [1] });
    expect((withComponent(picking, 2, String) as MirrorAssemblyDialog).components).toEqual([1, 2]);
    expect((withComponent(picking, 1, String) as MirrorAssemblyDialog).components).toEqual([]);
    expect(withComponent(mirror({}), 2, String)).toBeNull();
    expect((withoutActive(mirror({})) as MirrorAssemblyDialog).plane).toBeNull();
    expect(withoutActive(mirror({ plane: null }))).toBeNull();
  });
});

describe("opening an assembly part by part", () => {
  it("meshes the first part alone, then full batches", () => {
    expect(openingBatches(0, 1, 16)).toEqual([]);
    expect(openingBatches(3, 1, 16)).toEqual([1, 2]);
    expect(openingBatches(40, 1, 16)).toEqual([1, 16, 16, 7]);
  });

  it("tells an opening from an edit by the parts never meshed", () => {
    const held = new Map<number, unknown>([[1, null], [2, null]]);
    expect(isOpening([{ doc: 1 }], new Map())).toBe(false);
    expect(isOpening([{ doc: 3 }, { doc: 4 }, { doc: 1 }], held)).toBe(true);
    expect(isOpening([{ doc: 1 }, { doc: 2 }, { doc: 3 }], held)).toBe(false);
  });
});

describe("Move Component motions, Copy and Collision Detection", () => {
  const move = (patch: Partial<MoveComponentDialog>): MoveComponentDialog => ({ kind: "moveComponent", components: [1], motion: "delta", vector: "+Z", distance: "", angle: "", axisPoint: null, vectorRef: null, from: null, to: null, step: "components", dragged: null, error: "", ...patch });
  const point = (at: Vec3): AssemblyPickRef => ({ kind: "location", id: 0, label: "Point", at });
  it("reads Delta XYZ, an empty box being 0, along the reference chosen", () => {
    expect(motionOf(move({ delta: ["5", "", "-2.5"], deltaReference: "wcs" }), [0, 0, 0])).toEqual({ type: "delta", delta: [5, 0, -2.5], relativeTo: "wcs" });
    expect(motionOf(move({ delta: ["x", "0", "0"] }), [0, 0, 0])).toBe("Type a number in XC, YC and ZC");
  });
  it("asks Rotate by Three Points for its pivot, start and end, in that order", () => {
    expect(motionOf(move({ motion: "threePoints" }), [0, 0, 0])).toBe("Specify the Pivot Point");
    const full = move({ motion: "threePoints", axisPoint: point([0, 0, 0]), from: point([1, 0, 0]), to: point([0, 1, 0]) });
    expect(motionOf(full, [0, 0, 0])).toEqual({ type: "threePoints", vector: [0, 0, 1], pivot: [0, 0, 0], start: [1, 0, 0], end: [0, 1, 0] });
    expect(nextMoveStep({ ...full, step: "vector" })).toBe("axisPoint");
    expect(nextMoveStep({ ...full, step: "axisPoint" })).toBe("from");
    expect(nextMoveStep({ ...full, step: "from" })).toBe("to");
  });
  it("turns Align Axis to Vector about the component origin unless a pivot is given", () => {
    expect(motionOf(move({ motion: "alignAxis", vector: "+X", toVector: "+Y" }), [3, 4, 5])).toEqual({ type: "alignAxis", from: [1, 0, 0], to: [0, 1, 0], pivot: [3, 4, 5] });
    expect(nextMoveStep(move({ motion: "alignAxis", step: "axisPoint" }))).toBe("toVector");
  });
  it("goes CSYS to CSYS from the first component's own system unless another is chosen", () => {
    expect(motionOf(move({ motion: "csysToCsys" }), [0, 0, 0])).toBe("Specify the To CSYS");
    const to = { label: "DCS (1) of plate", ref: { occurrence: [2], ref: { type: "feature" as const, id: 1 } } };
    expect(motionOf(move({ motion: "csysToCsys", toCsys: to }), [0, 0, 0])).toEqual({ type: "csysToCsys", from: { occurrence: [1] }, to: to.ref });
  });
  it("gives the number of copies, or the collision action when nothing is copied", () => {
    expect(moveOptionsOf(move({ copyMode: "copy", copies: "3", collision: "stop" }))).toEqual({ copies: 3 });
    expect(moveOptionsOf(move({ copyMode: "copy", copies: "2.5" }))).toBe("Number of Copies is a whole number from 1 to 1000");
    expect(moveOptionsOf(move({ collision: "highlight" }))).toEqual({ collision: "highlight" });
    expect(moveOptionsOf(move({}))).toEqual({});
  });
});

describe("Center, Orient Angle and Bond of several", () => {
  it("takes the objects of each Center subtype in order", () => {
    expect(constraintSteps({ type: "center", subtype: "1to2" })).toEqual(["first", "second", "second2"]);
    expect(constraintSteps({ type: "center", subtype: "2to1" })).toEqual(["first", "first2", "second"]);
    let dialog = constraints({ type: "center", subtype: "2to2" });
    for (const id of [1, 2, 3]) dialog = withObject(dialog, face(id));
    expect(dialog.step).toBe("second2");
    expect(constraintInputOf(dialog)).toBe("Select Second Object");
    dialog = withObject(dialog, face(4));
    expect(constraintInputOf(dialog)).toEqual({ type: "center", subtype: "2to2", a: face(1).ref, a2: face(2).ref, b: face(3).ref, b2: face(4).ref });
  });
  it("takes the axis of an Orient Angle first, its value signed", () => {
    let dialog = constraints({ type: "angle", angleType: "orient", step: "axis", value: "-30" });
    expect(constraintInputOf(dialog)).toBe("Select Orient Axis");
    for (const id of [7, 1, 2]) dialog = withObject(dialog, face(id));
    expect(constraintInputOf(dialog)).toEqual({ type: "angle", subtype: "orient", axis: face(7).ref, a: face(1).ref, b: face(2).ref, value: -30 });
  });
  it("bonds every further component to the first, each once", () => {
    const part = (id: number) => ({ ref: { occurrence: [id] }, label: `Component ${id}` });
    let dialog = constraints({ type: "bond" });
    for (const id of [1, 2, 3, 4, 3]) dialog = withObject(dialog, part(id));
    expect(dialog.error).toBe("This component is in the Bond already");
    expect(furtherBonds(dialog)).toEqual([{ type: "bond", a: { occurrence: [1] }, b: { occurrence: [3] } }, { type: "bond", a: { occurrence: [1] }, b: { occurrence: [4] } }]);
  });
});

describe("clearance exceptions", () => {
  it("are found either way round and replaced rather than doubled", () => {
    const one = withException([], [1], [2], "ignore");
    expect(exceptionOf(one, [2], [1])).toEqual({ a: [1], b: [2], allow: "ignore" });
    const replaced = withException(one, [2], [1], "touching");
    expect(replaced).toEqual([{ a: [2], b: [1], allow: "touching" }]);
    expect(withException(replaced, [1], [2], null)).toEqual([]);
    expect(exceptionOf(replaced, [1], [3])).toBeNull();
  });
});

describe("Show and Hide Constraints", () => {
  const held = (id: number, a: number[], b?: number[]): AssemblyConstraint => ({ id, type: "touchAlign", a: { occurrence: a }, ...(b ? { b: { occurrence: b } } : {}), suppressed: false, status: "solved", message: "" });
  // 1 holds plate to pin, 2 pin to bracket, 3 fixes the plate, 4 holds a part inside a subassembly to the pin.
  const all = [held(1, [1], [2]), held(2, [2], [3]), held(3, [1]), held(4, [5, 7], [2])];

  it("shows the constraints connected to the components chosen, or only those between them", () => {
    expect(constraintsToShow(all, [1], [], "connected")).toEqual([1, 3]);
    expect(constraintsToShow(all, [1, 2], [], "between")).toEqual([1, 3]);
    expect(constraintsToShow(all, [2], [], "connected")).toEqual([1, 2, 4]);
    expect(constraintsToShow(all, [5, 2], [], "between")).toEqual([4]);
    expect(constraintsToShow(all, [], [2], "between")).toEqual([2]);
  });

  it("names the top components the constraints shown hold", () => {
    expect(componentsHeld(all, [1, 4]).sort()).toEqual([1, 2, 5]);
  });
});

describe("brokenFormula", () => {
  it("writes the value last read where the formula read another part", () => {
    expect(brokenFormula('"plate"::len * 2 + "plate"::len', '"plate"::len', 12.5)).toBe("12.5 * 2 + 12.5");
    expect(brokenFormula('("plate"::len + 1)[in]', '"plate"::len', 25, 1)).toBe("((25)[mm] + 1)[in]");
    expect(brokenFormula('"plate"::area / 2', '"plate"::area', 600, 2)).toBe("(600 * (1)[mm]^2) / 2");
    expect(brokenFormula('"plate"::len + "plate"::length', '"plate"::len', 4, 1)).toBe('(4)[mm] + "plate"::length');
    expect(LINK_STATES.notLoaded).toBe("Source not loaded");
    expect(CLEARANCE_KINDS.soft).toBe("Clearance Below");
  });
});

describe("Move Component handles", () => {
  const dialog = (patch: Partial<MoveComponentDialog>): MoveComponentDialog => ({ kind: "moveComponent", components: [1], motion: "distance", vector: "+Z", vectorRef: null, distance: "", angle: "", axisPoint: null, from: null, to: null, step: "components", dragged: null, error: "", ...patch }) as MoveComponentDialog;

  it("stands the distance arrow on the origin of the component, along the vector, turned round for a negative distance", () => {
    const [arrow] = motionHandles(dialog({ distance: "25" }), [1, 2, 3], 10);
    expect(arrow).toMatchObject({ id: MOVE_DISTANCE_HANDLE, origin: [1, 2, 3], direction: [0, 0, 1], length: 25, occluded: true, label: "Distance 25", text: "25" });
    expect(motionHandles(dialog({ distance: "-4", vector: "+X" }), [0, 0, 0], 10)[0]).toMatchObject({ direction: [-1, 0, 0], length: 4 });
  });

  it("puts the angle sphere on an arc about the axis, through a location picked or the origin", () => {
    const [ball] = motionHandles(dialog({ motion: "angle", angle: "30", vector: "+Z" }), [5, 0, 0], 10);
    expect(ball).toMatchObject({ id: MOVE_ANGLE_HANDLE, origin: [5, 0, 0], direction: [0, 0, 1], length: 30, radial: [10, 0, 0] });
    const at = motionHandles(dialog({ motion: "angle", angle: "0", axisPoint: { kind: "location", at: [1, 1, 1] } as MoveComponentDialog["axisPoint"] }), [5, 0, 0], 10);
    expect(at[0]!.origin).toEqual([1, 1, 1]);
  });

  it("has no handle for a vector the engine infers, nor for other motions", () => {
    expect(motionHandles(dialog({ distance: "5", vectorRef: { kind: "face", id: 3 } as MoveComponentDialog["vectorRef"] }), [0, 0, 0], 10)).toEqual([]);
    expect(motionHandles(dialog({ motion: "pointToPoint" }), [0, 0, 0], 10)).toEqual([]);
  });

  it("reverses an axis choice", () => {
    expect(reversedAxis("+Z")).toBe("-Z");
    expect(reversedAxis("-X")).toBe("+X");
  });
});

describe("locationFrame", () => {
  // A work part turned a quarter about Z and moved to (10, 20, 30).
  const work = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1];
  const wcs = { origin: [1, 2, 3] as Vec3, x: [0, 0, 1] as Vec3, y: [1, 0, 0] as Vec3, normal: [0, 1, 0] as Vec3 };

  it("puts the anchor at the origin of the work part, along its axes", () => {
    expect(locationFrame("workPart", work, wcs)).toEqual({ at: [10, 20, 30], axes: { x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] } });
  });

  it("puts the anchor at the WCS, along its axes", () => {
    expect(locationFrame("wcs", work, wcs)).toEqual({ at: [1, 2, 3], axes: { x: [0, 0, 1], y: [1, 0, 0], z: [0, 1, 0] } });
  });

  it("leaves Snap, the displayed part, and a missing frame to the other rules", () => {
    expect(locationFrame("snap", work, wcs)).toBeNull();
    expect(locationFrame("absolute", work, wcs)).toBeNull();
    expect(locationFrame("workPart", null, wcs)).toBeNull();
    expect(locationFrame("wcs", work, null)).toBeNull();
  });
});

describe("withoutSuppressed", () => {
  it("leaves out suppressed components at any depth, with what they hold", () => {
    const leaf = (id: number, suppressed = false) => ({ id, suppressed, children: [] }) as unknown as AssemblyComponent;
    const sub = { id: 1, suppressed: false, children: [leaf(2), leaf(3, true)] } as unknown as AssemblyComponent;
    const gone = { id: 4, suppressed: true, children: [leaf(5)] } as unknown as AssemblyComponent;
    expect(withoutSuppressed([sub, gone, leaf(6)]).map((each) => [each.id, each.children.map((child) => child.id)])).toEqual([[1, [2]], [6, []]]);
  });
});
