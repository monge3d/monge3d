// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { Draft, openSketch, type SketchData } from "./model";
import { constraintState, definitionStates, freedomOf, freedomText, relationsOf, type SolveState } from "./states";

function sketch(): SketchData {
  const data = openSketch(undefined);
  const base = data.nextId;
  data.entities.push(
    { id: base, type: "point", x: 0, y: 0 },
    { id: base + 1, type: "point", x: 10, y: 0 },
    { id: base + 2, type: "line", p1: base, p2: base + 1 },
    { id: base + 3, type: "point", x: 0, y: 20 },
    { id: base + 4, type: "point", x: 10, y: 20 },
    { id: base + 5, type: "line", p1: base + 3, p2: base + 4 },
    { id: base + 6, type: "point", x: 50, y: 50 },
    { id: base + 7, type: "circle", center: base + 6, radius: 5 },
  );
  data.constraints.push({ id: base + 8, type: "horizontal", refs: [base + 2] }, { id: base + 9, type: "fixed", refs: [base + 5] }, { id: base + 10, type: "distance", refs: [base, base + 1], value: 10 });
  data.nextId = base + 11;
  return data;
}

const solved = (data: SketchData, patch: Partial<SolveState> = {}): SolveState => {
  const base = data.nextId - 11;
  return {
    data,
    solved: true,
    dof: 5,
    failed: [],
    redundant: [],
    status: {
      points: [
        { id: base, dof: 1, state: "partially" },
        { id: base + 1, dof: 1, state: "partially" },
        { id: base + 3, dof: 0, state: "fully" },
        { id: base + 4, dof: 0, state: "fully" },
        { id: base + 6, dof: 2, state: "unconstrained" },
      ],
      curves: [
        { id: base + 2, constrained: false, dof: 2, state: "partially" },
        { id: base + 5, constrained: true, dof: 0, state: "fully" },
        { id: base + 7, constrained: false, dof: 3, state: "unconstrained" },
      ],
      constraints: [
        { id: base + 8, state: "ok" },
        { id: base + 9, state: "ok" },
        { id: base + 10, state: "ok" },
      ],
    },
    ...patch,
  };
};

