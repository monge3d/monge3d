// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe as suite, expect, it } from "vitest";

import type { Feature } from "../engine/types";
import { COMMANDS, commandFor } from "./features";
import { describe, loadState, newState, type CommandState, type Context, type Picked } from "./model";

const context: Context = { features: [], names: null, bodies: [], expressions: {}, hasSolid: false };
const XY: Picked = { kind: "datumPlane", name: "XY" };
const PICTURE = "data:image/png;base64,AAAA";

function state(values: Record<string, string>): CommandState {
  const base = newState(COMMANDS.rasterImage!, context);
  return { ...base, values: { ...base.values, ...values }, picks: { plane: [XY] } };
}

const made = (values: Record<string, string>) => describe(COMMANDS.rasterImage!, state(values), context);

suite("Raster Image", () => {
  it("asks for the picture, then places it centred on the plane with the size typed", () => {
    expect(made({})).toEqual({ error: "Browse for the image to place" });
    const described = made({ image: PICTURE, "image.name": "board.png", "image.px": "200x100", width: "100", height: "50", translucency: "50" });
    expect(described).toMatchObject({ type: "rasterImage", params: { plane: { type: "datum", name: "XY" }, content: PICTURE, fileName: "board.png", pixels: [200, 100], width: 100, height: 50, basepoint: [0.5, 0.5], insertion: [0, 0], translucency: 50 } });
  });

  it("keeps the aspect of the picture when a side is typed, and takes its pixels for Image Size", () => {
    const def = COMMANDS.rasterImage!;
    const picked = def.changed!(state({ "image.px": "200x100", image: PICTURE, width: "80" }), "width", context);
    expect([picked.values.width, picked.values.height]).toEqual(["80", "40"]);
    const tall = def.changed!(state({ "image.px": "200x100", image: PICTURE, height: "10" }), "height", context);
    expect([tall.values.width, tall.values.height]).toEqual(["20", "10"]);
    const native = def.changed!(state({ "image.px": "200x100", image: PICTURE, scaling: "imageSize" }), "scaling", context);
    expect([native.values.width, native.values.height]).toEqual(["200", "100"]);
  });

  it("scales by two reference points typed on the image and on the model", () => {
    const values = { image: PICTURE, "image.px": "400x200", scaling: "reference", imageX1: "100", imageY1: "50", imageX2: "200", imageY2: "50", modelX1: "10", modelY1: "20", modelX2: "35", modelY2: "20" };
    expect(made(values)).toMatchObject({ params: { width: 100, height: 50, basepoint: [0.25, 0.75], insertion: [10, 20], lockAspect: true } });
  });

  it("leaves the size to the engine when a model point is picked on the part, and loads it back", () => {
    const values = { image: PICTURE, "image.px": "400x200", scaling: "reference", width: "7", height: "7", imageX1: "0", imageY1: "0", imageX2: "100", imageY2: "0", modelX2: "50", modelY2: "0" };
    const base = state(values);
    const picked: CommandState = { ...base, picks: { ...base.picks, modelPoint1: [{ kind: "location", at: [5, 6, 0] }] } };
    const described = describe(COMMANDS.rasterImage!, picked, context);
    expect(described).toMatchObject({ params: { width: 7, height: 7, scaling: "reference", reference: { image: [[0, 0], [100, 0]], model: [[5, 6, 0], [50, 0]] } } });
    const blocks = COMMANDS.rasterImage!.blocks(picked, context).flatMap((block) => block.rows);
    expect(blocks.some((row) => "id" in row && row.id === "modelX1")).toBe(false);
    expect(blocks.some((row) => "id" in row && row.id === "modelX2")).toBe(true);
    // Image points are picked on the image only once it is in the part and drawn.
    expect(blocks.some((row) => "id" in row && row.id === "imagePoint1")).toBe(false);
    const feature = { id: 4, type: "rasterImage", params: "type" in described ? described.params : {}, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as unknown as Feature;
    const loaded = loadState(commandFor(feature)!, feature, { ...context, features: [feature] });
    expect(loaded.values["modelPoint1.type"]).toBe("coordinates");
    expect([loaded.values.modelX2, loaded.values.imageX2]).toEqual(["50", "100"]);
    expect(describe(COMMANDS.rasterImage!, loaded, { ...context, features: [feature] })).toMatchObject({ params: { reference: { model: [[5, 6, 0], [50, 0]] } } });
    const rows = COMMANDS.rasterImage!.blocks(loaded, { ...context, features: [feature] }).flatMap((block) => block.rows);
    expect(rows.filter((row) => "id" in row && row.row === "step" && row.id.startsWith("imagePoint")).length).toBe(2);
  });

  it("takes the picture of another image of the part, and an edit without a new one sends none", () => {
    const other = { id: 3, type: "rasterImage", params: { plane: { type: "datum", name: "XZ" }, fileName: "photo.jpg", width: 10, height: 5 }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as unknown as Feature;
    const withOther: Context = { ...context, features: [other] };
    const base = newState(COMMANDS.rasterImage!, withOther);
    const chosen = describe(COMMANDS.rasterImage!, { ...base, values: { ...base.values, source: "3" }, picks: { plane: [XY] } }, withOther);
    expect(chosen).toMatchObject({ params: { imageOf: 3 } });
    const loaded = loadState(commandFor(other)!, other, withOther);
    expect(loaded.values["image.name"]).toBe("photo.jpg");
    const again = describe(COMMANDS.rasterImage!, loaded, withOther);
    expect(again).toMatchObject({ type: "rasterImage", params: { width: 10, height: 5 } });
    expect("type" in again && "content" in again.params).toBe(false);
  });
});
