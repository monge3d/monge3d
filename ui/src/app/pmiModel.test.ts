// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { EntityNames, LaidPmi, LaidPmiAnnotation, Vec3 } from "../engine/types";
import { annotationText, defaultMethod, drawPmi, emptyPmiDrawing, facingPlane, isPmiAnnotation, lookingOf, modelViews, mostRefsOf, nextDatumLetter, nextPmiName, onPlaneOf, pmiAnnotationRefsOf, pmiFaceRefsOf, pmiLabel, pmiLook, pmiRefsComplete, pmiRefsOf, recordedView, shownIn, shownOf, storedOf, storedOfAnnotation, toleranceOf } from "./pmiModel";

const laid: LaidPmi = {
  type: "linear",
  method: "inferred",
  refs: [{ type: "edge", name: "extrude:2:end:1" } as LaidPmi["refs"][number]],
  plane: { origin: [0, 0, 20], normal: [0, -1, 0], xAxis: [1, 0, 0], yAxis: [0, 0, 1] },
  origin: [20, 10],
  value: 40,
  views: [],
  allViews: false,
  alternate: 1,
  planes: [],
  laid: {
    type: "aligned",
    value: 40,
    text: "40",
    measuredText: "40",
    position: [20, 10],
    textPosition: [20, 11],
    textAngle: 0,
    textHeight: 3.5,
    dimensionLine: { start: [0, 10], end: [40, 10] },
    extensionLines: [{ start: [0, 1], end: [0, 12] }],
    arrows: [{ tip: [0, 10], direction: [-1, 0] }],
    textParts: [{ text: "+0.1", position: [25, 11], height: 2.5, anchor: "start" }],
    style: { arrowLength: 3, arrowAngle: 30 },
  },
};

