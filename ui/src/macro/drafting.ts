// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineClient } from "../engine/client";
import type { AnnotationChanges, AnnotationKind, AnnotationRequest, DimensionChanges, DimensionReference, DimensionRequest, DrawingState, DrawingViewAdd, DrawingViewChanges, DrawingViewCopy, DrawingViewCurves, LaidAnnotation, LaidDimension, SheetFields, TitleBlockField, Vec2 } from "../engine/types";

/** A sheet as a journal reads it: sizes in mm, the scale of its views as a number (0.5 for 1:2). */
export interface JournalSheet {
  id: number;
  name: string;
  size: string;
  width: number;
  height: number;
  scale: number;
  projection: "first" | "third";
  views: number;
}

/** A drawing view: `scale` is the one it is drawn at, its own, its parent's or its sheet's. */
export interface JournalView {
  id: number;
  name: string;
  type: "base" | "projected" | "section" | "detail";
  sheet: number;
  scale: number;
  orientation?: string;
  parent?: number;
  label?: string;
}

/** A dimension of the drawing: `value` in model millimetres (degrees for an angle), `text` as written on the sheet. */
export interface JournalDimension {
  id: number;
  view: number;
  type: string;
  value: number;
  text: string;
}

export interface JournalDrawing {
  sheets: JournalSheet[];
  views: JournalView[];
  dimensions: JournalDimension[];
}

/** A visible curve of a view, in sheet mm; `ref` is what `addDimension` takes in `references`, with `point` added for an end or the centre. */
export interface JournalViewCurve {
  type: "line" | "circle" | "ellipse" | "polyline";
  start: Vec2;
  end: Vec2;
  length: number;
  center?: Vec2;
  radius?: number;
  ref: DimensionReference;
}

/** `origin` is where the point (0, 0) of the view falls on the sheet; `cutAreas` the faces of a section's cut, at full scale. */
export interface JournalViewCurves {
  view: number;
  scale: number;
  origin: Vec2;
  curves: JournalViewCurve[];
  cutAreas?: number[];
}

export type JournalSheetFields = Pick<SheetFields, "name" | "size" | "orientation" | "scale" | "projection">;
type BaseViewAdd = Extract<DrawingViewAdd, { type?: "base" }>;
/** A view request; a base view without `sheet` goes on the first sheet. */
export type JournalViewRequest = (Omit<BaseViewAdd, "sheet"> & { sheet?: number }) | Exclude<DrawingViewAdd, BaseViewAdd>;
export type JournalDimensionRequest = Pick<DimensionRequest, "view" | "references" | "position" | "type" | "text" | "precision">;

const SIZES = ["A0", "A1", "A2", "A3", "A4"];
const VIEW_TYPES = ["base", "projected", "section", "detail"];
const NO_DRAWING = "the current document is not a drawing: part.newDrawing() makes one of the current part and makes it current";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isPoint = (value: unknown): value is Vec2 => Array.isArray(value) && value.length === 2 && value.every((each) => typeof each === "number" && Number.isFinite(each));
const round = (value: number) => Math.round(value * 1e6) / 1e6;
const at = (point: Vec2): Vec2 => [round(point[0]), round(point[1])];

/** The sheet fields a journal gives, checked before the engine sees them. */
export function sheetFieldsOf(value: unknown): JournalSheetFields {
  if (value === undefined) return {};
  if (!isObject(value)) throw new Error("the sheet is an object { name, size, orientation, scale, projection }");
  const unknown = Object.keys(value).filter((key) => !["name", "size", "orientation", "scale", "projection"].includes(key));
  if (unknown.length > 0) throw new Error(`a sheet has no ${unknown.join(", ")}: it takes name, size, orientation, scale, projection`);
  const { name, size, orientation, scale, projection } = value;
  if (name !== undefined && (typeof name !== "string" || name === "")) throw new Error("a sheet name is a string");
  if (size !== undefined && !SIZES.includes(size as string) && !(isObject(size) && typeof size.width === "number" && typeof size.height === "number"))
    throw new Error(`a sheet size is ${SIZES.join(", ")} or { width, height } in mm`);
  if (orientation !== undefined && orientation !== "landscape" && orientation !== "portrait") throw new Error("an orientation is landscape or portrait");
  if (scale !== undefined && !(typeof scale === "number" && scale > 0) && !(typeof scale === "string" && /^\s*\d+(\.\d+)?\s*:\s*\d+(\.\d+)?\s*$/.test(scale)))
    throw new Error('a scale is a number above 0 (0.5) or a ratio "1:2"');
  if (projection !== undefined && projection !== "first" && projection !== "third") throw new Error("a projection is first (ISO) or third angle");
  return value as JournalSheetFields;
}

