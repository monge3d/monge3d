// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DrawingCurve, FrameItem, Vec2 } from "../engine/types";
import { acrossHinge, canCopyView, copyOrigin, moveCopyTargets, auxiliaryOrientation, sideOfDirection, snappedDirection, constrainedDrag, curveElement, isApart, otherSheets, sheetDropPlace, sheetStep, dashArray, fitBox, inferSide, laidCurve, lineWeights, movingViews, originForCentre, parseScale, projectedOrientation, scaleLabel, sheetFileName, drawingFileName, previewFrame, frameElement, inTitleBlock, screenPixels, screenStroke, dashUnit, titleBlockChanges, sideOrigin, viewNodeLabel, zoomedBox } from "./sheet";

const source = { type: "edge" as const, name: "e", body: "b" };

describe("sheet frame", () => {
  it("previews a template with the ISO frame and the 180 x 60 title block in the lower right corner", () => {
    const frame = previewFrame(420, 297);
    expect(frame.border).toEqual({ x: 10, y: 10, width: 400, height: 277 });
    expect(frame.titleBlock).toEqual({ x: 230, y: 10, width: 180, height: 60 });
    expect(inTitleBlock([300, 40], 420)).toBe(true);
    expect(inTitleBlock([200, 40], 420)).toBe(false);
  });
  it("draws the items of the engine's frame in SVG coordinates", () => {
    expect(frameElement({ kind: "line", layer: "BORDER", width: 0.7, points: [[210, 5], [210, 15]], closed: false }, 297)).toEqual({ tag: "line", attrs: { x1: 210, y1: 292, x2: 210, y2: 282, strokeWidth: 0.7 } });
    expect(frameElement({ kind: "polyline", layer: "BORDER", width: 0.7, points: [[20, 10], [410, 10], [410, 287]], closed: true }, 297).attrs.d).toBe("M20 287 L410 287 L410 10 Z");
    const text = frameElement({ kind: "text", layer: "TEXT", text: "A", at: [17.5, 268.5], height: 3.5, fontSize: 4.7313, angle: 0, anchor: "middle" }, 297);
    expect(text.text).toBe("A");
    expect(text.attrs).toMatchObject({ x: 17.5, y: 28.5, fontSize: 4.7313, textAnchor: "middle" });
    expect(frameElement({ kind: "arc", layer: "BORDER", width: 0.35, center: [1, 2], radius: 3.5, minor: 3.5, rotation: 0, startAngle: 0, endAngle: 360 }, 10)).toEqual({ tag: "circle", attrs: { cx: 1, cy: 8, r: 3.5, strokeWidth: 0.35 } });
    expect(frameElement({ kind: "fill", layer: "BORDER", width: 0, points: [[0, 0], [10, 0], [10, 5]], closed: true }, 10).attrs.points).toBe("0,10 10,10 10,5");
  });
});

describe("Populate Title Block", () => {
  const field = (key: string, value: string, origin: "model" | "typed", editable = true) => ({ key, label: key, value, origin, default: origin, editable });
  it("sends only what changed, an emptied model field going back to the model", () => {
    const fields = [field("title", "holed", "model"), field("revision", "", "typed"), field("scale", "1:2", "model", false), field("creator", "A", "typed")];
    expect(titleBlockChanges(fields, { title: "holed", revision: "B", creator: "A" })).toEqual({ revision: "B" });
    expect(titleBlockChanges(fields, { title: "", revision: "", creator: "" })).toEqual({ title: null, creator: "" });
    expect(titleBlockChanges(fields, { scale: "1:5" } as Record<string, string>)).toEqual({});
  });
});

describe("line weights", () => {
  it("is 0.5 and 0.25 up to A3, 0.7 and 0.35 from A2, whatever the orientation", () => {
    expect(lineWeights(297, 210)).toEqual({ thick: 0.5, thin: 0.25 });
    expect(lineWeights(420, 297)).toEqual({ thick: 0.5, thin: 0.25 });
    expect(lineWeights(594, 420)).toEqual({ thick: 0.7, thin: 0.35 });
    expect(lineWeights(420, 594)).toEqual({ thick: 0.7, thin: 0.35 });
  });
  it("dashes hidden lines 12 by 3 line widths", () => {
    expect(dashArray(0.25)).toBe("3 0.75");
  });
});