describe("PMI", () => {
  it("names each new PMI after its type, the next number free whatever the case", () => {
    expect(nextPmiName("linear", [])).toBe("Linear (1)");
    expect(nextPmiName("linear", ["linear (1)", "Radial (2)"])).toBe("Linear (2)");
    expect(nextPmiName("radial", ["Linear (1)"])).toBe("Radial (1)");
  });

  it("sends only the deviations a tolerance type has", () => {
    expect(toleranceOf("none", 0.1, -0.1)).toBeUndefined();
    expect(toleranceOf("equalBilateral", 0.1, -0.2)).toEqual({ type: "equalBilateral", upper: 0.1 });
    expect(toleranceOf("unilateralMinus", 0.1, -0.2)).toEqual({ type: "unilateralMinus", lower: -0.2 });
    expect(toleranceOf("limitsTwoLines", 0.1, -0.2)).toEqual({ type: "limitsTwoLines", upper: 0.1, lower: -0.2 });
    expect(toleranceOf("basic", 0.1, -0.2)).toEqual({ type: "basic" });
  });

  it("keeps what the part needs of a laid out PMI, never its value", () => {
    const kept = storedOf(laid, "Linear (1)", ["Trimetric"], false);
    expect(kept).toEqual({ name: "Linear (1)", type: "linear", method: "inferred", refs: laid.refs, plane: { origin: [0, 0, 20], normal: [0, -1, 0], xAxis: [1, 0, 0] }, origin: [20, 10], views: ["Trimetric"], allViews: false });
    expect("value" in kept).toBe(false);
  });

  it("shows a PMI in the views it belongs to, or in all", () => {
    expect(shownIn({ views: ["Top"], allViews: false }, "Top")).toBe(true);
    expect(shownIn({ views: ["Top"], allViews: false }, "Front")).toBe(false);
    expect(shownIn({ views: ["Top"], allViews: true }, "Front")).toBe(true);
    expect(modelViews([{ name: "Detail" }, { name: "Top" }])).toEqual(["Trimetric", "Isometric", "Top", "Front", "Right", "Back", "Bottom", "Left", "Detail"]);
    expect(modelViews([{ name: "Detail" }], ["FLAT-PATTERN#1"])).toEqual(["Trimetric", "Isometric", "Top", "Front", "Right", "Back", "Bottom", "Left", "Detail", "FLAT-PATTERN#1"]);
    expect(recordedView("FLAT-PATTERN#2")).toBe("Trimetric");
    expect(recordedView("Detail")).toBe("Detail");
  });

  it("lays the dimension on its plane in the model", () => {
    const drawing = emptyPmiDrawing();
    drawPmi(laid, drawing);
    // The extension line, then the dimension line: x along X, y along Z, at the plane's origin.
    expect(drawing.lines.slice(0, 6)).toEqual([0, 0, 21, 0, 0, 32]);
    expect(drawing.lines.slice(6, 12)).toEqual([0, 0, 30, 40, 0, 30]);
    expect(drawing.triangles).toHaveLength(9);
    expect(drawing.triangles.slice(0, 3)).toEqual([0, 0, 30]);
    expect(drawing.texts).toEqual([
      { text: "40", at: [20, 0, 31], x: [1, 0, 0], y: [0, 0, 1], height: 3.5, anchor: "middle" },
      { text: "+0.1", at: [25, 0, 31], x: [1, 0, 0], y: [0, 0, 1], height: 2.5, anchor: "start" },
    ]);
  });

  it("reads how the camera looks from its orientation", () => {
    expect(lookingOf([0, 0, 0, 1])).toEqual({ direction: [0, 0, -1], up: [0, 1, 0] });
    const s = Math.SQRT1_2;
    // A quarter turn about X: the camera looks along +Y with +Z up, as from the front.
    const turned = lookingOf([s, 0, 0, s]);
    expect(turned.direction.map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([0, 1, 0]);
    expect(turned.up.map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([0, 0, 1]);
  });

  it("takes faces and edges of bodies from the selection by their names, the last two", () => {
    const names: EntityNames = {
      faces: ["f1", "f2"],
      edges: ["e1", "e2", "e3"],
      vertices: [],
      bodies: [{ name: "2", feature: 2, firstFace: 1, faceCount: 2, firstEdge: 1, edgeCount: 3 } as EntityNames["bodies"][number]],
    };
    expect(pmiRefsOf([{ kind: "face", id: 2 }, { kind: "feature", id: 2 }, { kind: "edge", id: 3 }] as Parameters<typeof pmiRefsOf>[0], names)).toEqual([
      { type: "face", name: "f2", body: "2" },
      { type: "edge", name: "e3", body: "2" },
    ]);
    expect(pmiRefsOf([{ kind: "face", id: 1 }] as Parameters<typeof pmiRefsOf>[0], null)).toEqual([]);
  });

  it("starts each dimension command with its method and takes the objects it needs", () => {
    expect(defaultMethod("rapid")).toBeNull();
    expect(defaultMethod("linear")).toBe("inferred");
    expect(defaultMethod("radial")).toBe("diameter");
    expect(defaultMethod("ordinate")).toBe("horizontal");
    expect(defaultMethod("angular")).toBe("angular");
    expect(defaultMethod("chamfer")).toBe("chamfer");
    expect(mostRefsOf("arcLength")).toBe(1);
    expect(mostRefsOf("angular")).toBe(2);
    expect(pmiRefsComplete("arcLength", 1)).toBe(true);
    expect(pmiRefsComplete("chamfer", 1)).toBe(false);
    expect(pmiRefsComplete("angular", 2)).toBe(true);
    expect(nextPmiName("angular", ["Angular (1)"])).toBe("Angular (2)");
    expect(nextPmiName("arcLength", [])).toBe("Arc Length (1)");
    expect(nextPmiName("holeCallout", [])).toBe("Hole Callout (1)");
  });

  it("keeps a hole callout with no field of its own, labelled with its first line, and a datum target with its point", () => {
    const callout: LaidPmiAnnotation = {
      type: "holeCallout",
      refs: [{ type: "face", name: "hole:4:1:wall", body: "2" } as LaidPmiAnnotation["refs"][number]],
      plane: { origin: [20, 12.5, 20], normal: [0, 0, 1], xAxis: [1, 0, 0], yAxis: [0, 1, 0] },
      origin: [14, 14],
      views: [],
      allViews: false,
      laid: { kind: "holeCallout", origin: [14, 14], items: [], lines: ["M8 THRU"] },
    };
    const kept = storedOfAnnotation(callout, "Hole Callout (1)", ["Trimetric"], false);
    expect(kept).toEqual({ name: "Hole Callout (1)", type: "holeCallout", refs: callout.refs, plane: { origin: [20, 12.5, 20], normal: [0, 0, 1], xAxis: [1, 0, 0] }, origin: [14, 14], views: ["Trimetric"], allViews: false });
    expect(isPmiAnnotation(kept)).toBe(true);
    expect(pmiLabel({ ...callout, name: "Hole Callout (1)" })).toBe("Hole Callout (1) (M8 THRU)");
    const target: LaidPmiAnnotation = { ...callout, type: "datumTarget", letter: "A", number: 1, target: "point", at: [5, 5, 20], laid: { kind: "datumTarget", origin: [0, 0], items: [] } };
    expect(storedOfAnnotation(target, "Datum Target (1)", ["Trimetric"], false).at).toEqual([5, 5, 20]);
    expect(pmiAnnotationRefsOf("holeCallout", [{ kind: "face", id: 1 }, { kind: "face", id: 2 }] as Parameters<typeof pmiRefsOf>[0], {
      faces: ["f1", "f2"],
      edges: [],
      vertices: [],
      bodies: [{ name: "2", feature: 2, firstFace: 1, faceCount: 2, firstEdge: 1, edgeCount: 0 } as EntityNames["bodies"][number]],
    })).toEqual([{ type: "face", name: "f2", body: "2" }]);
  });

  it("letters datum feature symbols A, B... skipping I, O and Q, then AA", () => {
    expect(nextDatumLetter([])).toBe("A");
    expect(nextDatumLetter(["A", "C"])).toBe("B");
    expect(nextDatumLetter(["A", "B", "C", "D", "E", "F", "G", "H"])).toBe("J");
    expect(nextDatumLetter([..."ABCDEFGHJKLMN"])).toBe("P");
    expect(nextDatumLetter([..."ABCDEFGHJKLMNP"])).toBe("R");
    expect(nextDatumLetter([..."ABCDEFGHJKLMNPRSTUVWXYZ"])).toBe("AA");
    expect(nextPmiName("datumFeature", ["Datum Feature Symbol (1)"])).toBe("Datum Feature Symbol (2)");
  });

  it("takes the faces of the selection for a symbol or a frame, in the order picked", () => {
    const names: EntityNames = {
      faces: ["f1", "f2", "f3"],
      edges: ["e1"],
      vertices: [],
      bodies: [{ name: "2", feature: 2, firstFace: 1, faceCount: 3, firstEdge: 1, edgeCount: 1 } as EntityNames["bodies"][number]],
    };
    expect(pmiFaceRefsOf([{ kind: "face", id: 3 }, { kind: "edge", id: 1 }, { kind: "face", id: 1 }, { kind: "face", id: 2 }] as Parameters<typeof pmiFaceRefsOf>[0], names)).toEqual([
      { type: "face", name: "f3", body: "2" },
      { type: "face", name: "f1", body: "2" },
      { type: "face", name: "f2", body: "2" },
    ]);
  });

  const frame: LaidPmiAnnotation = {
    type: "featureControlFrame",
    refs: [{ type: "face", name: "extrude:2:end" } as LaidPmiAnnotation["refs"][number]],
    plane: { origin: [0, 0, 0], normal: [0, -1, 0], xAxis: [1, 0, 0], yAxis: [0, 0, 1] },
    origin: [10, 32],
    characteristic: "position",
    zone: "diameter",
    tolerance: "0.05",
    material: "M",
    datums: [{ letter: "A" }, { letter: "B", modifier: "L" }],
    views: [],
    allViews: false,
    alternate: 0,
    planes: [],
    laid: {
      kind: "featureControlFrame",
      origin: [10, 32],
      items: [
        { kind: "line", layer: "annotation", width: 0.25, points: [[0, 20], [10, 32]], closed: false },
        { kind: "polyline", layer: "annotation", width: 0.25, points: [[10, 28], [30, 28], [30, 36]], closed: true },
        { kind: "arrow", layer: "annotation", width: 0.25, points: [[0, 20], [1, 23], [-1, 23]], closed: true },
        { kind: "arc", layer: "annotation", width: 0.25, center: [20, 32], radius: 1, minor: 1, rotation: 0, startAngle: 0, endAngle: 360 },
        { kind: "text", layer: "annotation", text: "A", at: [25, 30], height: 3.5, fontSize: 5, angle: 90, anchor: "end" },
      ],
    },
  };

  it("draws a symbol or a frame from its display items, on its plane", () => {
    const drawing = emptyPmiDrawing();
    drawPmi(frame, drawing);
    // The leader, the three sides of the closed polyline, the circle in 36 segments of 10 degrees.
    expect(drawing.lines.length / 6).toBe(1 + 3 + 36);
    expect(drawing.lines.slice(0, 6)).toEqual([0, 0, 20, 10, 0, 32]);
    expect(drawing.triangles).toEqual([0, 0, 20, 1, 0, 23, -1, 0, 23]);
    expect(drawing.texts).toHaveLength(1);
    const text = drawing.texts[0]!;
    expect(text.anchor).toBe("end");
    expect(text.at).toEqual([25, 0, 30]);
    expect(text.x.map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([0, 0, 1]);
  });

  it("keeps a symbol or a frame with its fields, and labels it with what it reads", () => {
    const kept = storedOfAnnotation(frame, "Feature Control Frame (1)", ["Trimetric"], false);
    expect(kept).toEqual({
      name: "Feature Control Frame (1)",
      type: "featureControlFrame",
      refs: frame.refs,
      plane: { origin: [0, 0, 0], normal: [0, -1, 0], xAxis: [1, 0, 0] },
      origin: [10, 32],
      characteristic: "position",
      zone: "diameter",
      tolerance: "0.05",
      material: "M",
      datums: [{ letter: "A" }, { letter: "B", modifier: "L" }],
      views: ["Trimetric"],
      allViews: false,
    });
    expect(isPmiAnnotation(kept)).toBe(true);
    expect(isPmiAnnotation(laid)).toBe(false);
    expect(annotationText(kept)).toBe("Position Ø0.05 M | A | B L");
    const symbol = storedOfAnnotation({ ...frame, type: "datumFeature", letter: "C", dimension: "Linear (1)", refs: [] }, "Datum Feature Symbol (1)", ["Top"], true);
    expect(symbol).toEqual({ name: "Datum Feature Symbol (1)", type: "datumFeature", refs: [], dimension: "Linear (1)", plane: kept.plane, origin: [10, 32], letter: "C", views: ["Top"], allViews: true });
    expect(pmiLabel({ ...frame, type: "datumFeature", letter: "C", name: "Datum Feature Symbol (1)" })).toBe("Datum Feature Symbol (1) (C)");
    const rows = storedOfAnnotation({ ...frame, cz: true, segments: [{ characteristic: "flatness", tolerance: "0.02" }], around: "allAround" }, "Feature Control Frame (2)", ["Top"], false);
    expect(rows.cz).toBe(true);
    expect(rows.segments).toEqual([{ characteristic: "flatness", tolerance: "0.02" }]);
    expect(rows.around).toBe("allAround");
    const target = storedOfAnnotation({ ...frame, type: "datumTarget", letter: "A", number: 2, target: "area", area: "circle", width: "10" }, "Datum Target (1)", ["Top"], false);
    expect(target.characteristic).toBeUndefined();
    expect([target.letter, target.number, target.target, target.width]).toEqual(["A", 2, "area", "10"]);
    expect(annotationText(target)).toBe("A2");
  });

  it("draws a retained PMI in its own colour, with the value it last measured, unless selected or preselected", () => {
    expect(pmiLook(false, false, true)).toBe("retained");
    expect(pmiLook(false, true, true)).toBe("preselected");
    expect(pmiLook(true, true, true)).toBe("selected");
    expect(pmiLook(false, false, false)).toBe("normal");
    expect(pmiLabel({ ...laid, name: "Linear (1)", retained: "the face extrude:2:end is not found" })).toBe("Linear (1) (40)");
  });

  it("takes a point of the model into the plane of a PMI, as the cursor places it", () => {
    expect(onPlaneOf(laid.plane, [25, 3, 32])).toEqual([25, 12]);
    const shown = shownOf("Linear (1)", laid, "preselected");
    expect(shown.normal).toEqual([0, -1, 0]);
    expect(shown.look).toBe("preselected");
    expect(shown.drawing.texts.length).toBeGreaterThan(0);
  });

  it("keeps a note and a surface finish symbol with their own fields, and labels them with what they read", () => {
    const note = storedOfAnnotation({ ...frame, type: "note", text: "DEBURR\nBREAK EDGES", screen: true, refs: [] }, "Note (1)", ["Top"], false);
    expect(note).toEqual({ name: "Note (1)", type: "note", refs: [], plane: { origin: [0, 0, 0], normal: [0, -1, 0], xAxis: [1, 0, 0] }, origin: [10, 32], text: "DEBURR\nBREAK EDGES", screen: true, views: ["Top"], allViews: false });
    expect(isPmiAnnotation(note)).toBe(true);
    expect(annotationText(note)).toBe("DEBURR ...");
    expect(annotationText({ ...note, text: "DEBURR" })).toBe("DEBURR");
    const finish = storedOfAnnotation({ ...frame, type: "surfaceFinish", symbol: "removal", ra: "1.6", lay: "parallel", standing: true }, "Surface Finish Symbol (1)", ["Top"], false);
    expect(finish).toMatchObject({ type: "surfaceFinish", symbol: "removal", ra: "1.6", lay: "parallel", standing: true });
    expect(finish).not.toHaveProperty("characteristic");
    expect(pmiLabel({ ...frame, type: "surfaceFinish", symbol: "removal", ra: "1.6", name: "Surface Finish Symbol (1)" })).toBe("Surface Finish Symbol (1) (Ra 1.6)");
    expect(annotationText({ ...finish, ra: undefined, symbol: "noRemoval" })).toBe("Removal Prohibited");
    expect(nextPmiName("note", ["Note (1)"])).toBe("Note (2)");
  });

  it("associates a note with faces and edges, the other annotations with faces", () => {
    const names = { faces: ["f1"], edges: ["e1"], bodies: [{ name: "Body", firstFace: 1, faceCount: 1, firstEdge: 1, edgeCount: 1 }] } as unknown as EntityNames;
    const selection = [
      { kind: "edge", id: 1 },
      { kind: "face", id: 1 },
    ] as Parameters<typeof pmiAnnotationRefsOf>[1];
    expect(pmiAnnotationRefsOf("note", selection, names).map((ref) => ref.type)).toEqual(["edge", "face"]);
    expect(pmiAnnotationRefsOf("surfaceFinish", selection, names).map((ref) => ref.type)).toEqual(["face"]);
  });

  it("turns the plane of a note Parallel to Screen to face the view about its pivot, which stays where it is", () => {
    const plane = { origin: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3, xAxis: [1, 0, 0] as Vec3, yAxis: [0, 1, 0] as Vec3 };
    // Seen from the front: right +X, up +Z, towards the viewer -Y.
    const faced = facingPlane(plane, [10, 5], [1, 0, 0], [0, 0, 1]);
    expect(faced.normal.map((v) => v + 0)).toEqual([0, -1, 0]);
    expect(faced.xAxis).toEqual([1, 0, 0]);
    expect(faced.yAxis).toEqual([0, 0, 1]);
    // The pivot, (10, 5) of the plane, is the same point of the model on both planes.
    expect(onPlaneOf(faced, [10, 5, 0]).map((v) => v + 0)).toEqual([10, 5]);
    const shown = shownOf("Note (1)", { plane, laid: { kind: "note", origin: [10, 5], items: [], pivot: [10, 5] } }, "normal");
    expect(shown.screen).toEqual({ pivot: [10, 5, 0], x: [1, 0, 0], y: [0, 1, 0] });
    expect(shownOf("Note (1)", { plane, laid: { kind: "note", origin: [10, 5], items: [] } }, "normal").screen).toBeUndefined();
  });
});
