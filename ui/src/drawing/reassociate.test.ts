// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DrawingCurve, DrawingState } from "../engine/types";
import type { CurvePick } from "./dimension";
import { keepSlot, pickLabel, reassociableMode, reassociateRequest, reassociateTitle, selectSlot, slotPick, startReassociate, withPick, type ReassociateCommand } from "./reassociate";

const edge = (name: string) => ({ type: "edge", name, body: "B" }) as const;
const line: DrawingCurve = { type: "line", start: [0, 0], end: [10, 0], length: 10, source: edge("E1") };
const circle: DrawingCurve = { type: "circle", start: [15, 5], end: [15, 5], length: 31.4, center: [10, 5], radius: 5, startAngle: 0, endAngle: 360, source: edge("E7") } as DrawingCurve;
const curvePick = (curve: DrawingCurve, snap: CurvePick["snap"] = null): CurvePick => ({ view: 1, curve, snap, at: [4.12345, 0.2] });
const endSnap: CurvePick["snap"] = { kind: "end", at: [10, 0], point: "end" };

const drawing: Pick<DrawingState, "dimensions" | "annotations"> = {
  dimensions: [
    { id: 1, view: 1, type: "horizontal", references: [{ source: edge("E1"), point: "start" }, { source: edge("E2"), point: "end" }] },
    { id: 2, view: 1, type: "diameter", references: [{ source: edge("E7") }] },
  ],
  annotations: [
    { id: 10, kind: "note", leaders: [{ reference: { source: edge("E7") }, at: [1, 2] }, { point: [5, 5] }] },
    { id: 11, kind: "centerMark", references: [{ source: edge("E7") }] },
    { id: 12, kind: "crosshatch", boundary: { point: [3, 3] } },
    { id: 13, kind: "partsList" },
    { id: 14, kind: "featureControlFrame", attach: { dimension: 1 } },
    { id: 15, kind: "note", leaders: [{ point: [5, 5] }] },
  ],
};

const start = (target: "dimension" | "annotation", id: number): ReassociateCommand => {
  const command = startReassociate(drawing, target, id);
  if (typeof command === "string") throw new Error(command);
  return command;
};

describe("what can be reassociated", () => {
  it("names the part of each kind the engine takes", () => {
    expect(reassociableMode("note")).toBe("leaders");
    expect(reassociableMode("holeCallout")).toBe("leaders");
    expect(reassociableMode("balloon")).toBe("leaders");
    expect(reassociableMode("featureControlFrame")).toBe("leaders");
    expect(reassociableMode("featureControlFrame", true)).toBeNull();
    expect(reassociableMode("boltCircle")).toBe("references");
    expect(reassociableMode("centerline3d")).toBe("references");
    expect(reassociableMode("areaFill")).toBe("boundary");
    expect(reassociableMode("partsList")).toBeNull();
    expect(reassociableMode("revisionTable")).toBeNull();
    expect(reassociableMode("holeTable")).toBeNull();
  });

  it("lists a slot per stored reference or leader, a leader to a sheet point locked", () => {
    const dimension = start("dimension", 1);
    expect(dimension.slots).toEqual([{ label: "Reference 1", wants: "point" }, { label: "Reference 2", wants: "point" }]);
    expect(dimension.picks).toEqual([null, null]);
    expect(dimension.active).toBe(0);
    expect(reassociateTitle(dimension)).toBe("Reassociate Dimension");
    expect(start("dimension", 2).slots).toEqual([{ label: "Reference 1", wants: "curve" }]);
    const note = start("annotation", 10);
    expect(note.mode).toBe("leaders");
    expect(note.slots[1]).toMatchObject({ label: "Leader 2", locked: expect.any(String) });
    expect(reassociateTitle(note)).toBe("Reassociate Note");
    expect(start("annotation", 11).slots).toEqual([{ label: "Reference 1", wants: "curve" }]);
    expect(start("annotation", 12).slots).toEqual([{ label: "Boundary", wants: "region" }]);
  });

  it("refuses what has nothing to reassociate", () => {
    expect(startReassociate(drawing, "annotation", 13)).toMatch(/cannot be reassociated/);
    expect(startReassociate(drawing, "annotation", 14)).toMatch(/cannot be reassociated/);
    expect(startReassociate(drawing, "annotation", 15)).toMatch(/points of the sheet/);
    expect(startReassociate(drawing, "dimension", 99)).toBe("The dimension is gone");
  });
});

