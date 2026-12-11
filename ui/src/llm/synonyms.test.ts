// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import types from "virtual:monge3d-journal-types";
import { describe, expect, it } from "vitest";

import { elsewhereLine, resolveFeature, SYNONYM_TABLES } from "./synonyms";

const all = Object.keys(types.features);
const lowered = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

describe("the names of other programs", () => {
  it("point at feature types the journal has, and never hide one", () => {
    expect(SYNONYM_TABLES.targets.filter((each) => !all.includes(each))).toEqual([]);
    expect(SYNONYM_TABLES.elsewhere.filter((each) => !all.includes(each))).toEqual([]);
    const real = new Set(all.map(lowered));
    expect(SYNONYM_TABLES.names.filter((each) => real.has(each))).toEqual([]);
  });

  it("resolve in any case and spelling, with what the name is called here", () => {
    const line = (given: string) => resolveFeature(given, all)?.line;
    expect(resolveFeature("extrude", all)).toEqual({ feature: "extrude", line: null });
    expect(line("Extrude")).toBe("Extrude is called extrude here");
    expect(line("holes")).toBe("holes is called hole here");
    expect(line("prism")).toBe("prism is called extrude here");
    expect(line("Extrusion")).toBe("Extrusion is called extrude here");
    expect(line("boss-extrude")).toBe("boss-extrude is called extrude here");
    expect(line("cut")).toBe('cut is called extrude with boolean: "subtract" here');
    expect(line("Revolved Cut")).toBe('Revolved Cut is called revolve with boolean: "subtract" here');
    expect(line("hollow")).toBe("hollow is called shell here");
    expect(line("round")).toBe("round is called edgeBlend here");
    expect(line("Fillet")).toBe("Fillet is called edgeBlend here");
    expect(line("revolution")).toBe("revolution is called revolve here");
    expect(line("lathe")).toBe("lathe is called revolve here");
    expect(line("circular_pattern")).toBe('circular_pattern is called pattern with layout: "circular" here');
    expect(line("array")).toBe("array is called pattern here");
    expect(line("mirror")).toBe("mirror is called mirrorFeature here");
    expect(line("loft")).toBe("loft is called throughCurves here");
    expect(line("sweep")).toBe("sweep is called sweepAlongGuide here");
    expect(line("box")).toBe("box is called block here");
    expect(line("union")).toBe("union is called unite here");
    expect(resolveFeature("frobnicate", all)).toBeNull();
  });

  it("resolve the names of direct modelling, surfaces and curves", () => {
    const line = (given: string) => resolveFeature(given, all)?.line;
    expect(line("Push/Pull")).toBe("Push/Pull is called moveFace here");
    expect(line("defeature")).toBe("defeature is called deleteFace here");
    expect(line("Remove Face")).toBe("Remove Face is called deleteFace here");
    expect(line("remove fillet")).toBe("remove fillet is called deleteFace here");
    expect(line("Lofted Boss")).toBe("Lofted Boss is called throughCurves here");
    expect(line("ruled surface")).toBe('ruled surface is called throughCurves with ruled: true here');
    expect(line("Swept Boss")).toBe("Swept Boss is called sweepAlongGuide here");
    expect(line("pipe")).toBe("pipe is called tube here");
    expect(line("spring")).toBe("spring is called helix then a tube along it here");
    expect(line("Knit Surface")).toBe("Knit Surface is called sew here");
    expect(line("Planar Surface")).toBe("Planar Surface is called boundedPlane here");
    expect(line("Trim Surface")).toBe("Trim Surface is called trimSheet here");
    expect(line("Thicken Surface")).toBe("Thicken Surface is called thicken here");
    expect(line("offset face")).toBe("offset face is called offsetFace here");
    expect(line("resize fillet")).toBe("resize fillet is called resizeBlend here");
  });

  it("resolve the names of sheet metal", () => {
    const line = (given: string) => resolveFeature(given, all)?.line;
    expect(line("Base Flange")).toBe("Base Flange is called sheetTab from a closed sketch; an open profile is sheetContourFlange here");
    expect(line("Edge Flange")).toBe("Edge Flange is called sheetFlange here");
    expect(line("Miter Flange")).toBe('Miter Flange is called sheetContourFlange with type: "secondary" on the first edge, one per edge here');
    expect(line("hems")).toBe("hems is called sheetHem here");
    expect(line("Jog")).toBe("Jog is called sheetJog here");
    expect(line("Sketched Bend")).toBe("Sketched Bend is called sheetBend here");
    expect(line("Unfold")).toBe("Unfold is called sheetUnbend here");
    expect(line("Fold")).toBe("Fold is called sheetRebend here");
    expect(line("Flatten")).toBe("Flatten is called sheetFlatPattern here");
    expect(line("flat pattern")).toBe("flat pattern is called sheetFlatPattern here");
    expect(line("Corner Relief")).toBe('Corner Relief is called sheetClosedCorner with type: "relief" here');
    expect(line("Break Corner")).toBe("Break Corner is called sheetBreakCorner here");
    expect(resolveFeature("louver", all)).toBeNull();
  });

  it("say what other programs mean by a type of the same name", () => {
    expect(elsewhereLine("pad")).toBe("pad here is a form feature placed on a face; a sketch extruded, as other programs mean a pad, is extrude");
    expect(elsewhereLine("groove")).toBe('groove here is a form feature placed on a face; a sketch turned, as other programs mean a groove, is revolve with boolean: "subtract"');
    expect(elsewhereLine("extrude")).toBeNull();
  });
});
