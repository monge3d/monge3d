// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DrawingCurve } from "../../engine/types";
import type { CurvePick } from "../dimension";
import { annotationLabel, annotationRequest, defaultFields, editCommand, fieldsFor, hatchLabel, hatchRequest, movable, rowToSend, rowsProblem, singleRows, takesLeader, toleranceForm, toleranceFrom, toleranceInputs, type AnnotationCommand } from "./annotation";

const edge = { type: "edge", name: "E1", body: "B" } as const;
const line: DrawingCurve = { type: "line", start: [0, 0], end: [10, 0], length: 10, source: edge };
const pick = (view: number): CurvePick => ({ view, curve: line, snap: null, at: [4.12345, 0.2] });

function command(patch: Partial<AnnotationCommand> = {}): AnnotationCommand {
  return { kind: "annotation", annotation: "note", id: null, fields: { text: "THRU", height: 3.5 }, arrow: "arrow", stub: true, leaders: [], references: [], at: null, preview: null, error: "", ...patch };
}

describe("tolerance forms", () => {
  it("reads each type with the values it takes", () => {
    expect(toleranceFrom({ ...toleranceForm(undefined), type: "none" })).toBeNull();
    expect(toleranceFrom({ ...toleranceForm(undefined), type: "bilateral", upper: "0.1", lower: "-0,05" })).toEqual({ type: "bilateral", upper: 0.1, lower: -0.05 });
    expect(toleranceFrom({ ...toleranceForm(undefined), type: "unilateralMinus", lower: "0.2" })).toEqual({ type: "unilateralMinus", lower: -0.2 });
    expect(toleranceFrom({ ...toleranceForm(undefined), type: "fit", fit: " g6 ", fitDisplay: "classDeviations", precision: "3" })).toEqual({ type: "fit", fit: "g6", fitDisplay: "classDeviations", precision: 3 });
    expect(toleranceFrom({ ...toleranceForm(undefined), type: "basic", upper: "1" })).toEqual({ type: "basic" });
    expect(toleranceFrom({ ...toleranceForm(undefined), type: "equalBilateral", upper: "" })).toEqual({ error: "The upper deviation is a number of millimetres" });
    expect(toleranceFrom({ ...toleranceForm(undefined), type: "fit", fit: "" })).toEqual({ error: "Type the ISO 286 class, such as H7 or g6" });
    expect(toleranceFrom({ ...toleranceForm(undefined), type: "equalBilateral", upper: "0.1", precision: "9" })).toEqual({ error: "The precision of a tolerance is 0 to 6 decimals" });
  });

  it("round-trips what a dimension keeps", () => {
    const form = toleranceForm({ type: "limitsTwoLines", upper: 0.2, lower: -0.1, precision: 2 });
    expect(form).toMatchObject({ type: "limitsTwoLines", upper: "0.2", lower: "-0.1", precision: "2" });
    expect(toleranceFrom(form)).toEqual({ type: "limitsTwoLines", upper: 0.2, lower: -0.1, precision: 2 });
    expect(toleranceInputs("reference")).toEqual({ upper: false, lower: false, fit: false, precision: false });
  });
});

describe("annotation requests", () => {
  it("places in the view of the leaders, else the view under the cursor, else on the sheet", () => {
    const withLeader = annotationRequest(command({ leaders: [{ pick: pick(3), leader: { reference: { source: edge }, at: [4.123, 0.2] } }] }), [50.12345, 60], 1, 7);
    expect(withLeader).toMatchObject({ kind: "note", view: 3, origin: [50.123, 60], text: "THRU", leaders: [{ at: [4.123, 0.2] }] });
    expect(annotationRequest(command(), [1, 2], 1, 7)).toMatchObject({ view: 7 });
    expect(annotationRequest(command(), [1, 2], 1, null)).toMatchObject({ sheet: 1 });
    expect(annotationRequest(command({ arrow: "dot", stub: false }), [1, 2], 1, null)).toMatchObject({ arrow: "dot", stub: false });
    const twoViews = command({ leaders: [{ pick: pick(3), leader: { point: [0, 0] } }, { pick: pick(4), leader: { point: [0, 0] } }] });
    expect(annotationRequest(twoViews, [0, 0], 1, null)).toBe("The leaders of one annotation end in one view");
  });

  it("sends only the fields of a kind, empty ones left out or taken away in an update", () => {
    expect(fieldsFor("surfaceFinish", { symbol: "removal", ra: " 3.2 ", process: "", text: "x" }, false)).toEqual({ symbol: "removal", ra: "3.2" });
    expect(fieldsFor("surfaceFinish", { symbol: "basic", ra: "" }, true)).toMatchObject({ symbol: "basic", ra: null, lay: null });
    expect(fieldsFor("weld", { symbol: "fillet", side: "both", size: "a5", otherSymbol: "singleV", otherSize: " a4 " }, false)).toEqual({ symbol: "fillet", side: "both", size: "a5", otherSymbol: "singleV", otherSize: "a4" });
    expect(fieldsFor("weld", { symbol: "fillet", side: "arrow", otherSymbol: "singleV" }, false)).toEqual({ symbol: "fillet", side: "arrow" });
    expect(fieldsFor("featureControlFrame", { characteristic: "position", tolerance: "0.05", datums: [{ letter: "a" }, { letter: "" }, { letter: "B", modifier: "M" }] }, false)).toMatchObject({ datums: [{ letter: "A" }, { letter: "B", modifier: "M" }] });
    expect(fieldsFor("featureControlFrame", { characteristic: "flatness", tolerance: "0.05", datums: [{ letter: "A" }] }, false).datums).toEqual([]);
  });

  it("takes leaders as each kind does", () => {
    expect(takesLeader(command())).toBe(true);
    expect(takesLeader(command({ annotation: "datumFeature", leaders: [] }))).toBe(true);
    expect(takesLeader(command({ annotation: "datumFeature", leaders: [{ pick: null, leader: { point: [0, 0] } }] }))).toBe(false);
    expect(takesLeader(command({ annotation: "centerMark" }))).toBe(false);
  });

  it("names annotations in the Part Navigator, opens one to edit, and knows which ones drag", () => {
    expect(annotationLabel({ kind: "note", text: "NOTES\nmore" })).toBe('Note "NOTES"');
    expect(annotationLabel({ kind: "featureControlFrame", characteristic: "position", tolerance: "0.05", datums: [{ letter: "A" }, { letter: "B" }] })).toBe("Feature Control Frame (Position 0.05 A B)");
    expect(annotationLabel({ kind: "weld", symbol: "fillet" })).toBe("Weld Symbol (Fillet)");
    const edit = editCommand({ id: 4, kind: "datumFeature", letter: "B", filled: false, sheet: 1, state: "upToDate", leaders: [], box: [0, 0, 1, 1], items: [], arrow: "dot" });
    expect(edit).toMatchObject({ id: 4, annotation: "datumFeature", fields: { letter: "B", filled: false }, arrow: "dot", stub: true });
    expect(movable({ kind: "note" })).toBe(true);
    expect(movable({ kind: "featureControlFrame", attachedTo: 2 })).toBe(false);
    expect(movable({ kind: "centerMark" })).toBe(false);
    expect(defaultFields("weld")).toMatchObject({ symbol: "fillet", side: "arrow" });
  });
});