describe("the pick flow", () => {
  it("takes a whole curve or a point as the slot wants", () => {
    expect(slotPick({ label: "", wants: "curve" }, curvePick(line, endSnap))?.snap).toBeNull();
    expect(slotPick({ label: "", wants: "point" }, curvePick(line))).toBeNull();
    expect(slotPick({ label: "", wants: "point" }, curvePick(line, endSnap))?.snap).toEqual(endSnap);
    expect(slotPick({ label: "", wants: "leader" }, curvePick(line, endSnap))?.snap).toEqual(endSnap);
    expect(slotPick({ label: "", wants: "region" }, curvePick(line))).toBeNull();
    expect(slotPick({ label: "", wants: "curve", locked: "x" }, curvePick(line))).toBeNull();
  });

  it("fills the active slot and moves to the next, wrapping and skipping locked ones", () => {
    let command = start("dimension", 1);
    command = withPick(command, curvePick(line), [1, 1]);
    expect(command.error).toMatch(/Reference 1 is a point/);
    expect(command.picks).toEqual([null, null]);
    command = withPick(command, curvePick(line, endSnap), [1, 1]);
    expect(command.picks[0]?.pick?.snap?.point).toBe("end");
    expect(command.active).toBe(1);
    expect(pickLabel(command.picks[0]!, () => "TOP@1")).toBe("End point in TOP@1");
    expect(pickLabel(command.picks[1]!)).toBe("Kept");
    expect(pickLabel({ pick: curvePick(circle), at: [0, 0] })).toBe("Circle");
    command = withPick(command, curvePick(line, endSnap), [1, 1]);
    expect(command.active).toBe(0);
    command = keepSlot(command, 0);
    expect(command.picks[0]).toBeNull();
    expect(selectSlot(command, 1).active).toBe(1);

    const note = withPick(start("annotation", 10), curvePick(line), [4, 0]);
    expect(note.active).toBe(0);
    expect(selectSlot(note, 1).active).toBe(0);
  });

  it("checks a centre line pick as the centre line command does", () => {
    const command = withPick(start("annotation", 11), curvePick(line), [4, 0]);
    expect(command.error).toBe("Select a circle or an arc");
    expect(withPick(start("annotation", 11), curvePick(circle), [4, 0]).picks[0]?.pick?.curve).toBe(circle);
  });
});

describe("the request", () => {
  it("asks for a pick before sending", () => {
    expect(reassociateRequest(start("dimension", 1))).toEqual({ error: "Select a new object for at least one entry" });
    expect(reassociateRequest(start("annotation", 12))).toEqual({ error: "Click inside the region the boundary is to follow" });
  });

  it("sends null for a kept entry and the reference of a new one", () => {
    const command = selectSlot(start("dimension", 1), 1);
    expect(reassociateRequest(withPick(command, curvePick(line, endSnap), [1, 1]))).toEqual({ dimension: [null, { source: edge("E1"), point: "end" }] });
    expect(reassociateRequest(withPick(start("dimension", 2), curvePick(circle, { kind: "center", at: [10, 5], point: "center" }), [1, 1]))).toEqual({ dimension: [{ source: edge("E7") }] });
  });

  it("sends a leader with the point picked, a centre reference, a boundary point", () => {
    expect(reassociateRequest(withPick(start("annotation", 10), curvePick(line), [4, 0]))).toEqual({ annotation: { leaders: [{ reference: { source: edge("E1") }, at: [4.123, 0.2] }, null] } });
    expect(reassociateRequest(withPick(start("annotation", 11), curvePick(circle), [4, 0]))).toEqual({ annotation: { references: [{ source: edge("E7") }] } });
    expect(reassociateRequest(withPick(start("annotation", 12), null, [3.33333, 4]))).toEqual({ annotation: { boundary: { point: [3.333, 4] } } });
  });
});

describe("the view of the item", () => {
  it("refuses an object picked in another view, and takes one of its own", () => {
    const dimension = start("dimension", 2);
    expect(dimension.view).toBe(1);
    const elsewhere = withPick(dimension, { ...curvePick(circle), view: 2 }, [0, 0]);
    expect(elsewhere.error).toBe("Select in the view of the dimension");
    expect(elsewhere.picks).toEqual([null]);
    const here = withPick(dimension, curvePick(circle), [0, 0]);
    expect(here.error).toBe("");
    expect(here.picks[0]?.pick?.view).toBe(1);
  });
});
