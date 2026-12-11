// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PointRef, RasterImageParams } from "../engine/types";
import { BASEPOINTS, basepointKey, basepointOf, imageSize, lockedSize, referenceScaling, type Vec2 } from "../app/rasterImageModel";
import { check, choice, fixed, number, plane, point, pointType, type Block, type CommandDef, type CommandState, type Context, type Row } from "./model";

const NEW_IMAGE = "browse";

/** The other raster images of the part, whose picture can be taken again. */
function imagesInPart(context: Context, editing: number | null): [string, string][] {
  return context.features.flatMap((feature): [string, string][] => {
    if ((feature.type as string) !== "rasterImage" || feature.id === editing) return [];
    const params = feature.params as unknown as RasterImageParams;
    return [[String(feature.id), params.fileName || `Raster Image (${feature.id})`]];
  });
}

function pixelsOf(state: CommandState): Vec2 | null {
  const [w, h] = (state.values["image.px"] ?? "").split("x").map(Number);
  return w && h ? [w, h] : null;
}

const typed = (state: CommandState, id: string): number => Number(state.values[id]);
const text = (value: number): string => String(Math.round(value * 1e6) / 1e6);

/** Width and height as Image Size and the aspect lock want them, once the picture or a side changed. */
function sized(state: CommandState, changed: string): CommandState {
  const pixels = pixelsOf(state);
  if (!pixels) return state;
  const values = { ...state.values };
  const scaling = values.scaling || "userDefined";
  if (scaling === "imageSize") [values.width, values.height] = imageSize(pixels).map(text) as [string, string];
  else if (scaling === "userDefined" && values.lockAspect === "true") {
    const side = changed === "height" ? "height" : "width";
    const value = typed(state, side);
    if (Number.isFinite(value) && value > 0) [values.width, values.height] = lockedSize(side, value, pixels).map(text) as [string, string];
  }
  return { ...state, values };
}

const coordinate = (id: string, label: string, unit: "mm" | ""): Row => number(id, label, unit, "any");

