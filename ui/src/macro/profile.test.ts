// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { SKETCH_X_AXIS, type Expression } from "../engine/types";
import { profileSketch } from "./profile";

const XY = { type: "datum", name: "XY" };
const L = { name: "L", formula: "50", unit: "length", value: 50, length: 1, error: "" } as Expression;
const sketch = (...shapes: unknown[]) => profileSketch({ plane: XY, shapes }, [L]);
const held = (params: ReturnType<typeof sketch>) => params.constraints.map(({ type, refs, value }) => (value === undefined ? [type, refs] : [type, refs, value]));

describe("a profile sketch", () => {
  it("holds a rectangle on the origin by the midpoint of its diagonal, its sizes as given", () => {
    const params = sketch({ type: "rectangle", width: "L", height: 20 });
    expect(params.plane).toEqual(XY);
    expect(params.entities.filter((each) => each.type === "point").map(({ x, y }) => [x, y])).toEqual([
      [-25, -10],
      [25, -10],
      [25, 10],
      [-25, 10],
    ]);
    expect(params.entities.at(-1)).toMatchObject({ id: 211, type: "line", p1: 201, p2: 203, construction: true });
    expect(held(params)).toEqual([
      ["horizontal", [101]],
      ["vertical", [102]],
      ["horizontal", [103]],
      ["vertical", [104]],
      ["hdistance", [202, 201], "L"],
      ["vdistance", [204, 201], 20],
      ["midpoint", [0, 211]],
    ]);
  });

  it("aligns a coordinate given as 0 with the origin, and dimensions the others", () => {
    const params = sketch({ type: "circle", diameter: 10, center: [0, "L / 5"] });
    expect(params.entities).toEqual([
      { id: 201, type: "point", x: 0, y: 10 },
      { id: 101, type: "circle", center: 201, radius: 5 },
    ]);
    expect(held(params)).toEqual([
      ["verticalAlignment", [201, 0]],
      ["vdistance", [201, 0], "L / 5"],
      ["diameter", [101], 10],
    ]);
  });

  it("gives a slot's arcs half its width, kept a formula, and turns it by an angle dimension", () => {
    const params = sketch({ type: "slot", length: 20, width: "l - 40", angle: 120 });
    const kept = held(params);
    expect(kept).toContainEqual(["radius", [expect.any(Number)], "(l - 40) / 2"]);
    expect(kept).toContainEqual(["angle", [expect.any(Number), SKETCH_X_AXIS], 120]);
    expect(kept.filter(([type]) => type === "tangent")).toHaveLength(4);
    expect(held(sketch({ type: "slot", length: 20, width: "L", angle: -180 }))).toContainEqual(["radius", [expect.any(Number)], "L / 2"]);
    expect(held(sketch({ type: "slot", length: 20, width: 4, angle: 270 })).map(([type]) => type)).toContain("vertical");
    expect(held(sketch({ type: "slot", length: 20, width: 4, angle: -30 }))).toContainEqual(["angle", [expect.any(Number), SKETCH_X_AXIS], 30]);
  });

  it("dimensions a polygon's vertices once for each x and y its horizontal and vertical sides share", () => {
    const params = sketch({ type: "polygon", points: [[0, 0], ["L", 0], ["L", 10], [10, 30]] });
    expect(held(params)).toEqual([
      ["horizontal", [101]],
      ["vertical", [102]],
      ["hdistance", [201, 0], "L"],
      ["hdistance", [203, 0], 10],
      ["vdistance", [202, 0], 10],
      ["vdistance", [203, 0], 30],
    ]);
  });

  it("numbers the curves of the n-th shape from 100n + 1, in the order its sides go", () => {
    const params = sketch(
      { type: "polygon", points: [[0, 0], [80, 0], [80, 8], [8, 8], [8, 60], [0, 60]] },
      { type: "rectangle", width: 4, height: 4, center: [40, 4] },
      { type: "slot", length: 4, width: 2, center: [4, 30], angle: 90 },
      { type: "circles", diameter: 2, at: [[20, 4], [60, 4]] },
    );
    const curves = params.entities.filter((each) => !each.construction && each.type !== "point");
    expect(curves.map(({ id, type }) => [id, type])).toEqual([
      ...[101, 102, 103, 104, 105, 106].map((id) => [id, "line"]),
      ...[201, 202, 203, 204].map((id) => [id, "line"]),
      [301, "line"], [302, "arc"], [303, "line"], [304, "arc"],
      [401, "circle"], [402, "circle"],
    ]);
    const at = (id: number) => params.entities.find((each) => each.id === id);
    const xy = (id?: number) => (id === 0 ? [0, 0] : [at(id ?? -1)!.x, at(id ?? -1)!.y]);
    expect([at(103)!.p1, at(103)!.p2].map(xy)).toEqual([[80, 8], [8, 8]]);
    expect([at(201)!.p1, at(201)!.p2].map(xy)).toEqual([[38, 2], [42, 2]]);
    expect(Math.min(...params.entities.filter((each) => each.type === "point" || each.construction).map((each) => each.id))).toBe(501);
  });

  it("refuses shapes that cross or touch, saying to sketch and unite them one by one, and keeps a shape inside another", () => {
    expect(() => sketch({ type: "circle", diameter: 40 }, { type: "circle", diameter: 24, center: [120, 0] }, { type: "rectangle", width: 120, height: 16, center: [60, 0] })).toThrow(
      /^shapes\[0\] \(circle\) and shapes\[2\] \(rectangle\) meet near \(18\.3\d*, 8\): the shapes of one profile must not cross or touch: give each one its own part\.addProfileSketch, extruded with boolean "unite" onto the first/,
    );
    expect(() => sketch({ type: "rectangle", width: 10, height: 10, corner: [0, 0] }, { type: "rectangle", width: 10, height: 10, corner: [10, 0] })).toThrow("shapes[0] (rectangle) and shapes[1] (rectangle) meet near");
    expect(() => sketch({ type: "circles", diameter: 10, at: [[0, 0], [8, 0]] })).toThrow("shapes[0] (circles).at[0] and shapes[0] (circles).at[1] meet near");
    expect(() => sketch({ type: "slot", length: 20, width: 6 }, { type: "polygon", points: [[0, 2], [20, 2], [20, 10]] })).toThrow("shapes[0] (slot) and shapes[1] (polygon) meet near");
    expect(() => sketch({ type: "rectangle", width: 50, height: 30 }, { type: "circle", diameter: 29.9 }, { type: "slot", length: 10, width: 4, center: [20, 0], angle: 90 })).not.toThrow();
  });

  it("gives circles one diameter and equal radii, and places hole points", () => {
    expect(held(sketch({ type: "circles", diameter: 6, at: [[10, 10], [20, 10]] })).map(([type]) => type)).toEqual(["hdistance", "vdistance", "diameter", "hdistance", "vdistance", "equalRadius"]);
    expect(held(sketch({ type: "points", at: [[0, 0]] }))).toEqual([["coincident", [201, 0]]]);
  });

  it("refuses what it cannot draw, saying what is expected", () => {
    expect(() => profileSketch(null, [])).toThrow("the profile is an object: { plane, shapes: [...] }");
    expect(() => profileSketch({ shapes: [] }, [])).toThrow("the profile needs a plane");
    expect(() => profileSketch({ plane: XY, shapes: [], color: 1 }, [])).toThrow("the profile has no key color; its keys: plane, shapes");
    expect(() => sketch()).toThrow(/^shapes is a list of one shape or more, each \{ type, \.\.\. \} with type rectangle, circle, slot, polygon, circles, points$/);
    expect(() => sketch({ type: "square", width: 2 })).toThrow('shapes[0]: no shape type "square"; the types are rectangle, circle, slot, polygon, circles, points');
    expect(() => sketch({ type: "rectangle", width: 2 })).toThrow("shapes[0] (rectangle) needs height; its keys (? optional): width, height, center?, corner?");
    expect(() => sketch({ type: "circle", diameter: 2, radius: 1 })).toThrow("shapes[0] (circle) has no key radius; its keys (? optional): diameter, center?");
    expect(() => sketch({ type: "rectangle", width: 2, height: 2, center: [0, 0], corner: [0, 0] })).toThrow("shapes[0] (rectangle) takes center or corner, not both");
    expect(() => sketch({ type: "circle", diameter: "Dia" })).toThrow(/^shapes\[0\] \(circle\)\.diameter: "Dia" cannot be evaluated \(.*\); the part's expressions: L$/);
    expect(() => sketch({ type: "circle", diameter: "L - 60" })).toThrow('shapes[0] (circle).diameter is above 0; "L - 60" comes to -10');
    expect(() => sketch({ type: "circle", diameter: 3, center: [1] })).toThrow("shapes[0] (circle).center is [x, y], not [1]");
    expect(() => sketch({ type: "circle", diameter: true })).toThrow("shapes[0] (circle).diameter is a number or a formula as a string, not true");
    expect(() => sketch({ type: "polygon", points: [[0, 0], [1, 1]] })).toThrow("shapes[0] (polygon).points is a list of 3 [x, y] or more");
    expect(() => sketch({ type: "polygon", points: [[0, 0], [10, 0], [10, 0], [0, 5]] })).toThrow("shapes[0] (polygon).points[1] and the point after it are the same point");
    expect(() => sketch({ type: "polygon", points: [[0, 0], [10, 0], [20, 0]] })).toThrow("shapes[0] (polygon).points enclose no area");
    expect(() => sketch({ type: "points", at: Array.from({ length: 100 }, (_, at) => [at, 1]) })).toThrow("shapes[0] (points).at has 100 points; a shape takes at most 99, more go in another shape");
  });
});