/** A view request: its type, and for a base view the sheet it goes on, the first by default. */
export function viewRequestOf(value: unknown, drawing: DrawingState): DrawingViewAdd {
  if (!isObject(value)) throw new Error("a view is an object { type, ... }");
  const type = value.type ?? "base";
  if (!VIEW_TYPES.includes(type as string)) throw new Error(`a view type is ${VIEW_TYPES.join(", ")}`);
  if (type === "base") {
    if (!isPoint(value.origin)) throw new Error("a base view takes origin, the point of the sheet in mm where the point (0, 0) of the part falls, and orientation (top, front, right, back, left, bottom, isometric, trimetric)");
    return { ...value, type, sheet: value.sheet ?? drawing.sheets[0]?.id } as DrawingViewAdd;
  }
  const parent = value.parent;
  if (!drawing.views.some((each) => each.id === parent)) throw new Error(`a ${String(type)} view takes parent, the id of a view of the drawing: ${drawing.views.map((each) => `${each.id} ${each.type}`).join(", ") || "none yet, add a base view first"}`);
  if (type === "section" && !(isObject(value.line) && Array.isArray(value.line.points) && value.line.points.length > 0 && value.line.points.every(isPoint)))
    throw new Error("a section view takes line: { points: [[x, y], ...] }, points of its parent in mm at full scale, as viewCurves of the parent divided by its scale after its origin");
  if (type === "detail" && !(isPoint(value.center) && isPoint(value.origin) && (typeof value.radius === "number" || isPoint(value.size))))
    throw new Error("a detail view takes center (of its parent, mm at full scale), radius, origin on the sheet and scale");
  return { ...value, type } as DrawingViewAdd;
}

/** A dimension request, the view and references checked against the drawing. */
export function dimensionRequestOf(value: unknown, drawing: DrawingState): JournalDimensionRequest {
  if (!isObject(value)) throw new Error("a dimension is an object { view, references, position, type? }");
  if (!drawing.views.some((each) => each.id === value.view)) throw new Error(`a dimension takes view, the id of a view of the drawing: ${drawing.views.map((each) => each.id).join(", ") || "none"}`);
  if (!Array.isArray(value.references) || value.references.length === 0 || value.references.length > 2 || !value.references.every((each) => isObject(each) && isObject(each.source)))
    throw new Error("references are one or two refs of curves from part.viewCurves(view) (curve.ref, or { ...curve.ref, point: 'start' | 'end' | 'center' })");
  if (!isPoint(value.position)) throw new Error("a dimension takes position, where its text goes on the sheet in mm");
  return value as unknown as JournalDimensionRequest;
}

/** The drawing read for a journal; `laid` is what `drawingDimension.list` gives. */
export function drawingSummary(drawing: DrawingState | undefined, laid: readonly LaidDimension[]): JournalDrawing {
  if (!drawing || drawing.sheets.length === 0) throw new Error(NO_DRAWING);
  const byId = new Map(drawing.views.map((each) => [each.id, each]));
  const sheetScale = new Map(drawing.sheets.map((each) => [each.id, each.scale]));
  const scaleOf = (id: number, depth = 0): number => {
    const view = byId.get(id);
    if (!view) return 1;
    if (view.scale !== undefined) return view.scale;
    if (view.parent !== undefined && depth < 32) return scaleOf(view.parent, depth + 1);
    return sheetScale.get(view.sheet) ?? 1;
  };
  return {
    sheets: drawing.sheets.map((each) => ({
      id: each.id,
      name: each.name,
      size: typeof each.size === "string" ? each.size : `${round(each.size.width)} x ${round(each.size.height)}`,
      width: round(each.width),
      height: round(each.height),
      scale: each.scale,
      projection: each.projection,
      views: drawing.views.filter((view) => view.sheet === each.id).length,
    })),
    views: drawing.views.map((each) => ({
      id: each.id,
      name: each.name,
      type: each.type,
      sheet: each.sheet,
      scale: scaleOf(each.id),
      ...(typeof each.orientation === "string" ? { orientation: each.orientation } : {}),
      ...(each.parent !== undefined ? { parent: each.parent } : {}),
      ...(each.label ? { label: each.label } : {}),
    })),
    dimensions: laid.map((each) => ({ id: each.id ?? 0, view: each.view, type: each.type, value: round(each.value), text: each.text })),
  };
}

