// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { acrossOf, alongFace, angleAbout, arcAbout, arrowSense, boxSupport, dragAlong, draggedAnglePitch, draggedBoundedAngle, draggedCount, draggedDistance, draggedLength, draggedPitch, draggedRho, draggedSize, drawnAlong, faceFrame, intoCorner, placeValueBoxes, polylineMiddle, polylineTangent, snapHandle, trianglesBox, vectorPlacement } from "./handles";

/**
 * A drag as the graphics window and the dialog play it: the arrow lies along the screen x axis,
 * 10 pixels to the millimetre, its sense set by the value at every step; the pointer moves by `dx`
 * pixels at each step from where the arrow was taken.
 */
function pull(base: number, steps: number[], backAtZero = false, redrawn = false): { value: number; sense: number }[] {
  let sense = arrowSense(base, backAtZero);
  let offset = 0;
  return steps.map((dx) => {
    offset += dx;
    const value = draggedDistance(base, dragAlong([0, 0], [10 * sense, 0], offset, 0), backAtZero);
    if (redrawn) sense = arrowSense(value, backAtZero);
    return { value, sense: arrowSense(value, backAtZero) };
  });
}

describe("dragging a distance handle past zero", () => {
  it("goes one way when pulled one way, the arrow turning round once", () => {
    // Pulled backwards from 0: -1 to -42, never a jump to the other side.
    const back = pull(0, Array<number>(42).fill(-10));
    expect(back.map((step) => step.value)).toEqual(Array.from({ length: 42 }, (_, k) => -(k + 1)));
    expect(back.every((step) => step.sense === -1)).toBe(true);
    // From 5 through zero to -15: each step one millimetre less, drawn backwards from -1 on.
    const through = pull(5, Array<number>(20).fill(-10));
    expect(through.map((step) => step.value)).toEqual(Array.from({ length: 20 }, (_, k) => 4 - k));
    expect(through.map((step) => step.sense)).toEqual(through.map((step) => (step.value < 0 ? -1 : 1)));
    // And back again over the same path.
    const returning = pull(5, [...Array<number>(20).fill(-10), ...Array<number>(20).fill(10)]);
    expect(returning.at(-1)!.value).toBe(5);
    // Measured against the arrow as redrawn, the value would jump from side to side: 40, -41, 42.
    expect(pull(0, Array<number>(42).fill(-10), false, true).slice(39).map((step) => step.value)).toEqual([40, -41, 42]);
  });

  it("keeps the start limit of an extrusion, drawn backwards at zero, on the same rule", () => {
    // Drawn backwards at zero: pulled the other way, against the arrow, the limit goes forwards.
    const start = pull(0, Array<number>(5).fill(10), true);
    expect(start.map((step) => step.value)).toEqual([1, 2, 3, 4, 5]);
    expect(pull(2, Array<number>(4).fill(-10), true).map((step) => step.value)).toEqual([1, 0, -1, -2]);
  });
});