describe("curves as SVG", () => {
  it("turns y down from the top of the sheet", () => {
    const line: DrawingCurve = { type: "line", start: [10, 20], end: [30, 20], length: 20, source };
    expect(curveElement(line, 100)).toEqual({ tag: "line", attrs: { x1: 10, y1: 80, x2: 30, y2: 80 } });
  });
  it("draws a whole circle as a circle and an arc counterclockwise with its large arc flag", () => {
    const circle: DrawingCurve = { type: "circle", center: [50, 50], radius: 5, startAngle: 0, endAngle: 360, start: [55, 50], end: [55, 50], length: 31.4, source };
    expect(curveElement(circle, 100)).toEqual({ tag: "circle", attrs: { cx: 50, cy: 50, r: 5 } });
    const quarter: DrawingCurve = { ...circle, startAngle: 0, endAngle: 90, end: [50, 55] };
    expect(curveElement(quarter, 100).attrs.d).toBe("M55 50 A5 5 0 0 0 50 45");
    const most: DrawingCurve = { ...circle, startAngle: 0, endAngle: 270, end: [50, 45] };
    expect(curveElement(most, 100).attrs.d).toBe("M55 50 A5 5 0 1 0 50 55");
  });
  it("turns an ellipse the other way once y is down", () => {
    const ellipse: DrawingCurve = { type: "ellipse", center: [10, 10], majorRadius: 4, minorRadius: 2, rotation: 30, startAngle: 0, endAngle: 360, start: [0, 0], end: [0, 0], length: 1, source };
    expect(curveElement(ellipse, 20)).toEqual({ tag: "ellipse", attrs: { cx: 10, cy: 10, rx: 4, ry: 2, transform: "rotate(-30 10 10)" } });
    expect(curveElement({ ...ellipse, endAngle: 90, start: [1, 2], end: [3, 4] }, 20).attrs.d).toBe("M1 18 A4 2 -30 0 0 3 16");
  });
  it("draws a polyline as a path through its points", () => {
    const polyline: DrawingCurve = { type: "polyline", points: [[0, 0], [1, 1], [2, 0]], start: [0, 0], end: [2, 0], length: 3, source };
    expect(curveElement(polyline, 10).attrs.d).toBe("M0 10 L1 9 L2 10");
  });
  it("lays a projection at full scale on the sheet", () => {
    const circle: DrawingCurve = { type: "circle", center: [10, 0], radius: 5, startAngle: 0, endAngle: 360, start: [15, 0], end: [15, 0], length: 10, source };
    const laid = laidCurve(circle, 0.5, [100, 50]);
    expect(laid).toMatchObject({ center: [105, 50], radius: 2.5, start: [107.5, 50], length: 5 });
  });
});

describe("projected views", () => {
  it("infers the side from the axis the cursor is furthest along", () => {
    expect(inferSide([100, 100], [180, 120])).toEqual({ side: "right", distance: 80 });
    expect(inferSide([100, 100], [90, 20])).toEqual({ side: "below", distance: 80 });
    expect(inferSide([100, 100], [40, 110])).toEqual({ side: "left", distance: 60 });
    expect(sideOrigin([100, 100], "above", 30)).toEqual([100, 130]);
  });
  it("orients them by the projection angle (ISO 5456-2), from a front view", () => {
    const front = { right: [1, 0, 0] as [number, number, number], up: [0, 0, 1] as [number, number, number] };
    // First angle: the view from the left on the right, the view from above below.
    expect(projectedOrientation(front, "right", "first")).toEqual({ direction: [1, 0, 0], up: [0, 0, 1] });
    expect(projectedOrientation(front, "below", "first")).toEqual({ direction: [-0, -0, -1], up: [0, 1, 0] });
    // Third angle: the view from the right on the right, the view from above above.
    expect(projectedOrientation(front, "right", "third")).toEqual({ direction: [-1, -0, -0], up: [0, 0, 1] });
    expect(projectedOrientation(front, "above", "third")).toEqual({ direction: [-0, -0, -1], up: [0, 1, 0] });
  });
  it("drags a projected view along its axis only, and its children with any view", () => {
    expect(constrainedDrag({ type: "projected", side: "right" }, [5, 7])).toEqual([5, 0]);
    expect(constrainedDrag({ type: "projected", side: "below" }, [5, 7])).toEqual([0, 7]);
    expect(constrainedDrag({ type: "base" }, [5, 7])).toEqual([5, 7]);
    const views = [{ id: 1 }, { id: 2, parent: 1 }, { id: 3, parent: 2 }, { id: 4 }];
    expect([...movingViews(views, 1)].sort()).toEqual([1, 2, 3]);
    expect([...movingViews(views, 2)].sort()).toEqual([2, 3]);
  });
  it("drags a section view along its axis as a projected view; a detail view stays where it was put when its parent moves", () => {
    expect(constrainedDrag({ type: "section", side: "left" }, [5, 7])).toEqual([5, 0]);
    expect(constrainedDrag({ type: "detail" }, [5, 7])).toEqual([5, 7]);
    const views = [{ id: 1, type: "base" as const }, { id: 2, parent: 1, type: "section" as const }, { id: 3, parent: 1, type: "detail" as const }, { id: 4, parent: 2, type: "detail" as const }];
    expect([...movingViews(views, 1)].sort()).toEqual([1, 2]);
  });
  it("centres a view on the point clicked", () => {
    expect(originForCentre([200, 150], { min: [-10, 0], max: [30, 20] }, 2)).toEqual([180, 130]);
  });
});