export const requireDrawing = (drawing: DrawingState | undefined): DrawingState => {
  if (!drawing || drawing.sheets.length === 0) throw new Error(NO_DRAWING);
  return drawing;
};

/** The visible curves of a view that a dimension can take. */
export function viewCurvesOf(laid: DrawingViewCurves): JournalViewCurves {
  const visible = [...laid.curves.visibleSharp, ...laid.curves.visibleSilhouette];
  return {
    view: laid.view,
    scale: laid.scale,
    origin: at(laid.origin),
    curves: visible.flatMap((each) =>
      each.source === null
        ? []
        : [
            {
              type: each.type,
              start: at(each.start),
              end: at(each.end),
              length: round(each.length),
              ...(each.type === "circle" ? { center: at(each.center), radius: round(each.radius) } : {}),
              ref: { source: each.source },
            },
          ],
    ),
    ...(laid.regions && laid.regions.length > 0 ? { cutAreas: laid.regions.map((each) => round(each.area)) } : {}),
  };
}

/** An annotation of the drawing as a journal reads it, laid out on the sheet in mm; `text` is a note's text with its references read. */
export interface JournalAnnotation {
  id: number;
  kind: AnnotationKind;
  sheet: number;
  view?: number;
  state: "upToDate" | "retained";
  box: [number, number, number, number];
  text?: string;
  /** A hole callout's lines. */
  lines?: string[];
  /** A parts list's rows. */
  parts?: { item: number; quantity: number; name: string; material: string; description: string }[];
  /** A balloon's item, and those stacked on it. */
  item?: string;
  center?: Vec2;
  radius?: number;
  start?: Vec2;
  end?: Vec2;
  filledArea?: number;
}

/** A title block field: `key` is what `setTitleBlock` takes, `editable` false for those the drawing fills itself. */
export interface JournalTitleField {
  key: string;
  label: string;
  value: string;
  editable: boolean;
}

export type JournalAnnotationRequest = Omit<AnnotationRequest, "kind">;
export type JournalViewChanges = Pick<DrawingViewChanges, "name" | "origin" | "scale" | "options" | "label" | "sheet" | "orientation">;
export type JournalDimensionChanges = Pick<DimensionChanges, "position" | "text" | "precision" | "tolerance" | "before" | "after" | "type">;

export interface DraftingApi {
  /** Deletes a sheet with its views; the last sheet stays. */
  removeSheet(sheet: number): Promise<void>;
  /** Changes a view: name, origin on the sheet, scale (null follows the parent or the sheet), orientation of a base view, options { hidden, smooth, label, scaleLabel }, label, sheet it moves to. */
  editView(view: number, changes: JournalViewChanges): Promise<void>;
  /** Copies a base or projected view as a base view with its dimensions and annotations; answers its id. */
  copyView(view: number, copy?: DrawingViewCopy): Promise<number>;
  /** Changes a dimension: position of its text, text (null writes the value again), precision, tolerance { type, upper, lower } (null for none), before and after texts, type. */
  editDimension(dimension: number, changes: JournalDimensionChanges): Promise<JournalDimension>;
  /** The title block of the drawing, each field with its key, label, value and whether it is typed. */
  titleBlock(sheet?: number): Promise<JournalTitleField[]>;
  /** Fills title block fields by key, `{ title: "Plate", creator: "A. Martin" }`; null gives a field its default back. */
  setTitleBlock(fields: Record<string, string | null>): Promise<JournalTitleField[]>;
  /** Adds an annotation; answers it laid out. note { text, origin, leaders? }; centerMark { view, references: [circle.ref] }; centerline { view, references: [line.ref, line.ref] }; holeCallout and balloon { view, leaders: [{ reference, at }] }; partsList { sheet? }; crosshatch { view, boundary: { point } }; and featureControlFrame, datumFeature, datumTarget, surfaceFinish, weld, boltCircle, circularCenterline, symmetricalCenterline, centerline3d, holeTable, revisionTable, tabularNote, areaFill with the fields of their dialogs. */
  addAnnotation(kind: AnnotationKind, annotation: JournalAnnotationRequest): Promise<JournalAnnotation>;
  /** The annotations of the drawing, or of one sheet, laid out as the model is now. */
  annotations(sheet?: number): Promise<JournalAnnotation[]>;
  /** Changes an annotation: the fields it was made with, origin, leaders; null takes an optional field away. */
  editAnnotation(annotation: number, changes: AnnotationChanges): Promise<JournalAnnotation>;
  /** Deletes an annotation. */
  removeAnnotation(annotation: number): Promise<void>;
  /** Automatic Centerline: centre marks on the holes and centrelines on the cylinders seen from the side, in the views given or every view; answers the annotations added. */
  addCenterlines(views?: number[]): Promise<JournalAnnotation[]>;
  /** A balloon for each item of the parts list that a view shows and that has none; the sheet needs a parts list first. Answers them. */
  addBalloons(view: number): Promise<JournalAnnotation[]>;
}

