// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { AssemblyComponent, AssemblyConstraint } from "../engine/types";
import { branchKeys, constrainedPaths, constraintTree, sortConstraints, statusFolderOf, type ConstraintNode } from "./constraintNavigator";

const component = (id: number, position: AssemblyComponent["position"], children: AssemblyComponent[] = [], path: number[] = [id]): AssemblyComponent => ({ id, path, name: `c${id}`, children, position, suppressed: false }) as unknown as AssemblyComponent;
const constraint = (id: number, a: number[], b: number[] | null, status: AssemblyConstraint["status"] = "solved", suppressed = false, type: AssemblyConstraint["type"] = "touchAlign"): AssemblyConstraint => ({
  id,
  type,
  a: { occurrence: a },
  ...(b ? { b: { occurrence: b } } : {}),
  status,
  suppressed,
  message: "",
});

// c1 fixed, c2 fully constrained holding c21 partially constrained, c3 partially constrained.
const components = [component(1, "fixed"), component(2, "fullyConstrained", [component(21, "partiallyConstrained", [], [2, 21])]), component(3, "partiallyConstrained")];
const constraints = [constraint(4, [1], null, "solved", false, "fix"), constraint(5, [2], [1]), constraint(6, [3], [2], "conflicting"), constraint(7, [3], [1], "solved", true), constraint(8, [2, 21], [2], "redundant")];
const titles: Record<number, string> = { 4: "Fix (c1)", 5: "Touch (c2, c1)", 6: "Distance (c3, c2)", 7: "Align (c3, c1)", 8: "Touch (c21, c2)" };
const title = (each: AssemblyConstraint) => titles[each.id] ?? "";
const name = (path: readonly number[]) => (path.length === 0 ? "asm" : `c${path[path.length - 1]}`);
const tree = (grouping: Parameters<typeof constraintTree>[2], sort: Parameters<typeof constraintTree>[3] = "creation") => constraintTree(constraints, components, grouping, sort, title, name);
const shape = (nodes: readonly ConstraintNode[]): unknown[] => nodes.map((node) => (node.kind === "folder" ? { [node.label]: shape(node.children) } : node.kind === "constraint" ? (node.children.length > 0 ? { [node.id]: shape(node.children) } : node.id) : node.children.length > 0 ? { [node.path.join("/")]: shape(node.children) } : node.path.join("/")));

describe("statusFolderOf", () => {
  it("files solved under OK, conflicting, not converged and lost under Error, redundant under Warning", () => {
    expect(statusFolderOf({ status: "solved", suppressed: false })).toBe("OK");
    expect(["conflicting", "notConverged", "lost"].map((status) => statusFolderOf({ status: status as AssemblyConstraint["status"], suppressed: false }))).toEqual(["Error", "Error", "Error"]);
    expect(statusFolderOf({ status: "redundant", suppressed: false })).toBe("Warning");
  });
  it("files what is not solved, suppressed or inactive, under Info", () => {
    expect(statusFolderOf({ status: "solved", suppressed: true })).toBe("Info");
    expect(statusFolderOf({ status: "conflicting", suppressed: true })).toBe("Info");
    expect(statusFolderOf({ status: "inactive", suppressed: false })).toBe("Info");
  });
});

describe("constrainedPaths", () => {
  it("gives each component once, the assembly as an empty path", () => {
    expect(constrainedPaths(constraint(1, [2], [2]))).toEqual([[2]]);
    expect(constrainedPaths({ a: { occurrence: [3] }, b: { ref: { type: "datum", name: "XY" } } } as unknown as AssemblyConstraint)).toEqual([[3], []]);
  });
});

describe("constraintTree", () => {
  it("Group by Constraints: a flat list, each constraint over its components", () => {
    expect(shape(tree("constraints"))).toEqual([{ 4: ["1"] }, { 5: ["2", "1"] }, { 6: ["3", "2"] }, { 7: ["3", "1"] }, { 8: ["2/21", "2"] }]);
  });
  it("Group by Constraint Status: OK, Error, Warning, Info in that order, empty ones left out, counted", () => {
    expect(tree("constraintStatus").map((node) => (node.kind === "folder" ? node.label : ""))).toEqual(["Status=OK (2)", "Status=Error (1)", "Status=Warning (1)", "Status=Info (1)"]);
    const only = constraintTree(constraints.slice(0, 1), components, "constraintStatus", "creation", title, name);
    expect(shape(only)).toEqual([{ "Status=OK (1)": [{ 4: ["1"] }] }]);
  });
  it("Group by Components: each constrained component in navigator order, over its constraints", () => {
    expect(shape(tree("components"))).toEqual([{ "1": [4, 5, 7] }, { "2": [5, 6, 8] }, { "2/21": [8] }, { "3": [6, 7] }]);
  });
  it("Group by Component Status: folders by position, fixed first, then fully, partially and unconstrained", () => {
    expect(shape(tree("componentStatus"))).toEqual([
      { "Status=fixed (1)": [{ "1": [4, 5, 7] }] },
      { "Status=fully constrained (1)": [{ "2": [5, 6, 8] }] },
      { "Status=partially constrained (2)": [{ "2/21": [8] }, { "3": [6, 7] }] },
    ]);
  });
  it("never files the assembly itself, held by a constraint on its datums, in a status or level folder", () => {
    const onDatum = [...constraints, { ...constraint(9, [3], null), b: { ref: { type: "datum", name: "XY" } } } as unknown as AssemblyConstraint];
    const byStatus = shape(constraintTree(onDatum, components, "componentStatus", "creation", title, name));
    expect(byStatus[0]).toEqual({ "": [9] });
    expect(byStatus[1]).toEqual({ "Status=fixed (1)": [{ "1": [4, 5, 7] }] });
    expect(shape(constraintTree(onDatum, components, "componentLevel", "creation", title, name))[0]).toEqual({ "": [9] });
  });
  it("Group by Component Level: the children of the work part, then those of each subassembly", () => {
    expect(shape(tree("componentLevel"))).toEqual([{ "Child Components of asm (3)": [{ "1": [4, 5, 7] }, { "2": [5, 6, 8] }, { "3": [6, 7] }] }, { "Child Components of c2 (1)": [{ "2/21": [8] }] }]);
  });
  it("sorts by name or by status whatever the grouping, creation order breaking ties", () => {
    expect(sortConstraints(constraints, "name", title).map((each) => each.id)).toEqual([7, 6, 4, 5, 8]);
    expect(sortConstraints(constraints, "status", title).map((each) => each.id)).toEqual([4, 5, 6, 8, 7]);
    expect(shape(tree("components", "name"))[0]).toEqual({ "1": [7, 4, 5] });
  });
  it("gives every node a key of its own, a constraint shown under two components included", () => {
    for (const grouping of ["constraints", "constraintStatus", "components", "componentStatus", "componentLevel"] as const) {
      const keys: string[] = [];
      const walk = (nodes: readonly ConstraintNode[]) => nodes.forEach((node) => (keys.push(node.key), walk(node.children)));
      walk(tree(grouping));
      expect(new Set(keys).size).toBe(keys.length);
    }
    expect(branchKeys(tree("constraintStatus"))).toContain("sOK");
  });
});