describe("drag handles", () => {
  it("snaps to the whole millimetre or degree, and to a coarser step when given one", () => {
    expect(snapHandle(24.6)).toBe(25);
    expect(snapHandle(-0.4)).toBe(0);
    expect(Object.is(snapHandle(-0.4), -0)).toBe(false);
    expect(snapHandle(-12.5001)).toBe(-13);
    expect(snapHandle(7.3, 5)).toBe(5);
    expect(snapHandle(0.30000000000000004, 0.1)).toBe(0.3);
    expect(snapHandle(3.14159, 0)).toBe(3.14159);
  });

  it("turns a pointer offset into a distance along the arrow as drawn", () => {
    // One unit of direction is 20 pixels to the right on screen.
    expect(dragAlong([100, 100], [120, 100], 40, 0)).toBe(2);
    // Across the arrow, the pointer moves nothing; obliquely, only its share along the arrow counts.
    expect(dragAlong([100, 100], [120, 100], 0, 35)).toBe(0);
    expect(dragAlong([100, 100], [100, 90], 13, 30)).toBe(-3);
    // Seen end-on, the arrow cannot be dragged.
    expect(dragAlong([100, 100], [100, 100], 40, 40)).toBe(0);
  });

  it("measures the turn about an axis, counter-clockwise seen against it", () => {
    expect(angleAbout([0, 0, 1], [1, 0, 0], [0, 1, 0])).toBeCloseTo(90);
    expect(angleAbout([0, 0, -1], [1, 0, 0], [0, 1, 0])).toBeCloseTo(-90);
    // Components along the axis do not count.
    expect(angleAbout([0, 0, 2], [1, 0, 5], [-1, -1, -3])).toBeCloseTo(-135);
    expect(angleAbout([0, 0, 1], [0, 0, 1], [1, 0, 0])).toBeUndefined();
  });

  it("puts a face handle at the centre of the face, on its outward normal", () => {
    // A 10 by 4 rectangle at z = 3 in two triangles, lit from +Z.
    const positions = [0, 0, 3, 10, 0, 3, 10, 4, 3, 0, 4, 3];
    const normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
    const indices = [9, 9, 9, 0, 1, 2, 0, 2, 3];
    const frame = faceFrame(positions, normals, indices, 3, 6)!;
    expect(frame.centre[0]).toBeCloseTo(5);
    expect(frame.centre[1]).toBeCloseTo(2);
    expect(frame.centre[2]).toBeCloseTo(3);
    expect(frame.normal).toEqual([0, 0, 1]);
    expect(faceFrame(positions, normals, indices, 3, 0)).toBeNull();
  });
});

describe("the distance handle of a body", () => {
  const box = { min: [0, 0, 0] as [number, number, number], max: [80, 60, 40] as [number, number, number] };

  it("boxes the triangles of the faces given, and none for no face", () => {
    const positions = [0, 0, 0, 80, 0, 0, 0, 60, 40, 500, 500, 500];
    expect(trianglesBox(positions, [0, 1, 2, 3, 3, 3], [{ first: 0, count: 3 }])).toEqual(box);
    expect(trianglesBox(positions, [0, 1, 2], [])).toBeNull();
  });

  it("stands on the side of the box the vector points out of, in line with its centre", () => {
    expect(boxSupport(box, [0, 0, 1])).toEqual([40, 30, 40]);
    expect(boxSupport(box, [0, 0, -2])).toEqual([40, 30, 0]);
    expect(boxSupport(box, [1, 0, 0])).toEqual([80, 30, 20]);
    boxSupport(box, [1, 1, 0]).forEach((value, k) => expect(value).toBeCloseTo([75, 65, 20][k]!, 9));
  });

  it("drags the Distance by whole millimetres, or four decimals of an inch, from the value taken", () => {
    expect(draggedLength(10, 7.4, "mm")).toBe(17);
    expect(draggedLength(10, -13.6, "mm")).toBe(-4);
    expect(draggedLength(-4, 2.2, "mm")).toBe(-6);
    expect(draggedLength(25.4, 25.4, "in")).toBe(2);
  });
});