describe("scales, zoom and names", () => {
  it("reads and writes ratios", () => {
    expect(parseScale("1:2")).toBe(0.5);
    expect(parseScale("2")).toBe(2);
    expect(parseScale("0:1")).toBeNull();
    expect(parseScale("a")).toBeNull();
    expect(scaleLabel(0.5)).toBe("1:2");
    expect(scaleLabel(5)).toBe("5:1");
    expect(scaleLabel(0.4)).toBe("1:2.5");
  });
  it("zooms about the cursor and fits the sheet with a margin", () => {
    const box = { x: 0, y: 0, width: 100, height: 50 };
    expect(zoomedBox(box, [50, 25], 0.5)).toEqual({ x: 25, y: 12.5, width: 50, height: 25 });
    expect(zoomedBox(box, [0, 0], 2)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
    const fit = fitBox(420, 297);
    expect(fit.x).toBeCloseTo(-16.8);
    expect(fit.width).toBeCloseTo(453.6);
  });
  it("names view nodes as Part Navigator does", () => {
    expect(viewNodeLabel({ type: "base", name: "FRONT@1" })).toBe('Imported "FRONT@1"');
    expect(viewNodeLabel({ type: "projected", name: "ORTHO@2" })).toBe('Projected "ORTHO@2"');
    expect(viewNodeLabel({ type: "section", name: "SECTION@3" })).toBe('Section "SECTION@3"');
    expect(viewNodeLabel({ type: "detail", name: "DETAIL@4" })).toBe('Detail "DETAIL@4"');
  });
});

describe("dashed items", () => {
  it("draw a chain as ISO 128-2 type 04.1 and a dashed line as type 02.1, from the width of the item", () => {
    const chain = frameElement({ kind: "polyline", layer: "SECTION", width: 0.25, points: [[0, 0], [10, 0], [10, 5]], closed: false, dash: "chain" }, 100);
    expect(chain.attrs.strokeDasharray).toBe("6 0.75 0.125 0.75");
    const dashed = frameElement({ kind: "line", layer: "HIDDEN", width: 0.25, points: [[0, 0], [10, 0]], closed: false, dash: "dashed" }, 100);
    expect(dashed.attrs.strokeDasharray).toBe(dashArray(0.25));
    expect(frameElement({ kind: "line", layer: "HATCH", width: 0.25, points: [[0, 0], [10, 0]], closed: false }, 100).attrs.strokeDasharray).toBeUndefined();
  });
});

describe("widths on screen", () => {
  it("take a number of pixels per ISO width, whatever the zoom, thin, medium and thick apart", () => {
    expect([0.18, 0.25, 0.35, 0.5, 0.7].map(screenPixels)).toEqual([1, 1, 1.25, 2, 2.5]);
    expect(screenStroke(0.5, 0.4)).toBeCloseTo(0.8);
    expect(screenStroke(0.5, 0.05)).toBeCloseTo(0.1);
    // Off screen, the physical width.
    expect(screenStroke(0.35, 0)).toBe(0.35);
  });
  it("leave the dashes of an item in sheet millimetres, from its physical width, its gaps never under 3 pixels", () => {
    const item: FrameItem = { kind: "line", layer: "HIDDEN", width: 0.25, points: [[0, 0], [10, 0]], closed: false, dash: "dashed" };
    // Zoomed in, 0.05 mm a pixel: the ISO pattern of the physical width.
    expect(frameElement(item, 100, false, 0.05).attrs.strokeDasharray).toBe(dashArray(0.25));
    // A large sheet fitted, 0.5 mm a pixel: a gap of 3 pixels, 1.5 mm.
    const dashed = frameElement(item, 100, false, 0.5);
    expect(dashed.attrs.strokeWidth).toBeCloseTo(0.5);
    expect(dashed.attrs.strokeDasharray).toBe(dashArray(0.5));
    expect(dashUnit(0.25, 0.5)).toBe(0.5);
    expect(dashUnit(0.25, 0)).toBe(0.25);
    expect(frameElement({ kind: "fill", layer: "BORDER", width: 0, points: [[0, 0], [10, 0], [10, 5]], closed: true }, 10, false, 0.5).attrs.strokeWidth).toBeUndefined();
  });
});

describe("sheetFileName", () => {
  it("names the export after the drawing and the sheet, cleaned for a file system", () => {
    expect(sheetFileName("model1_dwg", "Sheet 1", "pdf")).toBe("model1_dwg_Sheet_1.pdf");
    expect(sheetFileName("bracket_dwg.mprt", "", "dxf")).toBe("bracket_dwg_Sheet1.dxf");
    expect(drawingFileName("bracket dwg.mprt", "pdf")).toBe("bracket_dwg.pdf");
    expect(sheetFileName("", "A\u0007/B:*", "svg")).toBe("drawing_A_B.svg");
  });
});

describe("auxiliary views", () => {
  const close = (actual: readonly number[], expected: readonly number[]) => actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 12));
  const top = { right: [1, 0, 0] as [number, number, number], up: [0, 1, 0] as [number, number, number] };

  it("turns the parent about the hinge line, the orthographic views as the special case", () => {
    const right = auxiliaryOrientation(top, [1, 0], "first");
    const orthographic = projectedOrientation(top, "right", "first");
    close(right.direction, orthographic.direction);
    close(right.up, orthographic.up);
    // Along the diagonal of the top view, first angle: seen from down and to the right, level.
    const r = Math.SQRT1_2;
    const oblique = auxiliaryOrientation(top, [-r, r], "first");
    close(oblique.direction, [-r, r, 0]);
    expect(oblique.up[2]).toBeCloseTo(r, 12);
    // Reversed: seen from the other side, the hinge part of up kept, so the hinge keeps its slope.
    const reversed = auxiliaryOrientation(top, [-r, r], "first", true);
    close(reversed.direction, [r, -r, 0]);
    close([reversed.up[0] + oblique.up[0], reversed.up[1] + oblique.up[1], reversed.up[2] + oblique.up[2]], [2 * oblique.up[0], 2 * oblique.up[1], 0]);
  });

  it("snaps an inferred hinge to 45 degree steps and puts a defined one across towards the cursor", () => {
    close(snappedDirection([0, 0], [10, 8])!, [Math.SQRT1_2, Math.SQRT1_2]);
    close(snappedDirection([0, 0], [10, 1])!, [1, 0]);
    expect(snappedDirection([3, 3], [3, 3])).toBeNull();
    close(acrossHinge([1, 1], [0, 0], [-5, 1])!, [-Math.SQRT1_2, Math.SQRT1_2]);
    expect(acrossHinge([1, 1], [0, 0], [2, 2])).toBeNull();
    expect(sideOfDirection([0, -1])).toBe("below");
    expect(sideOfDirection([-1, 0])).toBe("left");
  });

  it("drags an auxiliary view along its direction only", () => {
    close(constrainedDrag({ type: "projected", direction: [0.6, 0.8] }, [5, 0]), [1.8, 2.4]);
    expect(viewNodeLabel({ type: "projected", name: "ORTHO@3", direction: [0.6, 0.8] })).toBe('Auxiliary "ORTHO@3"');
    expect(viewNodeLabel({ type: "section", name: "SECTION@4", line: { method: "pointToPoint", points: [] } })).toBe('Point to Point Section "SECTION@4"');
  });
});