export const DRAFTING_METHODS: readonly (keyof DraftingApi)[] = [
  "removeSheet", "editView", "copyView", "editDimension", "titleBlock", "setTitleBlock", "addAnnotation", "annotations", "editAnnotation", "removeAnnotation", "addCenterlines", "addBalloons",
];

export type DraftingEngine = Pick<
  EngineClient,
  | "partDocumentState" | "removeSheet" | "updateDrawingView" | "copyDrawingView" | "updateDrawingDimension" | "listDrawingDimensions" | "titleBlock" | "updateTitleBlock"
  | "addDrawingAnnotation" | "updateDrawingAnnotation" | "removeDrawingAnnotation" | "listDrawingAnnotations" | "automaticCenterlines" | "autoBalloon"
>;

export const ANNOTATION_KINDS: readonly AnnotationKind[] = [
  "note", "featureControlFrame", "datumFeature", "datumTarget", "surfaceFinish", "weld", "centerMark", "centerline", "centerline3d", "boltCircle", "circularCenterline", "symmetricalCenterline",
  "holeCallout", "holeTable", "balloon", "partsList", "revisionTable", "tabularNote", "crosshatch", "areaFill",
];
const CENTRE_KINDS: readonly AnnotationKind[] = ["centerMark", "centerline", "centerline3d", "boltCircle", "circularCenterline", "symmetricalCenterline"];
const VIEW_KEYS = ["name", "origin", "scale", "options", "label", "sheet", "orientation"];
const DIMENSION_KEYS = ["position", "text", "precision", "tolerance", "before", "after", "type"];

const only = (value: unknown, keys: readonly string[], what: string): Record<string, unknown> => {
  if (!isObject(value)) throw new Error(`${what} are an object of ${keys.join(", ")}`);
  const unknown = Object.keys(value).filter((key) => !keys.includes(key));
  if (unknown.length > 0) throw new Error(`${what} have no ${unknown.join(", ")}: they take ${keys.join(", ")}`);
  return value;
};

/** An annotation laid out, as a journal reads it. */
export function journalAnnotationOf(laid: LaidAnnotation & { id: number }): JournalAnnotation {
  const out: JournalAnnotation = { id: laid.id, kind: laid.kind, sheet: laid.sheet, state: laid.state, box: laid.box.map(round) as JournalAnnotation["box"] };
  if (laid.view !== undefined) out.view = laid.view;
  const text = laid.resolved ?? laid.text;
  if (text !== undefined && text !== "") out.text = text;
  if (laid.lines) out.lines = laid.lines;
  if (laid.parts) out.parts = laid.parts.map(({ item, quantity, name, material, description }) => ({ item, quantity, name, material, description }));
  if (laid.kind === "balloon") {
    const texts = laid.items.flatMap((each) => (each.kind === "text" ? [each.text] : []));
    if (texts.length > 0) out.item = texts.join(" ");
  }
  if (laid.center) out.center = at(laid.center);
  if (laid.radius !== undefined) out.radius = round(laid.radius);
  if (laid.start) out.start = at(laid.start);
  if (laid.end) out.end = at(laid.end);
  if (laid.filledArea !== undefined) out.filledArea = round(laid.filledArea);
  return out;
}

const fieldOf = (field: TitleBlockField): JournalTitleField => ({ key: field.key, label: field.label, value: field.value, editable: field.editable });