describe("size, pitch and count handles", () => {
  it("drags a radius on the whole millimetre, or four decimals of an inch, and never to zero", () => {
    expect(draggedSize(3, 2.4, "mm")).toBe(5);
    expect(draggedSize(3, -2.6, "mm")).toBeNull();
    expect(draggedSize(25.4, 2.54, "in")).toBe(1.1);
    expect(draggedSize(25.4, 0.01, "in")).toBe(1.0004);
  });

  it("drags a diameter twice as fast as its radial arrow", () => {
    expect(draggedSize(8, 1, "mm", 2)).toBe(10);
    expect(draggedSize(25.4, 12.7, "in", 2)).toBe(2);
  });

  it("shares a pitch drag among the pitches before the last instance", () => {
    expect(draggedPitch(10, 9, 4, "mm")).toBe(13);
    expect(draggedPitch(10, 9, 1, "mm")).toBe(19);
    expect(draggedPitch(25.4, 25.4 * 3, 4, "in")).toBe(2);
  });

  it("adds an instance per pitch dragged past the last, never below one", () => {
    expect(draggedCount(3, 24, 10)).toBe(5);
    expect(draggedCount(3, -100, 10)).toBe(1);
    expect(draggedCount(3, 25.4, 25.4)).toBe(4);
    expect(draggedCount(3, 5, 0)).toBe(3);
  });

  it("finds the side of a blend and of a chamfer from the normals of the faces", () => {
    const corner = intoCorner([0, 0, 1], [1, 0, 0])!;
    [-Math.SQRT1_2, 0, -Math.SQRT1_2].forEach((value, k) => expect(corner[k]).toBeCloseTo(value, 12));
    expect(alongFace([0, 0, 1], [1, 0, 0])).toEqual([-1, 0, 0]);
    expect(alongFace([1, 0, 0], [0, 0, 1])).toEqual([0, 0, -1]);
    expect(intoCorner([0, 0, 1], [0, 0, -1])).toBeNull();
    const across = acrossOf([0, 0, 1]);
    expect(Math.abs(across[2])).toBeLessThan(1e-12);
    expect(Math.hypot(...across)).toBeCloseTo(1, 12);
  });
});

describe("polylineMiddle", () => {
  it("is halfway by length, not by points", () => {
    expect(polylineMiddle([[0, 0, 0], [1, 0, 0], [2, 0, 0], [10, 0, 0]])).toEqual([5, 0, 0]);
    expect(polylineMiddle([[0, 0, 0], [0, 4, 0]])).toEqual([0, 2, 0]);
  });
});

describe("angular handles of the circular pattern, the countersink and the draft of an edge", () => {
  it("lays the arc about a line through a point, off the line or on it", () => {
    const off = arcAbout([0, 0, 0], [0, 0, 2], [3, 0, 5], 1)!;
    expect(off.foot).toEqual([0, 0, 5]);
    expect(off.axis).toEqual([0, 0, 1]);
    expect(off.radial).toEqual([3, 0, 0]);
    // A reach longer than the point's distance stretches the radial; a point on the line gets any radial across it.
    expect(arcAbout([0, 0, 0], [0, 0, 1], [3, 0, 5], 6)!.radial).toEqual([6, 0, 0]);
    const on = arcAbout([0, 0, 0], [0, 0, 1], [0, 0, 5], 4)!;
    expect(on.radial[2]).toBeCloseTo(0, 12);
    expect(Math.hypot(...on.radial)).toBeCloseTo(4, 12);
    expect(arcAbout([0, 0, 0], [0, 0, 0], [1, 0, 0], 1)).toBeNull();
  });

  it("shares an angular pitch drag between the pitches before the sphere", () => {
    expect(draggedAnglePitch(30, 30, 4)).toBe(40);
    expect(draggedAnglePitch(30, -45, 4)).toBe(15);
    expect(draggedAnglePitch(30, 20, 1)).toBe(50);
    // The count sphere sits one pitch past the last instance: one more instance per pitch turned.
    expect(draggedCount(4, 90, 45)).toBe(6);
    expect(draggedCount(4, -400, 45)).toBe(1);
  });

  it("drags an included angle at twice the half angle drawn and keeps it inside its limits", () => {
    expect(draggedBoundedAngle(90, 10, 2, 180)).toBe(110);
    expect(draggedBoundedAngle(90, -20.4, 2, 180)).toBe(49);
    expect(draggedBoundedAngle(90, -45, 2, 180)).toBeNull();
    expect(draggedBoundedAngle(90, 45, 2, 180)).toBeNull();
  });

  it("drags rho as a fraction of the radius, on hundredths, inside (0, 1)", () => {
    expect(draggedRho(0.5, 1, 10)).toBe(0.6);
    expect(draggedRho(0.5, -2.34, 10)).toBe(0.27);
    expect(draggedRho(0.5, 5, 10)).toBeNull();
    expect(draggedRho(0.5, -5, 10)).toBeNull();
    expect(draggedRho(0.5, 1, 0)).toBeNull();
  });

  it("gives the direction of a polyline at its middle", () => {
    expect(polylineTangent([[0, 0, 0], [1, 0, 0], [1, 5, 0]])).toEqual([0, 1, 0]);
    expect(polylineTangent([[0, 0, 0], [0, 0, 0]])).toBeNull();
  });
});