describe("definition states", () => {
  it("tells free, partially and fully constrained objects apart", () => {
    const data = sketch();
    const base = data.nextId - 11;
    const states = definitionStates(solved(data));
    expect(states.get(base + 2)).toBe("partial");
    expect(states.get(base)).toBe("partial");
    expect(states.get(base + 5)).toBe("full");
    expect(states.get(base + 3)).toBe("full");
    expect(states.get(base + 7)).toBe("free");
    expect(states.get(base + 6)).toBe("free");
    expect(states.has(data.csys.origin)).toBe(false);
    expect(states.size).toBe(8);
  });

  it("lists the relations of a curve with those of its points", () => {
    const data = sketch();
    const base = data.nextId - 11;
    expect(relationsOf(data, base + 2).map((constraint) => constraint.id)).toEqual([base + 8, base + 10]);
    expect(relationsOf(data, base + 7)).toEqual([]);
  });

  it("flags what conflicting and redundant constraints name, and ignores the status of an unsolved sketch", () => {
    const data = sketch();
    const base = data.nextId - 11;
    const conflict = definitionStates(solved(data, { solved: false, failed: [base + 10] }));
    expect(conflict.get(base + 2)).toBe("conflicting");
    expect(conflict.get(base + 1)).toBe("conflicting");
    expect(conflict.get(base + 5)).toBe("partial");
    expect(definitionStates(solved(data, { redundant: [base + 8], status: null })).get(base + 2)).toBe("over");
    expect(constraintState({ failed: [base + 10], redundant: [base + 8] }, base + 10)).toBe("conflicting");
    expect(constraintState({ failed: [], redundant: [base + 8] }, base + 8)).toBe("over");
    expect(constraintState({ failed: [], redundant: [] }, base + 9)).toBeNull();
  });

  it("shows everything fully constrained when the sketch is", () => {
    const data = sketch();
    const base = data.nextId - 11;
    expect(definitionStates(solved(data, { dof: 0, status: null })).get(base + 7)).toBe("full");
  });

  it("takes the state the engine reports over the local deduction", () => {
    const data = sketch();
    const base = data.nextId - 11;
    const session = solved(data);
    session.status!.curves[2] = { id: base + 7, constrained: false, dof: 3, state: "overconstrained" };
    session.status!.points[4] = { id: base + 6, dof: 2, state: "conflicting" };
    const states = definitionStates(session);
    expect(states.get(base + 7)).toBe("over");
    expect(states.get(base + 6)).toBe("conflicting");
    expect(states.get(base + 2)).toBe("partial");
    expect(definitionStates({ ...session, solved: false }).get(base + 7)).toBe("free");
  });

  it("gives the degrees of freedom of a curve and the engine's verdict on a constraint", () => {
    const data = sketch();
    const base = data.nextId - 11;
    const session = solved(data);
    expect(freedomOf(session, base + 2)).toBe(2);
    expect(freedomOf(session, base + 6)).toBe(2);
    expect(freedomOf(session, 9999)).toBeNull();
    expect(freedomOf({ ...session, solved: false }, base + 2)).toBeNull();
    session.status!.constraints = [
      { id: base + 8, state: "redundant" },
      { id: base + 10, state: "conflicting" },
      { id: base + 9, state: "ok" },
    ];
    expect(constraintState(session, base + 8)).toBe("over");
    expect(constraintState(session, base + 10)).toBe("conflicting");
    expect(constraintState(session, base + 9)).toBeNull();
  });

  it("names the points of a curve that can still move, and which way", () => {
    const data = sketch();
    const base = data.nextId - 11;
    const session = solved(data);
    session.status!.points[0] = { id: base, dof: 0, state: "fully" };
    session.status!.points[1] = { id: base + 1, dof: 1, direction: [1, 0], state: "partially" };
    session.status!.curves[0] = { id: base + 2, constrained: false, dof: 1, state: "partially" };
    expect(freedomText(data, session, base + 2)).toBe("end point free along X (1 degree of freedom)");
    expect(freedomText(data, session, base + 1)).toBe("free along X");
    expect(freedomText(data, session, base)).toBe("held");
    expect(freedomText(data, session, base + 5)).toBe("fully constrained");
    expect(freedomText(data, session, base + 7)).toBe("center free in any direction, radius free (3 degrees of freedom)");
    session.status!.points[1] = { id: base + 1, dof: 1, direction: [0.5, Math.sqrt(3) / 2], state: "partially" };
    expect(freedomText(data, session, base + 1)).toBe("free along 60° from X");
    session.status!.points[1] = { id: base + 1, dof: 1, direction: [-0.5, -Math.sqrt(3) / 2], state: "partially" };
    expect(freedomText(data, session, base + 1)).toBe("free along 60° from X");
    session.status!.points[1] = { id: base + 1, dof: 1, direction: [-0.5, Math.sqrt(3) / 2], state: "partially" };
    expect(freedomText(data, session, base + 1)).toBe("free along -60° from X");
    expect(freedomText(data, { ...session, solved: false }, base + 2)).toBeNull();
    session.status!.curves[0] = { id: base + 2, constrained: true, dof: 0, state: "overconstrained" };
    expect(freedomText(data, session, base + 2)).toBe("over constrained");
    session.status!.curves[0] = { id: base + 2, constrained: true, dof: 0, state: "conflicting" };
    expect(freedomText(data, session, base + 2)).toBe("conflicting");
    session.status!.points[0] = { id: base, dof: 0, state: "overconstrained" };
    expect(freedomText(data, session, base)).toBe("over constrained");
  });
});

describe("a curve the engine finds free", () => {
  it("is partially constrained once a relation names it or one of its points", () => {
    const draft = new Draft(openSketch(undefined));
    const joined = draft.line([0, 10], [20, 10]);
    const next = draft.line([20, 10], [20, 30]);
    const alone = draft.line([50, 0], [60, 0]);
    draft.constrain("coincident", [joined.p2!, next.p1!]);
    const curves = [joined, next, alone].map((line) => ({ id: line.id, constrained: false, dof: 4, state: "unconstrained" as const }));
    const states = definitionStates({ data: draft.data, solved: true, dof: 10, failed: [], redundant: [], status: { points: [], curves, constraints: [] } });
    expect(states.get(joined.id)).toBe("partial");
    expect(states.get(next.id)).toBe("partial");
    expect(states.get(alone.id)).toBe("free");
  });
});