describe("rows of a feature control frame", () => {
  it("holds back an empty row, gives rows their characteristic back out of composite, and sends a row as the engine takes it", () => {
    expect(rowsProblem({ segments: [{ tolerance: "0.1" }, { tolerance: " " }] })).toBe("Type the tolerance of row 3, or remove the row");
    expect(rowsProblem({ segments: [{ tolerance: "0.1" }] })).toBeNull();
    expect(singleRows({ characteristic: "position", segments: [{ tolerance: "0.1" }, { characteristic: "flatness", tolerance: "0.05" }] }).map((row) => row.characteristic)).toEqual(["position", "flatness"]);
    expect(rowToSend({ characteristic: "flatness", tolerance: " 0.05 ", cz: false, datums: [{ letter: "A" }] }, false)).toEqual({ characteristic: "flatness", tolerance: "0.05" });
    expect(rowToSend({ characteristic: "position", tolerance: "0.1", datums: [{ letter: "a" }, { letter: "" }] }, true)).toEqual({ tolerance: "0.1", datums: [{ letter: "A" }] });
  });
});

describe("crosshatch and area fill", () => {
  const hatch = (patch: Partial<AnnotationCommand> = {}): AnnotationCommand => command({ annotation: "crosshatch", fields: defaultFields("crosshatch"), hatchMode: "point", ...patch });

  it("makes a request about the point clicked in the view under the cursor, or inside the curves picked in one view", () => {
    expect(hatchRequest(hatch(), [10.12345, 20], 3)).toEqual({ kind: "crosshatch", view: 3, boundary: { point: [10.123, 20] }, pattern: "general", distance: 3, angle: 45, islands: true });
    expect(hatchRequest(hatch(), [10, 20], null)).toBe("Click inside a region of a view");
    expect(hatchRequest(hatch({ hatchMode: "curves" }), null, null)).toBe("Select the curves around the region");
    expect(hatchRequest(hatch({ hatchMode: "curves", references: [pick(2), pick(3)] }), null, null)).toBe("The boundary curves are in one view");
    const fill = hatchRequest(hatch({ annotation: "areaFill", fields: { ...defaultFields("areaFill"), color: "#ff0000" }, hatchMode: "curves", references: [pick(2)] }), null, null);
    expect(fill).toEqual({ kind: "areaFill", view: 2, boundary: { curves: [edge] }, pattern: "solid", distance: 3, angle: 45, color: "#ff0000", islands: true });
  });

  it("sends its settings, a colour or width emptied taken away in an update, and is neither dragged nor given leaders", () => {
    expect(fieldsFor("crosshatch", { pattern: "steel", distance: 2, angle: 30, color: "", lineWidth: undefined, islands: false }, true)).toEqual({ pattern: "steel", distance: 2, angle: 30, color: null, lineWidth: null, islands: false });
    expect(movable({ kind: "crosshatch" })).toBe(false);
    expect(takesLeader(hatch())).toBe(false);
  });

  it("is named by its pattern, and edited in the mode it was made with", () => {
    expect(annotationLabel({ kind: "crosshatch", pattern: "general", distance: 3, angle: 45 })).toBe("Crosshatch (Iron / General Use, 3 mm, 45°)");
    expect(annotationLabel({ kind: "areaFill", pattern: "solid" })).toBe("Area Fill (Solid)");
    expect(hatchLabel({ kind: "areaFill", pattern: "dots", distance: 2, angle: 0 })).toBe("Area Fill (Dots, 2 mm, 0°)");
    const edited = editCommand({ id: 4, kind: "areaFill", sheet: 1, view: 2, state: "upToDate", box: [0, 0, 1, 1], items: [], pattern: "solid", distance: 3, angle: 45, islands: false, boundary: { type: "curves" } });
    expect(edited.hatchMode).toBe("curves");
    expect(edited.fields).toEqual({ pattern: "solid", distance: 3, angle: 45, islands: false });
  });
});