/** An annotation request: its kind, and the view or sheet, references and leaders each kind needs, checked against the drawing. */
export function annotationRequestOf(kind: unknown, value: unknown, drawing: DrawingState): AnnotationRequest {
  if (!ANNOTATION_KINDS.includes(kind as AnnotationKind)) throw new Error(`an annotation kind is ${ANNOTATION_KINDS.join(", ")}`);
  const given = value === undefined ? {} : value;
  if (!isObject(given)) throw new Error("an annotation is an object of the fields of its kind");
  if ("kind" in given) throw new Error("the kind is the first argument: part.addAnnotation(kind, fields)");
  const views = drawing.views.map((each) => each.id);
  if (given.view !== undefined && !views.includes(given.view as number)) throw new Error(`the drawing has no view ${String(given.view)}: its views are ${views.join(", ") || "none"}`);
  if (given.sheet !== undefined && !drawing.sheets.some((each) => each.id === given.sheet)) throw new Error(`the drawing has no sheet ${String(given.sheet)}: its sheets are ${drawing.sheets.map((each) => each.id).join(", ")}`);
  const needsView = CENTRE_KINDS.includes(kind as AnnotationKind) || ["holeCallout", "balloon", "holeTable", "crosshatch", "areaFill"].includes(kind as string);
  if (needsView && given.view === undefined) throw new Error(`a ${String(kind)} is in a view: { view, ... }, the id of a view of the drawing: ${views.join(", ") || "none, add one first"}`);
  if (CENTRE_KINDS.includes(kind as AnnotationKind) && !(Array.isArray(given.references) && given.references.length > 0 && given.references.every((each) => isObject(each) && isObject(each.source))))
    throw new Error(`a ${String(kind)} takes references: refs of curves from part.viewCurves(view), a circle for a centerMark, two lines for a centerline; part.addCenterlines(views) adds them all`);
  if ((kind === "holeCallout" || kind === "balloon") && !(Array.isArray(given.leaders) && given.leaders.length > 0))
    throw new Error(`a ${kind} takes leaders: [{ reference: curve.ref, at: [x, y] }], a curve of the view from part.viewCurves(view) and where on the sheet its leader ends${kind === "balloon" ? "; part.addBalloons(view) balloons every item at once" : ""}`);
  if ((kind === "crosshatch" || kind === "areaFill") && !isObject(given.boundary)) throw new Error(`a ${kind} takes boundary: { point: [x, y] } inside a region of the view on the sheet, or { curves: [curve.ref.source, ...] }`);
  if (kind === "note" && (typeof given.text !== "string" || given.text.trim() === "")) throw new Error('a note takes text: "...", lines separated by "\\n", and origin: [x, y] on the sheet in mm');
  if (given.origin !== undefined && !isPoint(given.origin)) throw new Error("origin is a point [x, y] of the sheet in mm");
  if (kind === "note" && given.origin === undefined && given.leaders === undefined) throw new Error("a note takes origin: [x, y], where it goes on the sheet in mm");
  const sheet = given.sheet ?? (given.view !== undefined ? drawing.views.find((each) => each.id === given.view)?.sheet : drawing.sheets[0]?.id);
  return { ...given, kind, ...(given.view === undefined ? { sheet } : {}) } as AnnotationRequest;
}