describe("views moved between sheets and sheets reordered", () => {
  it("a projected or section view with an origin of its own is apart from its parent and moves freely, alone", () => {
    expect(isApart({ type: "projected", origin: [1, 2] })).toBe(true);
    expect(isApart({ type: "section", origin: [1, 2] })).toBe(true);
    expect(isApart({ type: "projected" })).toBe(false);
    expect(isApart({ type: "base", origin: [1, 2] })).toBe(false);
    expect(constrainedDrag({ type: "projected", side: "right", origin: [0, 0] }, [5, 7])).toEqual([5, 7]);
    const views = [
      { id: 1, type: "base" as const },
      { id: 2, type: "projected" as const, parent: 1, origin: [10, 10] as [number, number] },
      { id: 3, type: "projected" as const, parent: 2 },
      { id: 4, type: "section" as const, parent: 1 },
    ];
    expect([...movingViews(views, 1)].sort()).toEqual([1, 4]);
    expect([...movingViews(views, 2)].sort()).toEqual([2, 3]);
  });

  it("Move Up and Move Down stop at either end; a sheet dropped on another takes its place", () => {
    const sheets = [{ id: 1 }, { id: 4 }, { id: 2 }];
    expect(sheetStep(sheets, 4, -1)).toBe(0);
    expect(sheetStep(sheets, 4, 1)).toBe(2);
    expect(sheetStep(sheets, 1, -1)).toBeNull();
    expect(sheetStep(sheets, 2, 1)).toBeNull();
    expect(sheetStep(sheets, 9, 1)).toBeNull();
    expect(sheetDropPlace(sheets, 2, 1)).toBe(0);
    expect(sheetDropPlace(sheets, 1, 2)).toBe(2);
    expect(sheetDropPlace(sheets, 4, 4)).toBeNull();
    expect(sheetDropPlace(sheets, 9, 1)).toBeNull();
    expect(otherSheets(sheets, { sheet: 4 }).map((sheet) => sheet.id)).toEqual([1, 2]);
  });

  it("offers any sheet for a copy and another for a move, copies base and projected views only, and puts a copy on its own sheet beside the view", () => {
    const sheets = [{ id: 1 }, { id: 4 }, { id: 2 }];
    expect(moveCopyTargets(sheets, { sheet: 4 }, false).map((sheet) => sheet.id)).toEqual([1, 2]);
    expect(moveCopyTargets(sheets, { sheet: 4 }, true).map((sheet) => sheet.id)).toEqual([1, 4, 2]);
    expect(["base", "projected", "section", "detail"].map((type) => canCopyView({ type: type as "base" }))).toEqual([true, true, false, false]);
    const laid = { origin: [100, 150] as [number, number], bounds: { min: [50, 120] as [number, number], max: [150, 180] as [number, number] } };
    const a3 = { width: 420, height: 297 };
    expect(copyOrigin(laid, [100, 150], true, a3)).toEqual([220, 150]);
    expect(copyOrigin(laid, [100, 150], false, a3)).toBeUndefined();
    // Curves not laid out (another sheet shown, or not yet fetched): a fixed offset from the frame's origin.
    expect(copyOrigin(undefined, [100, 150], true, a3)).toEqual([180, 150]);
    // Kept within the frame of the sheet.
    expect(copyOrigin(undefined, [380, 300], true, a3)).toEqual([410, 287]);
    expect(copyOrigin({ ...laid, origin: [300, 5] }, [300, 5], true, a3)).toEqual([410, 10]);
  });
});

describe("coloured and ringed fills", () => {
  it("fills several loops by the even-odd rule, in their colour unless drawn plain", () => {
    const fill = { kind: "fill" as const, layer: "HATCH", width: 0, points: [[0, 0], [10, 0], [10, 10], [0, 10], [4, 4], [6, 4], [6, 6]] as Vec2[], closed: true, color: "#ff0000", rings: [4] };
    const element = frameElement(fill, 10);
    expect(element.tag).toBe("path");
    expect(element.attrs).toMatchObject({ d: "M0 10 L10 10 L10 0 L0 0 Z M4 6 L6 6 L6 4 Z", fill: "#ff0000", fillRule: "evenodd" });
    expect(frameElement(fill, 10, true).attrs.fill).toBe("currentColor");
    expect(frameElement({ kind: "line", layer: "HATCH", width: 0.25, points: [[0, 0], [1, 1]], closed: false, color: "#00ff00" }, 10).attrs.stroke).toBe("#00ff00");
  });
});
