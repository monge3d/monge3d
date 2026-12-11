// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { Draft, openSketch, storeSketch } from "./model";
import { ALL_FOUND, asConstraints, findRelations, FINDER_KINDS, FOUND_ID_BASE, ignoredKey, isFoundId, pertinentRelations, RELAXABLE, stillHolds } from "./relations";

const types = (found: { type: string; refs: number[] }[]) => found.map((relation) => `${relation.type}:${relation.refs.join(",")}`).sort();

describe("found relations", () => {
  it("finds lines on one infinite line collinear with the first, and lines that touch only along it", () => {
    const draft = new Draft(openSketch(undefined));
    const first = draft.line([0, 10], [20, 20]);
    const further = draft.line([40, 30], [60, 40]);
    const beside = draft.line([0, 30], [20, 40]);
    const flat = draft.line([10, 70], [20, 70]);
    const across = draft.line([30, 70], [50, 70]);
    const found = types(findRelations(draft.data));
    expect(found).toContain(`collinear:${first.id},${further.id}`);
    expect(found).toContain(`parallel:${Math.min(first.id, beside.id)},${Math.max(first.id, beside.id)}`);
    expect(found).not.toContain(`parallel:${first.id},${further.id}`);
    expect(found).toContain(`horizontal:${flat.id}`);
    expect(found).toContain(`collinear:${flat.id},${across.id}`);
    expect(found).not.toContain(`horizontal:${across.id}`);
  });

  it("finds a line continuing another from their common end parallel, not collinear, as the corner already holds it on that line", () => {
    const draft = new Draft(openSketch(undefined));
    const first = draft.line([5, 2], [15, 7]);
    const next = draft.line([15, 7], [35, 17]);
    draft.constrain("coincident", [first.p2!, next.p1!]);
    const found = types(findRelations(draft.data));
    expect(found).toEqual([`parallel:${first.id},${next.id}`]);
  });

  it("does not find a collinearity or an equal radius already stored", () => {
    const draft = new Draft(openSketch(undefined));
    const first = draft.line([2, 11], [22, 21]);
    const further = draft.line([42, 31], [62, 41]);
    const small = draft.circle([100, 100], 5);
    const twin = draft.circle([130, 100], 5);
    draft.constrain("collinear", [further.id, first.id]);
    draft.constrain("equalRadius", [small.id, twin.id]);
    expect(types(findRelations(draft.data))).toEqual([]);
  });

  it("finds arcs and circles of the same radius equal to the first of that size", () => {
    const draft = new Draft(openSketch(undefined));
    const small = draft.circle([100, 100], 5);
    const large = draft.circle([140, 100], 8);
    const twin = draft.circle([100, 140], 5);
    const arc = draft.arc([140, 140], [148, 140], [140, 148]);
    const found = types(findRelations(draft.data));
    expect(found).toContain(`equalRadius:${small.id},${twin.id}`);
    expect(found).toContain(`equalRadius:${large.id},${arc.id}`);
    expect(found.filter((relation) => relation.startsWith("equalRadius"))).toHaveLength(2);
  });

  it("finds points mirrored across a sketch axis symmetric about it, and not those on the axis", () => {
    const draft = new Draft(openSketch(undefined));
    const bottom = draft.line([-20, -10], [20, -10]);
    const top = draft.line([20, 10], [-20, 10]);
    const onAxis = draft.point([0, 25]);
    const found = types(findRelations(draft.data));
    expect(found).toContain(`symmetricY:${bottom.p1!},${bottom.p2!}`);
    expect(found).toContain(`symmetricY:${top.p1!},${top.p2!}`);
    expect(found).toContain(`symmetricX:${bottom.p1!},${top.p2!}`);
    expect(found).toContain(`symmetricX:${bottom.p2!},${top.p1!}`);
    expect(found.some((relation) => relation.startsWith("symmetric") && relation.split(/[:,]/).includes(String(onAxis)))).toBe(false);
  });

  it("finds only the kinds the finder settings let it look for", () => {
    const draft = new Draft(openSketch(undefined));
    const bottom = draft.line([-20, -10], [20, -10]);
    draft.circle([50, 50], 5);
    draft.circle([80, 50], 5);
    const finder = { ...ALL_FOUND, symmetric: false, equalRadius: false };
    expect(types(findRelations(draft.data, finder))).toEqual([`horizontal:${bottom.id}`]);
    expect(findRelations(draft.data, Object.fromEntries(FINDER_KINDS.map((kind) => [kind, false])) as typeof ALL_FOUND)).toEqual([]);
  });

  it("finds horizontal and vertical lines and the corners where free ends meet", () => {
    const draft = new Draft(openSketch(undefined));
    const bottom = draft.line([10, 10], [40, 10]);
    const side = draft.line([40, 10], [40, 30]);
    const found = findRelations(draft.data);
    expect(types(found)).toEqual(types([
      { type: "horizontal", refs: [bottom.id] },
      { type: "vertical", refs: [side.id] },
      { type: "coincident", refs: [bottom.p2!, side.p1!] },
    ]));
  });

  it("does not repeat what the stored constraints say", () => {
    const draft = new Draft(openSketch(undefined));
    const bottom = draft.line([10, 10], [40, 10]);
    const side = draft.line([40, 10], [40, 30]);
    draft.constrain("horizontal", [bottom.id]);
    draft.constrain("coincident", [bottom.p2!, side.p1!]);
    expect(types(findRelations(draft.data))).toEqual([`vertical:${side.id}`]);
  });

  it("chains parallel lines and relates perpendicular directions once", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([0, 0], [10, 10]);
    const b = draft.line([5, 0], [15, 10]);
    const c = draft.line([20, 0], [30, 10]);
    const d = draft.line([50, 0], [40, 10]);
    const found = types(findRelations(draft.data));
    expect(found.filter((relation) => relation.startsWith("parallel"))).toEqual([`parallel:${a.id},${b.id}`, `parallel:${a.id},${c.id}`]);
    expect(found.filter((relation) => relation.startsWith("perpendicular"))).toEqual([`perpendicular:${a.id},${d.id}`]);
  });

  it("finds a point on a curve away from its ends, and on an axis anywhere along it", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 20], [10, 30]);
    const circle = draft.circle([50, 50], 10);
    const onLine = draft.point([5, 25]);
    const beyond = draft.point([20, 40]);
    const onCircle = draft.point([60, 50]);
    const onAxis = draft.point([-30, 0]);
    const found = types(findRelations(draft.data));
    expect(found).toContain(`pointOnLine:${onLine},${line.id}`);
    expect(found).not.toContain(`pointOnLine:${beyond},${line.id}`);
    expect(found).toContain(`pointOnCircle:${onCircle},${circle.id}`);
    expect(found).toContain(`pointOnLine:${onAxis},${draft.data.csys.x}`);
  });

  it("finds a line leaving an arc along its tangent, and not one leaving at an angle", () => {
    const draft = new Draft(openSketch(undefined));
    const arc = draft.arc([0, 0], [10, 0], [0, 10]);
    const along = draft.line([0, 10], [-20, 10]);
    const across = draft.line([10, 0], [20, 5]);
    const found = types(findRelations(draft.data));
    expect(found).toContain(`tangent:${along.id},${arc.id}`);
    expect(found).not.toContain(`tangent:${across.id},${arc.id}`);
  });

  it("finds a line or a circle touching a circle away from any end", () => {
    const draft = new Draft(openSketch(undefined));
    const circle = draft.circle([50, 50], 10);
    const touching = draft.line([30, 60], [70, 60]);
    const short = draft.line([30, 40], [45, 40]);
    const outside = draft.circle([75, 50], 15);
    const found = types(findRelations(draft.data));
    expect(found).toContain(`tangent:${touching.id},${circle.id}`);
    expect(found).not.toContain(`tangent:${short.id},${circle.id}`);
    expect(found).toContain(`tangent:${circle.id},${outside.id}`);
  });

  it("keeps the relations of the objects edited, of their points and of the curves of a point", () => {
    const draft = new Draft(openSketch(undefined));
    const bottom = draft.line([10, 10], [40, 10]);
    const side = draft.line([40, 10], [40, 30]);
    const apart = draft.line([100, 60], [130, 60]);
    const found = findRelations(draft.data);
    expect(types(pertinentRelations(draft.data, found, [side.id]))).toEqual(types([
      { type: "vertical", refs: [side.id] },
      { type: "coincident", refs: [bottom.p2!, side.p1!] },
    ]));
    expect(types(pertinentRelations(draft.data, found, [apart.p1!]))).toEqual([`horizontal:${apart.id}`]);
  });

  it("gives the solver ids that no stored constraint can have", () => {
    const draft = new Draft(openSketch(undefined));
    draft.line([10, 10], [40, 10]);
    const sent = asConstraints(findRelations(draft.data));
    expect(sent[0]!.id).toBe(FOUND_ID_BASE);
    expect(isFoundId(sent[0]!.id)).toBe(true);
    expect(isFoundId(draft.data.nextId)).toBe(false);
  });
});