describe("the value boxes of the handles do not cover one another", () => {
  const size: [number, number] = [80, 18];
  const apart = (a: [number, number], b: [number, number]): boolean => a[0] + size[0] <= b[0] || b[0] + size[0] <= a[0] || a[1] + size[1] <= b[1] || b[1] + size[1] <= a[1];

  it("puts a box beyond the tip of its arrow, on the side it points to", () => {
    const [right] = placeValueBoxes([{ tip: [100, 100], dir: [10, 0], size }]);
    expect(right![0]).toBeGreaterThan(100);
    const [left] = placeValueBoxes([{ tip: [100, 100], dir: [-10, 0], size }]);
    expect(left![0] + size[0]).toBeLessThan(100);
    // A sphere on an arc keeps the usual corner.
    expect(placeValueBoxes([{ tip: [100, 100], dir: [0, 0], size }])).toEqual([[114, 108]]);
  });

  it("stacks boxes whose tips are close", () => {
    const tips: [number, number][] = [[100, 100], [104, 103], [98, 99], [101, 104]];
    const boxes = placeValueBoxes(tips.map((tip) => ({ tip, dir: [5, 1] as [number, number], size })));
    for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) expect(apart(boxes[a]!, boxes[b]!)).toBe(true);
    expect(boxes[0]).toEqual(placeValueBoxes([{ tip: [100, 100], dir: [5, 1], size }])[0]);
  });

  it("leaves boxes far apart where they stand", () => {
    const alone = placeValueBoxes([{ tip: [300, 200], dir: [1, 0], size }]);
    const [, second] = placeValueBoxes([{ tip: [50, 50], dir: [1, 0], size }, { tip: [300, 200], dir: [1, 0], size }]);
    expect(second).toEqual(alone[0]);
  });
});

describe("vectorPlacement", () => {
  const edge: [number, number, number][] = [[0, 0, 0], [10, 0, 0], [10, 20, 0]];

  it("stands on the middle of the edge the vector was inferred from, along the vector", () => {
    expect(vectorPlacement([0, 2, 0], false, { edge, at: [0, 0, 0] })).toEqual({ origin: [10, 5, 0], direction: [0, 1, 0] });
  });

  it("turns round with Reverse Direction and stays where it stands", () => {
    expect(vectorPlacement([0, 2, 0], true, { edge })).toEqual({ origin: [10, 5, 0], direction: [0, -1, 0] });
  });

  it("stands at the given point without an edge, and is not drawn for a vector of no length or nowhere", () => {
    expect(vectorPlacement([0, 0, -3], false, { at: [1, 2, 3] })).toEqual({ origin: [1, 2, 3], direction: [0, 0, -1] });
    expect(vectorPlacement([0, 0, 0], false, { at: [1, 2, 3] })).toBeNull();
    expect(vectorPlacement([1, 0, 0], false, {})).toBeNull();
  });

  it("is left out where a handle already stands along its line, either way, but not beside it or across it", () => {
    const handle = { origin: [10, 5, 0] as [number, number, number], direction: [0, -1, 0] as [number, number, number] };
    expect(drawnAlong([handle], [10, 5, 0], [0, 1, 0], 0.1)).toBe(true);
    expect(drawnAlong([handle], [10, 6, 0], [0, 1, 0], 0.1)).toBe(false);
    expect(drawnAlong([handle], [10, 5, 0], [1, 0, 0], 0.1)).toBe(false);
    expect(drawnAlong([{ ...handle, radial: [1, 0, 0] }], [10, 5, 0], [0, 1, 0], 0.1)).toBe(false);
  });
});