export const rasterImage: CommandDef = {
  kind: "rasterImage",
  title: "Raster Image",
  icon: "rasterImage",
  type: "rasterImage",
  ready: "Click OK or MB2",
  defaults: () => ({ source: NEW_IMAGE, basepoint: "center", insertionType: "origin", insertX: "0", insertY: "0", direction: "horizontal", angle: "0", scaling: "userDefined", lockAspect: "true", width: "100", height: "100", colorMode: "rgb", transparency: "fromImage", pixelColor: "white", tolerance: "10", translucency: "0" }),
  blocks(state, context) {
    const others = imagesInPart(context, state.editing);
    const source = state.values.source ?? NEW_IMAGE;
    const pixels = pixelsOf(state);
    const scaling = state.values.scaling ?? "userDefined";
    const blocks: Block[] = [
      { title: "Target Object", rows: [plane("plane", "Specify Plane", "Select the plane, planar face or datum plane the image lies on")] },
      {
        title: "Image Definition",
        rows: [
          ...(others.length > 0 ? [choice("source", "Images in Part", [[NEW_IMAGE, "Browse for an image"], ...others])] : []),
          ...(source === NEW_IMAGE ? [{ row: "file", id: "image", label: "Browse", accept: "image/png,image/jpeg,image/webp,image/gif,image/bmp" } as Row] : []),
          fixed("Current Image", state.values["image.name"] ? `${state.values["image.name"]}${pixels ? ` (${pixels[0]} x ${pixels[1]} px)` : ""}` : "None"),
        ],
      },
      {
        title: "Orientation",
        rows: [
          choice("basepoint", "Basepoint", [...BASEPOINTS.map(([key, label]): [string, string] => [key, label]), ...(state.values.basepoint === "user" ? [["user", "User Defined"] as [string, string]] : [])]),
          choice("insertionType", "Insertion Point", [["origin", "CSYS Origin"], ["user", "User Defined"]]),
          ...(state.values.insertionType === "user" ? [coordinate("insertX", "Insertion X", "mm"), coordinate("insertY", "Insertion Y", "mm")] : []),
          choice("direction", "Reference Direction", [["horizontal", "Horizontal"], ["vertical", "Vertical"]]),
          number("angle", "Rotation", "deg", "any"),
        ],
      },
      {
        title: "Size",
        rows: [
          choice("scaling", "Scaling Method", [["userDefined", "User Defined"], ["imageSize", "Image Size"], ["reference", "Reference Scaling"]]),
          ...(scaling === "userDefined" ? [check("lockAspect", "Lock Aspect Ratio"), number("width", "Width", "mm"), number("height", "Height", "mm")] : []),
          ...(scaling === "imageSize" ? [fixed("Size", `${state.values.width} x ${state.values.height} mm`)] : []),
          ...(scaling === "reference"
            ? [
                { row: "note", text: "Image points in pixels from the top left corner; model points in millimetres on the plane" } as Row,
                ...[1, 2].flatMap((k): Row[] => [
                  ...(state.editing !== null ? [{ row: "step", id: `imagePoint${k}`, label: `Specify Image Point ${k}`, cue: `Click point ${k} on the image`, accepts: ["imagePoint"], optional: true } as Row] : []),
                  coordinate(`imageX${k}`, `Image Point ${k} X`, ""),
                  coordinate(`imageY${k}`, `Image Point ${k} Y`, ""),
                  point(`modelPoint${k}`, { label: `Specify Model Point ${k}`, cue: `Select model point ${k}, or type it`, optional: true }),
                  ...((state.picks[`modelPoint${k}`] ?? []).length === 0 && pointType(state, `modelPoint${k}`) === "inferred" ? [coordinate(`modelX${k}`, `Model Point ${k} X`, "mm"), coordinate(`modelY${k}`, `Model Point ${k} Y`, "mm")] : []),
                ]),
              ]
            : []),
        ],
      },
      {
        title: "Image Settings",
        rows: [
          choice("colorMode", "Color Mode", [["rgb", "RGB"], ["greyscale", "Greyscale"], ["monochrome", "Monochrome"]]),
          choice("transparency", "Transparency", [["none", "None"], ["fromImage", "From Image"], ["pixelColor", "Pixel Color"]]),
          ...(state.values.transparency === "pixelColor" ? [choice("pixelColor", "Pixel Color", [["white", "White"], ["black", "Black"]]), number("tolerance", "Tolerance", "", "nonNegative")] : []),
          number("translucency", "Overall Translucency", "", "nonNegative"),
        ],
      },
    ];
    return blocks;
  },
  changed(state, id) {
    if (id === "image" || id === "scaling" || id === "lockAspect" || id === "width" || id === "height") return sized(state, id);
    if (id === "source" && state.values.source !== NEW_IMAGE) return { ...state, values: { ...state.values, image: "" } };
    return state;
  },
  params(get) {
    const source = get.text("source") || NEW_IMAGE;
    const content = get.text("image");
    const pixels = pixelsOf(get.state);
    const picture: Partial<RasterImageParams> =
      source !== NEW_IMAGE ? { imageOf: Number(source) } : content ? { content } : get.state.editing !== null ? {} : get.refuse("Browse for the image to place");
    const scaling = (get.text("scaling") || "userDefined") as NonNullable<RasterImageParams["scaling"]>;
    let width = get.num("width");
    let height = get.num("height");
    let basepoint = basepointOf(get.text("basepoint"));
    if (get.text("basepoint") === "user") basepoint = JSON.parse(get.text("basepoint.at") || "[0.5,0.5]") as Vec2;
    let insertion: Vec2 = get.text("insertionType") === "user" ? [get.value("insertX"), get.value("insertY")] : [0, 0];
    let reference: RasterImageParams["reference"];
    if (scaling === "reference") {
      if (!pixels) get.refuse("Reference Scaling needs the size of the picture: browse for it again");
      const pair = (x: string, y: string): Vec2 => [get.value(x), get.value(y)];
      const image: [Vec2, Vec2] = [pair("imageX1", "imageY1"), pair("imageX2", "imageY2")];
      const picked = [get.point("modelPoint1"), get.point("modelPoint2")];
      const model = [picked[0] ?? pair("modelX1", "modelY1"), picked[1] ?? pair("modelX2", "modelY2")] as [Vec2 | PointRef, Vec2 | PointRef];
      reference = { image, model };
      const typedModel = model.filter((each): each is Vec2 => Array.isArray(each) && each.length === 2);
      if (image.flat().concat(typedModel.flat()).some((value) => !Number.isFinite(value))) get.refuse("Type the two reference points on the image and on the model");
      // A model point of the part is laid onto the plane by the engine, which then works out the size.
      if (typedModel.length === 2) {
        try {
          const scaled = referenceScaling(pixels!, image, typedModel as [Vec2, Vec2]);
          [width, height] = scaled.size;
          basepoint = scaled.basepoint;
          insertion = scaled.insertion;
        } catch (error) {
          get.refuse((error as Error).message);
        }
      }
    }
    const params: RasterImageParams = {
      plane: get.plane("plane"),
      ...picture,
      ...(get.text("image.name") ? { fileName: get.text("image.name") } : {}),
      ...(pixels ? { pixels } : {}),
      width,
      height,
      scaling,
      lockAspect: scaling === "reference" || get.on("lockAspect"),
      insertion,
      basepoint,
      direction: (get.text("direction") || "horizontal") as NonNullable<RasterImageParams["direction"]>,
      angle: get.num("angle"),
      colorMode: (get.text("colorMode") || "rgb") as NonNullable<RasterImageParams["colorMode"]>,
      transparency: (get.text("transparency") || "fromImage") as NonNullable<RasterImageParams["transparency"]>,
      ...(get.text("transparency") === "pixelColor" ? { pixelColor: (get.text("pixelColor") === "black" ? [0, 0, 0] : [255, 255, 255]) as [number, number, number], tolerance: get.value("tolerance") } : {}),
      translucency: Math.min(100, get.value("translucency") || 0),
      ...(reference ? { reference } : {}),
    };
    return { type: "rasterImage", params };
  },
  load(feature, load) {
    const p = feature.params as unknown as RasterImageParams;
    load.plane("plane", p.plane);
    load.set("source", NEW_IMAGE);
    load.set("image", "");
    load.set("image.name", p.fileName);
    if (p.pixels) load.set("image.px", `${p.pixels[0]}x${p.pixels[1]}`);
    load.num("width", p.width);
    load.num("height", p.height);
    load.set("scaling", p.scaling ?? "userDefined");
    load.set("lockAspect", p.lockAspect ?? false);
    const at = p.basepoint ?? [0.5, 0.5];
    const key = basepointKey(at);
    load.set("basepoint", key ?? "user");
    if (!key) load.set("basepoint.at", JSON.stringify(at));
    const insertion = p.insertion ?? [0, 0];
    load.set("insertionType", insertion[0] === 0 && insertion[1] === 0 ? "origin" : "user");
    load.set("insertX", String(insertion[0]));
    load.set("insertY", String(insertion[1]));
    load.set("direction", p.direction ?? "horizontal");
    load.num("angle", p.angle ?? 0);
    load.set("colorMode", p.colorMode ?? "rgb");
    load.set("transparency", p.transparency ?? "fromImage");
    load.set("pixelColor", p.pixelColor?.[0] === 0 ? "black" : "white");
    load.set("tolerance", String(p.tolerance ?? 10));
    load.set("translucency", String(p.translucency ?? 0));
    if (p.reference) {
      const [[ix1, iy1], [ix2, iy2]] = p.reference.image;
      for (const [id, value] of Object.entries({ imageX1: ix1, imageY1: iy1, imageX2: ix2, imageY2: iy2 })) load.set(id, String(value));
      p.reference.model.forEach((at, k) => {
        if (Array.isArray(at) && at.length === 2) {
          load.set(`modelX${k + 1}`, String(at[0]));
          load.set(`modelY${k + 1}`, String(at[1]));
        } else load.point(`modelPoint${k + 1}`, at as PointRef);
      });
    }
  },
};