export function draftingMethods(engine: DraftingEngine, current: () => number): DraftingApi {
  const doc = () => current();
  const drawingNow = async () => requireDrawing((await engine.partDocumentState(doc())).drawing);
  const listed = async (sheet?: number) => (await engine.listDrawingAnnotations(doc(), sheet)).annotations;
  const annotationIn = async (id: unknown) => {
    const all = await listed();
    const found = all.find((each) => each.id === id);
    if (!found) throw new Error(`the drawing has no annotation ${String(id)}: its annotations are ${all.map((each) => `${each.id} ${each.kind}`).join(", ") || "none"}`);
    return found;
  };
  const after = async (ids: readonly number[]) => (await listed()).filter((each) => ids.includes(each.id)).map(journalAnnotationOf);
  const viewIn = (drawing: DrawingState, view: unknown) => {
    if (!drawing.views.some((each) => each.id === view)) throw new Error(`the drawing has no view ${String(view)}: its views are ${drawing.views.map((each) => each.id).join(", ") || "none"}`);
    return view as number;
  };
  return {
    removeSheet: async (sheet) => {
      const drawing = await drawingNow();
      if (!drawing.sheets.some((each) => each.id === sheet)) throw new Error(`the drawing has no sheet ${String(sheet)}: its sheets are ${drawing.sheets.map((each) => each.id).join(", ")}`);
      if (drawing.sheets.length === 1) throw new Error("a drawing keeps one sheet: part.editSheet changes it, part.removeView takes its views away");
      await engine.removeSheet(doc(), sheet);
    },
    editView: async (view, changes) => engine.updateDrawingView(doc(), viewIn(await drawingNow(), view), only(changes, VIEW_KEYS, "view changes") as unknown as JournalViewChanges),
    copyView: async (view, copy) => engine.copyDrawingView(doc(), viewIn(await drawingNow(), view), only(copy ?? {}, ["sheet", "origin", "name"], "a copy's fields") as unknown as DrawingViewCopy),
    editDimension: async (dimension, changes) => {
      await drawingNow();
      const all = (await engine.listDrawingDimensions(doc())).dimensions;
      if (!all.some((each) => each.id === dimension)) throw new Error(`the drawing has no dimension ${String(dimension)}: its dimensions are ${all.map((each) => `${each.id} ${each.type} ${round(each.value)}`).join(", ") || "none"}`);
      await engine.updateDrawingDimension(doc(), dimension, only(changes, DIMENSION_KEYS, "dimension changes") as unknown as JournalDimensionChanges);
      const laid = (await engine.listDrawingDimensions(doc())).dimensions.find((each) => each.id === dimension);
      return { id: dimension, view: laid?.view ?? 0, type: laid?.type ?? "", value: round(laid?.value ?? Number.NaN), text: laid?.text ?? "" };
    },
    titleBlock: async (sheet) => {
      await drawingNow();
      return (await engine.titleBlock(doc(), sheet)).fields.map(fieldOf);
    },
    setTitleBlock: async (fields) => {
      await drawingNow();
      if (!isObject(fields)) throw new Error('the fields are an object by key, { title: "Plate", creator: "A. Martin" }');
      const known = (await engine.titleBlock(doc())).fields;
      for (const [key, value] of Object.entries(fields)) {
        const field = known.find((each) => each.key === key);
        if (!field) throw new Error(`the title block has no field ${key}: its fields are ${known.filter((each) => each.editable).map((each) => each.key).join(", ")}`);
        if (!field.editable) throw new Error(`${key} is filled by the drawing (${field.label}: ${field.value}); the fields typed are ${known.filter((each) => each.editable).map((each) => each.key).join(", ")}`);
        if (value !== null && typeof value !== "string") throw new Error(`${key} is a string, or null for its default`);
      }
      await engine.updateTitleBlock(doc(), fields);
      return (await engine.titleBlock(doc())).fields.map(fieldOf);
    },
    addAnnotation: async (kind, annotation) => {
      const id = await engine.addDrawingAnnotation(doc(), annotationRequestOf(kind, annotation, await drawingNow()));
      return journalAnnotationOf(await annotationIn(id));
    },
    annotations: async (sheet) => {
      await drawingNow();
      return (await listed(sheet)).map(journalAnnotationOf);
    },
    editAnnotation: async (annotation, changes) => {
      await drawingNow();
      await annotationIn(annotation);
      if (!isObject(changes)) throw new Error("the changes are an object of the fields of the annotation");
      await engine.updateDrawingAnnotation(doc(), annotation, changes as AnnotationChanges);
      return journalAnnotationOf(await annotationIn(annotation));
    },
    removeAnnotation: async (annotation) => {
      await drawingNow();
      await annotationIn(annotation);
      await engine.removeDrawingAnnotation(doc(), annotation);
    },
    addCenterlines: async (views) => {
      const drawing = await drawingNow();
      const chosen = views === undefined ? drawing.views.map((each) => each.id) : (Array.isArray(views) ? views : [views]).map((each) => viewIn(drawing, each));
      return after(await engine.automaticCenterlines(doc(), chosen));
    },
    addBalloons: async (view) => {
      const drawing = await drawingNow();
      const sheet = drawing.views.find((each) => each.id === viewIn(drawing, view))?.sheet;
      if (!(await listed(sheet)).some((each) => each.kind === "partsList")) throw new Error('the sheet has no parts list: part.addAnnotation("partsList", {}) adds one, then part.addBalloons(view)');
      return after(await engine.autoBalloon(doc(), view));
    },
  };
}