describe("stored relations the geometry still satisfies", () => {
  it("are told from those a drag broke", () => {
    const draft = new Draft(openSketch(undefined));
    const bottom = draft.line([10, 10], [40, 10]);
    const tilted = draft.line([40, 10], [50, 30]);
    const circle = draft.circle([0, 30], 5);
    const relation = (type: string, refs: number[]) => ({ id: 0, type, refs });
    expect(stillHolds(draft.data, relation("horizontal", [bottom.id]))).toBe(true);
    expect(stillHolds(draft.data, relation("vertical", [tilted.id]))).toBe(false);
    expect(stillHolds(draft.data, relation("coincident", [bottom.p2!, tilted.p1!]))).toBe(true);
    expect(stillHolds(draft.data, relation("perpendicular", [bottom.id, tilted.id]))).toBe(false);
    expect(stillHolds(draft.data, relation("tangent", [bottom.id, circle.id]))).toBe(false);
    expect(stillHolds(draft.data, relation("tangent", [bottom.id, draft.circle([0, 15], 5).id]))).toBe(true);
    expect(stillHolds(draft.data, relation("equalLength", [bottom.id, tilted.id]))).toBe(true);
  });

  // Each relaxable type: a geometry that satisfies it, and a move of one point that breaks it.
  const cases: Record<string, (draft: Draft) => { refs: number[]; point: number; to: [number, number] }> = {
    coincident: (d) => {
      const [a, b] = [d.line([0, 0], [10, 0]), d.line([10, 0], [10, 10])];
      return { refs: [a.p2!, b.p1!], point: b.p1!, to: [11, 0] };
    },
    horizontal: (d) => {
      const a = d.line([0, 0], [10, 0]);
      return { refs: [a.id], point: a.p2!, to: [10, 1] };
    },
    vertical: (d) => {
      const a = d.line([0, 0], [0, 10]);
      return { refs: [a.id], point: a.p2!, to: [1, 10] };
    },
    parallel: (d) => {
      const [a, b] = [d.line([0, 0], [10, 5]), d.line([0, 10], [20, 20])];
      return { refs: [a.id, b.id], point: b.p2!, to: [20, 21] };
    },
    perpendicular: (d) => {
      const [a, b] = [d.line([0, 0], [10, 5]), d.line([0, 0], [-5, 10])];
      return { refs: [a.id, b.id], point: b.p2!, to: [-5, 11] };
    },
    equal: (d) => {
      const [a, b] = [d.line([0, 0], [3, 4]), d.line([10, 0], [15, 0])];
      return { refs: [a.id, b.id], point: b.p2!, to: [16, 0] };
    },
    equalRadius: (d) => {
      const [a, b] = [d.arc([0, 0], [5, 0], [0, 5]), d.circle([20, 0], 5)];
      return { refs: [a.id, b.id], point: a.p1!, to: [6, 0] };
    },
    tangent: (d) => {
      const [a, b] = [d.circle([0, 0], 5), d.arc([10, 0], [15, 0], [5, 0])];
      return { refs: [a.id, b.id], point: b.center!, to: [11, 0] };
    },
    pointOnLine: (d) => {
      const a = d.line([0, 0], [10, 10]);
      const p = d.point([4, 4]);
      return { refs: [p, a.id], point: p, to: [4, 5] };
    },
    pointOnCircle: (d) => {
      const a = d.circle([0, 0], 5);
      const p = d.point([3, 4]);
      return { refs: [p, a.id], point: p, to: [3, 5] };
    },
    midpoint: (d) => {
      const a = d.arc([0, 0], [5, 0], [-5, 0]);
      const p = d.point([0, 5]);
      return { refs: [p, a.id], point: p, to: [0.5, 5] };
    },
    collinear: (d) => {
      const [a, b] = [d.line([0, 0], [10, 10]), d.line([20, 20], [30, 30])];
      return { refs: [a.id, b.id], point: b.p2!, to: [30, 31] };
    },
    concentric: (d) => {
      const [a, b] = [d.circle([1, 2], 5), d.arc([1, 2], [4, 2], [1, 5])];
      return { refs: [a.id, b.id], point: b.center!, to: [1, 3] };
    },
    symmetric: (d) => {
      const axis = d.line([0, 0], [10, 10]);
      const [p, q] = [d.point([0, 6]), d.point([6, 0])];
      return { refs: [p, q, axis.id], point: q, to: [6, 1] };
    },
    symmetricX: (d) => {
      const [p, q] = [d.point([3, 4]), d.point([3, -4])];
      return { refs: [p, q], point: q, to: [3, -5] };
    },
    symmetricY: (d) => {
      const [p, q] = [d.point([3, 4]), d.point([-3, 4])];
      return { refs: [p, q], point: q, to: [-4, 4] };
    },
    horizontalAlignment: (d) => {
      const [p, q] = [d.point([0, 4]), d.point([9, 4])];
      return { refs: [p, q], point: q, to: [9, 5] };
    },
    verticalAlignment: (d) => {
      const [p, q] = [d.point([4, 0]), d.point([4, 9])];
      return { refs: [p, q], point: q, to: [5, 9] };
    },
  };

  it("are checked for every type a drag may relax, and only those", () => {
    expect(Object.keys(cases).sort()).toEqual([...RELAXABLE].sort());
  });

  it.each(Object.keys(cases))("%s: satisfied, then broken by a move", (type) => {
    const draft = new Draft(openSketch(undefined));
    const { refs, point, to } = cases[type]!(draft);
    expect(stillHolds(draft.data, { id: 0, type, refs })).toBe(true);
    draft.movePoint(point, to);
    expect(stillHolds(draft.data, { id: 0, type, refs })).toBe(false);
  });

  it("hold within the solver's tolerance, relative to the size of the sketch", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [1000, 4e-4]);
    expect(stillHolds(draft.data, { id: 0, type: "horizontal", refs: [line.id] })).toBe(true);
    draft.movePoint(line.p2!, [1000, 0.1]);
    expect(stillHolds(draft.data, { id: 0, type: "horizontal", refs: [line.id] })).toBe(false);
  });

  it("are never dropped for the types a drag holds on purpose", () => {
    const draft = new Draft(openSketch(undefined));
    const line = draft.line([0, 0], [10, 0]);
    for (const type of ["fixed", "constantLength", "constantAngle", "offset"]) expect(RELAXABLE.has(type)).toBe(false);
    expect(stillHolds(draft.data, { id: 0, type: "constantLength", refs: [line.id] })).toBe(true);
  });
});

describe("ignored relations", () => {
  it("are not found again, in whichever order their objects are stored, and survive storing", () => {
    const draft = new Draft(openSketch(undefined));
    const left = draft.line([5, 2], [15, 32]);
    const right = draft.line([25, 2], [35, 32]);
    expect(types(findRelations(draft.data))).toEqual([`parallel:${left.id},${right.id}`]);
    draft.data.ignored = [{ type: "parallel", refs: [right.id, left.id] }];
    expect(findRelations(draft.data)).toEqual([]);
    const reopened = openSketch({ plane: { type: "datum", name: "XY" }, ...structuredClone(storeSketch(draft.data)) });
    expect(reopened.ignored).toEqual([{ type: "parallel", refs: [right.id, left.id] }]);
    expect(findRelations(reopened)).toEqual([]);
    expect(ignoredKey({ type: "parallel", refs: [right.id, left.id] })).toBe(`parallel:${left.id},${right.id}`);
  });

  it("leave the other lines of a group tied to the first", () => {
    const draft = new Draft(openSketch(undefined));
    const a = draft.line([5, 2], [15, 32]);
    const b = draft.line([25, 2], [35, 32]);
    const c = draft.line([45, 2], [55, 32]);
    draft.data.ignored = [{ type: "parallel", refs: [a.id, b.id] }];
    expect(types(findRelations(draft.data))).toEqual([`parallel:${a.id},${c.id}`]);
  });

  it("give a line no longer collinear its own direction, and a point no longer coincident its other coincidences", () => {
    const draft = new Draft(openSketch(undefined));
    const flat = draft.line([10, 70], [20, 70]);
    const across = draft.line([30, 70], [50, 70]);
    draft.data.ignored = [{ type: "collinear", refs: [flat.id, across.id] }];
    expect(types(findRelations(draft.data))).toEqual([`horizontal:${across.id}`, `horizontal:${flat.id}`].sort());

    const points = new Draft(openSketch(undefined));
    const [p, q, r] = [points.point([40, 40]), points.point([40, 40]), points.point([40, 40])];
    points.data.ignored = [{ type: "coincident", refs: [p, q] }];
    const found = types(findRelations(points.data));
    expect(found).not.toContain(`coincident:${p},${q}`);
    expect(found).toHaveLength(2);
    expect(found).toContain(`coincident:${p},${r}`);
    expect(found).toContain(`coincident:${q},${r}`);
  });

  it("are deleted with their curves", () => {
    const draft = new Draft(openSketch(undefined));
    const small = draft.circle([100, 100], 5);
    const twin = draft.circle([130, 100], 5);
    draft.data.ignored = [{ type: "equalRadius", refs: [small.id, twin.id] }];
    expect(types(findRelations(draft.data))).toEqual([]);
    draft.remove([twin.id]);
    expect(draft.data.ignored).toEqual([]);
  });
});

