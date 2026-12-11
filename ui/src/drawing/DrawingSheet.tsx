// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createElement, memo, useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { store, useApp, type MenuItem } from "../app/store";
import * as app from "../app/controller";
import type { PointerInfo } from "../viewport/ViewportScene";
import type { SketchSession } from "../sketch/editor";
import { buildDrawing } from "../sketch/drawing";
import { drawnEntities } from "../sketch/model";
import { SketchOverlay } from "../panels/SketchOverlay";
import { QuickPick } from "../panels/Popups";
import { Icon } from "../panels/icons";
import { lightTheme } from "../theme";
import type { CurveCategory, DimensionStyle, DrawingCurve, DrawingView, LaidDimension, ShadingPolygon, SheetFrameList, Vec2 } from "../engine/types";
import {
  basePlacement,
  closeCommand,
  curvesForView,
  dimensionClick,
  dimensionMove,
  dimensionsKey,
  drawingUi,
  fetchCurves,
  fetchOutOfDate,
  outOfDateOf,
  updateViews,
  fetchDimensions,
  DEFAULT_BORDERS,
  fetchFrame,
  openTitleBlockDialog,
  moveDimension,
  layDragged,
  placeDimensionHere,
  convertDimensionSet,
  removeDimension,
  resetDimensionPicks,
  setDimensionText,
  moveView,
  placeBaseView,
  placeProjectedView,
  removeView,
  openMoveViewDialog,
  viewCentre,
  shownSheet,
  startProjectedView,
  updateCommand,
  useDrawingUi,
  addSectionPoint,
  commitSectionLine,
  lineHandles,
  moveSectionPoint,
  removeSectionSegment,
  setSectionArrows,
  detailScale,
  editDetailView,
  editProjectedView,
  pickHinge,
  projectedCommandPlacement,
  sectionPlacement,
  editSectionView,
  placeDetailView,
  placeSectionView,
  pointsNeeded,
  setDetailExtent,
  takesPoint,
  setSectionParent,
  startDetailView,
  startSectionView,
} from "./drawing";
import { breakOutClick, depthSnap, openViewSettings, pickAssemblyCurve, setBreakView, viewBreakClick } from "./breaks/commands";
import { breakMenuItems } from "./breaks/navigator";
import { BreakPreview } from "./breaks/BreakPreview";
import { arrowHandle, bentPolyline, handleAt, inclinedPolyline, reversedByArrows, sectionPolyline, sightOf, snapCutPoint, within, type CutSnap } from "./section";
import { viewToSheet } from "./breaks/break";
import { arrowPolygon, curvesOnly, pickNear, picksOf, takesFit, textTransform, type CurvePick } from "./dimension";
import { calloutCurve, holeAround } from "./holes/holes";
import { dragAxes, snapViewDrag, type AlignLine } from "./sheet";
import { addViewToSelection, alignClick, canCopyAll, copyViews, cutViews, endViewPicks, pasteViews, removeViewFromSelection, removeViews, selectedViews, startViewAlignment, viewsForMenu } from "./viewArrange";
import { canCopyView, chainArray, dashUnit, screenStroke, SheetPixel, constrainedDrag, curveElement, dashArray, fitBox, inferSide, isApart, isHidden, laidCurve, frameElement, inTitleBlock, lineWeights, movingViews, zoomedBox, type Rect } from "./sheet";
import { Annotation, annotationUnder } from "./annotations/AnnotationLayer";
import { t } from "../i18n/i18n";
import { addRevision, autoBalloon, returnTable, tableOf } from "./tables/commands";
import { isCentreKind } from "./annotations/centerlines";
import { isHatchKind, movable, takesLeader, TOLERANCE_TYPES } from "./annotations/annotation";
import { reassociableMode, RETAINED, slotPick } from "./reassociate";
import { DRAG_THRESHOLD, LatestRequest, listsAt, residual, withAnnotationLayout, withDimensionLayout, type DragAsk, type DragLayout } from "./dragPreview";
import { openReassociate, reassociateClick } from "./reassociateCommands";
import { sketchCurves, sketchLoop, withinSketch } from "./sketchModel";
import { activeSketchView, attachSheetWindow, fetchSketches, moveSketchDimension, ownerToSheet, referenceEdge, setActiveSketchView, setConstraintSymbols, sheetViewChanged, sketchOwner, takesEdge, type SketchOwner } from "./sketch";
import { annotationClick, annotationMove, automaticCenterlines, chooseTolerance, fetchAnnotations, moveAnnotation, openAnnotationEdit, openDimensionEdit, removeAnnotation, resetAnnotationPicks } from "./annotations/commands";

const PAPER = "#ffffff";
const INK = "#000000";
const CATEGORIES: CurveCategory[] = ["hiddenSmooth", "hiddenSilhouette", "hiddenSharp", "visibleSmooth", "visibleSilhouette", "visibleSharp"];
const SELECTED = "#e8730c";
const PRESELECTED = "#3b82f6";
/** How far the cursor reaches for an object, in pixels of the window. */
const PICK_PIXELS = 7;
/** The radius of a balloon on the sheet, in millimetres, as the engine draws it: a click this near its centre is on it. */
const BALLOON_REACH = 5;
/** How near, in pixels, a dragged view snaps to the edge or centre line of another. */
const SNAP_PIXELS = 8;
/** How far the border of a view stands off what it shows, in sheet millimetres. */
const BORDER_GAP = 4;
// As `shadingSeam` in the exports, whose comment says why the shading is also drawn with `crispEdges`.
const SHADING_SEAM = 0.05;

/** The faces of a shaded view, back to front; a polygon with `rings` is filled by the even-odd rule. Kept while the engine sends the same polygons. */
const Shading = memo(function Shading({ polygons, height }: { polygons: ShadingPolygon[]; height: number }) {
  const ring = (points: Vec2[]) => points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${height - y}`).join(" ") + " Z";
  return (
    <g data-shading={polygons.length} strokeWidth={SHADING_SEAM} strokeLinejoin="round" shapeRendering="crispEdges" pointerEvents="none">
      {polygons.map((polygon, index) =>
        polygon.rings ? (
          <path key={index} d={[polygon.points, ...polygon.rings].map(ring).join(" ")} fillRule="evenodd" fill={polygon.color} stroke={polygon.color} />
        ) : (
          <polygon key={index} points={polygon.points.map(([x, y]) => `${x},${height - y}`).join(" ")} fill={polygon.color} stroke={polygon.color} />
        ),
      )}
    </g>
  );
});

/** The curves of one view, each element carrying its category and its source in the model. */
function Curves({ curves, height, thick, thin, dash, prefix, visible }: { curves: Record<CurveCategory, DrawingCurve[]>; height: number; thick: number; thin: number; dash: number; prefix: string; visible?: string }) {
  const out: ReactNode[] = [];
  for (const category of CATEGORIES) {
    const hidden = isHidden(category);
    (curves[category] ?? []).forEach((curve, index) => {
      const { tag, attrs } = curveElement(curve, height);
      out.push(
        createElement(tag, {
          key: `${prefix}${category}${index}`,
          ...attrs,
          "data-category": category,
          "data-source": JSON.stringify(curve.source),
          strokeWidth: hidden ? thin : thick,
          strokeDasharray: hidden ? dashArray(dash) : undefined,
          stroke: !hidden && visible ? visible : undefined,
        }),
      );
    });
  }
  return <>{out}</>;
}

/** The frame and title block of the sheet, drawn from the list the engine also writes into the exports. */
function Frame({ frame, height, mmPerPixel }: { frame: SheetFrameList | undefined; height: number; mmPerPixel: number }) {
  if (!frame) return null;
  return (
    <g aria-label="Frame" fill="none" stroke={INK} color={INK} strokeLinecap="round" fontFamily="osifont, sans-serif">
      {frame.items.map((item, index) => {
        const { tag, attrs, text } = frameElement(item, height, false, mmPerPixel);
        return createElement(tag, { key: index, ...attrs, "data-frame": item.kind === "text" ? item.layer : undefined }, text);
      })}
    </g>
  );
}

const at3 = (value: number): number => Math.round(value * 1000) / 1000;

function arcPath(arc: NonNullable<LaidDimension["dimensionArc"]>, height: number): string {
  const point = (angle: number) => `${at3(arc.center[0] + arc.radius * Math.cos((angle * Math.PI) / 180))} ${at3(height - (arc.center[1] + arc.radius * Math.sin((angle * Math.PI) / 180)))}`;
  const span = arc.endAngle - arc.startAngle;
  return `M${point(arc.startAngle)} A${at3(arc.radius)} ${at3(arc.radius)} 0 ${span > 180 ? 1 : 0} 0 ${point(arc.endAngle)}`;
}

/** A dimension laid out: thin lines (ISO 128-2 type 01.1), filled closed arrows, its text in osifont. */
function Dimension({ laid, style, height, thin, colour, textShift, emPerCap }: { laid: DrawnDimension; style: DimensionStyle; height: number; thin: number; colour: string; textShift?: Vec2; emPerCap: number }) {
  // A band of `PICK_PIXELS` round a dimension line when zoomed out, never narrower than 2 mm of sheet when zoomed in.
  const hit = Math.max(2, PICK_PIXELS * useContext(SheetPixel));
  const y = (value: number) => at3(height - value);
  const lines = [...(laid.dimensionLine ? [laid.dimensionLine] : []), ...laid.extensionLines];
  return (
    <>
      <g fill="none" stroke={colour} strokeWidth={thin} strokeLinecap="butt">
        {lines.map((line, index) => (
          <line key={index} x1={at3(line.start[0])} y1={y(line.start[1])} x2={at3(line.end[0])} y2={y(line.end[1])} />
        ))}
        {laid.dimensionArc && <path d={arcPath(laid.dimensionArc, height)} />}
      </g>
      <g fill={colour} stroke="none">
        {laid.arrows.map((arrow, index) => (
          <polygon key={index} data-arrow points={arrowPolygon(arrow.tip, arrow.direction, style).map((point) => `${at3(point[0])},${y(point[1])}`).join(" ")} />
        ))}
      </g>
      <g transform={textShift ? `translate(${at3(textShift[0])} ${at3(-textShift[1])})` : undefined}>
        <text data-dimension-text pointerEvents="bounding-box" transform={textTransform(laid, height)} textAnchor="middle" fontSize={laid.textHeight * emPerCap} fontFamily="osifont, sans-serif" fill={colour} stroke="none">
          {laid.text}
        </text>
        {(laid.textParts ?? []).map((part, index) => (
          <text key={index} data-dimension-part pointerEvents="bounding-box" transform={textTransform({ textPosition: part.position, textAngle: laid.textAngle }, height)} fontSize={part.height * emPerCap} fontFamily="osifont, sans-serif" fill={colour} stroke="none">
            {part.text}
          </text>
        ))}
        {laid.symbolArc && <path data-arc-symbol d={arcPath(laid.symbolArc, height)} fill="none" stroke={colour} strokeWidth={thin} />}
        {laid.textFrame && <polygon data-dimension-frame points={laid.textFrame.map((point) => `${at3(point[0])},${y(point[1])}`).join(" ")} fill="none" stroke={colour} strokeWidth={thin} />}
      </g>
      <g data-hit fill="none" stroke="transparent" strokeWidth={hit}>
        {lines.map((line, index) => (
          <line key={index} x1={at3(line.start[0])} y1={y(line.start[1])} x2={at3(line.end[0])} y2={y(line.end[1])} />
        ))}
        {laid.dimensionArc && <path d={arcPath(laid.dimensionArc, height)} />}
        {laid.symbolArc && <path transform={textShift ? `translate(${at3(textShift[0])} ${at3(-textShift[1])})` : undefined} d={arcPath(laid.symbolArc, height)} />}
      </g>
    </>
  );
}

type DrawnDimension = Pick<LaidDimension, "text" | "textPosition" | "textAngle" | "textHeight" | "dimensionLine" | "dimensionArc" | "symbolArc" | "extensionLines" | "arrows" | "textParts" | "textFrame">;

/** The object the cursor designates in a dimension command, drawn over its view: the curve, and the end or centre. */
function PickMark({ pick, height, colour, width }: { pick: CurvePick; height: number; colour: string; width: number }) {
  const { tag, attrs } = curveElement(pick.curve, height);
  const snap = pick.snap;
  const size = 1.2;
  return (
    <g data-pick={snap ? snap.kind : "curve"} fill="none" stroke={colour} strokeWidth={width}>
      {!snap && createElement(tag, attrs)}
      {snap?.kind === "end" && <rect x={snap.at[0] - size} y={height - snap.at[1] - size} width={2 * size} height={2 * size} />}
      {snap?.kind === "center" && (
        <>
          <circle cx={snap.at[0]} cy={height - snap.at[1]} r={size} />
          <line x1={snap.at[0] - 2 * size} y1={height - snap.at[1]} x2={snap.at[0] + 2 * size} y2={height - snap.at[1]} />
          <line x1={snap.at[0]} y1={height - snap.at[1] - 2 * size} x2={snap.at[0]} y2={height - snap.at[1] + 2 * size} />
        </>
      )}
    </g>
  );
}

/** A snap point under the cursor, marked as Inferred Point marks it: a circle with a cross for a centre, a triangle for a middle, a square for an end. */
function SnapMark({ snap, height, width }: { snap: CutSnap; height: number; width: number }) {
  const [x, y] = [snap.at[0], height - snap.at[1]];
  const size = 1.2;
  return (
    <g data-snap={snap.kind} strokeWidth={width}>
      {snap.kind === "center" && (
        <>
          <circle cx={x} cy={y} r={size} />
          <line x1={x - 2 * size} y1={y} x2={x + 2 * size} y2={y} />
          <line x1={x} y1={y - 2 * size} x2={x} y2={y + 2 * size} />
        </>
      )}
      {snap.kind === "mid" && <polygon points={`${x - size},${y + size} ${x + size},${y + size} ${x},${y - size}`} />}
      {snap.kind === "end" && <rect x={x - size} y={y - size} width={2 * size} height={2 * size} />}
    </g>
  );
}

/** The text of a dimension of a finished sketch dragged, `view` null for the sheet's sketch. */
interface SketchTextDrag {
  view: number | null;
  constraint: number;
  from: Vec2;
  delta: Vec2;
}

interface TextDrag {
  id: number;
  /** The member of a set dragged by its text. */
  member?: number | undefined;
  from: Vec2;
  delta: Vec2;
}

interface Drag {
  view: number;
  from: Vec2;
  delta: Vec2;
  /** The help lines of the other views the drag snapped to. */
  lines: AlignLine[];
}

const rgb = (colours: Float32Array, index: number): string => `rgb(${Math.round(colours[index]! * 255)},${Math.round(colours[index + 1]! * 255)},${Math.round(colours[index + 2]! * 255)})`;

/** The sketch being edited, drawn as the part sketcher draws it, in the colours of a light background: the sheet is paper. */
function EditedSketch({ session, owner, height, mmPerPixel }: { session: SketchSession; owner: SketchOwner; height: number; mmPerPixel: number }) {
  const drawn = buildDrawing(session, mmPerPixel / (owner.frame?.scale ?? 1), lightTheme.graphics);
  const at = (positions: Float32Array, index: number): string => {
    const [x, y] = ownerToSheet(owner, [positions[index]!, positions[index + 1]!]);
    return `${Math.round(x * 1e4) / 1e4} ${Math.round((height - y) * 1e4) / 1e4}`;
  };
  const strokes = drawn.strokes.flatMap((batch, number) => {
    const paths = new Map<string, string[]>();
    for (let k = 0; k + 5 < batch.positions.length; k += 6) {
      const colour = rgb(batch.colours, k);
      paths.set(colour, [...(paths.get(colour) ?? []), `M${at(batch.positions, k)}L${at(batch.positions, k + 3)}`]);
    }
    return [...paths].map(([colour, parts]) => (
      <path key={`${number}:${colour}`} d={parts.join("")} stroke={colour} strokeWidth={batch.width * mmPerPixel} strokeDasharray={batch.dashed ? `${4 * mmPerPixel} ${3 * mmPerPixel}` : undefined} />
    ));
  });
  const fills = drawn.fills.flatMap((batch, number) => {
    const paths = new Map<string, string[]>();
    for (let k = 0; k + 8 < batch.positions.length; k += 9) {
      const colour = rgb(batch.colours, k);
      paths.set(colour, [...(paths.get(colour) ?? []), `M${at(batch.positions, k)}L${at(batch.positions, k + 3)}L${at(batch.positions, k + 6)}Z`]);
    }
    return [...paths].map(([colour, parts]) => <path key={`${number}:${colour}`} d={parts.join("")} fill={colour} fillOpacity={batch.opacity} stroke="none" />);
  });
  const points: ReactNode[] = [];
  for (let k = 0; k + 2 < drawn.points.positions.length; k += 3) {
    const [x, y] = at(drawn.points.positions, k).split(" ").map(Number) as [number, number];
    points.push(<circle key={k} cx={x} cy={y} r={3 * mmPerPixel} fill={rgb(drawn.points.colours, k)} stroke="none" />);
  }
  return (
    <g
      aria-label="Sketch being edited"
      data-sketch-editing={owner.view ?? "sheet"}
      data-sketch-curves={drawnEntities(session.data).filter((entity) => entity.type !== "point").length}
      data-sketch-regions={drawn.regions ?? 0}
      data-sketch-curve-states={JSON.stringify(drawn.curveStates ?? {})}
      fill="none"
      strokeLinecap="round"
      pointerEvents="none"
    >
      {fills}
      {strokes}
      {points}
    </g>
  );
}

/** The sheet of a drawing window: the paper, its frame and title block, its views, the previews of the view commands. */
export function DrawingSheetWindow({ doc, active }: { doc: number; active: boolean }) {
  const kept = useDrawingUi("kept")[doc];
  const allCurves = useDrawingUi("curves");
  const selected = useDrawingUi("selected");
  const alsoViews = useDrawingUi("alsoViews");
  const clipboard = useDrawingUi("viewClipboard");
  const hover = useDrawingUi("hover");
  const command = useDrawingUi("command");
  const allDimensions = useDrawingUi("dimensions");
  const allFrames = useDrawingUi("frames");
  const allAnnotations = useDrawingUi("annotations");
  const allSketches = useDrawingUi("sketches");
  const sketchViews = useDrawingUi("sketchView");
  const editingText = useDrawingUi("editingText");
  const editingMember = useDrawingUi("editingMember");
  useDrawingUi("sheetOf");
  useDrawingUi("previews");
  useDrawingUi("outOfDate");
  const svgRef = useRef<SVGSVGElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const sketchSession = useApp("sketch");
  const [zoom, setZoom] = useState<{ key: string; box: Rect } | null>(null);
  const [size, setSize] = useState<[number, number]>([0, 0]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [textDrag, setTextDrag] = useState<TextDrag | null>(null);
  const [annotationDrag, setAnnotationDrag] = useState<TextDrag | null>(null);
  const [sketchTextDrag, setSketchTextDrag] = useState<SketchTextDrag | null>(null);
  // The engine lays out what is dragged at each move, as the move on release will: lines, arrows and leaders follow live.
  const [dragLayout, setDragLayout] = useState<DragLayout | null>(null);
  // After release, the last layout stays drawn until the lists laid out after the move replace it.
  const [settling, setSettling] = useState<{ drag: TextDrag & { kind: DragAsk["kind"] }; layout: DragLayout | null; lists: [unknown, unknown] } | null>(null);
  const [layouts] = useState(() => new LatestRequest<DragAsk, DragLayout>(layDragged, (_asked, layout) => setDragLayout(layout)));
  const [pickHover, setPickHover] = useState<CurvePick | null>(null);
  const [cutHover, setCutHover] = useState<CutSnap | null>(null);
  /** A handle of the section line edited being dragged: a cut segment by its index, or the arrows. */
  const [cutDrag, setCutDrag] = useState<number | "arrow" | null>(null);
  const [breakCursor, setBreakCursor] = useState<Vec2 | null>(null);
  const [depthHover, setDepthHover] = useState<{ at: Vec2 } | null>(null);
  const pan = useRef<{ x: number; y: number } | null>(null);
  const drawing = kept?.drawing;
  const revision = kept?.revision ?? 0;
  const sheet = drawing ? shownSheet(doc, drawing) : undefined;
  const views = drawing && sheet ? drawing.views.filter((view) => view.sheet === sheet.id) : [];
  const viewIds = views.map((view) => view.id).join(",");

  useEffect(() => {
    if (drawing && sheet) fetchCurves(doc, views, revision);
    // `viewIds` stands for `views`, rebuilt at each render.
  }, [doc, revision, viewIds, sheet?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (drawing && sheet) fetchDimensions(doc, sheet.id, revision);
    if (drawing && sheet) fetchFrame(doc, sheet.id, revision);
    if (drawing && sheet) fetchAnnotations(doc, sheet.id, revision);
    if (drawing && sheet) fetchSketches(doc, sheet.id, revision);
    if (drawing) fetchOutOfDate(doc, revision);
  }, [doc, revision, sheet?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Another sheet, or the sheet resized, is fitted again.
  const sheetKey = sheet ? `${sheet.id}:${sheet.width}x${sheet.height}` : "";
  const fitted = (): Rect => (sheet ? fitBox(sheet.width, sheet.height) : { x: 0, y: 0, width: 1, height: 1 });
  const box = zoom?.key === sheetKey ? zoom.box : null;
  const setBox = (update: (current: Rect) => Rect) => setZoom((held) => ({ key: sheetKey, box: update(held?.key === sheetKey ? held.box : fitted()) }));

  const editing = sketchSession ? sketchOwner() : null;
  const sketchingHere = active && editing !== null && editing.doc === doc && editing.sheet === sheet?.id;
  /** The pointer in the coordinates of the sheet window, which those of the sketch overlay are. */
  const pointerOf = (event: { clientX: number; clientY: number; button: number; shiftKey: boolean; ctrlKey: boolean; altKey: boolean }): PointerInfo => {
    const area = areaRef.current?.getBoundingClientRect();
    return { x: event.clientX - (area?.left ?? 0), y: event.clientY - (area?.top ?? 0), button: event.button, shift: event.shiftKey, ctrl: event.ctrlKey, alt: event.altKey };
  };

  useEffect(() => {
    const svg = svgRef.current;
    const area = areaRef.current;
    if (!active || !svg || !area || !sheet) return;
    attachSheetWindow({ svg, area, height: sheet.height });
    return () => attachSheetWindow(null);
  }, [active, sheetKey, Boolean(drawing)]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (sketchingHere) sheetViewChanged();
  }, [zoom, size, sketchingHere]);

  /** A point of the window in sheet millimetres, y up. */
  const toSheet = (clientX: number, clientY: number): Vec2 | null => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix || !sheet) return null;
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return [point.x, sheet.height - point.y];
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const matrix = svg.getScreenCTM();
      if (!matrix) return;
      const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      const away = store.get().preferences.wheelZoomIn === "away";
      const zoomIn = away ? event.deltaY < 0 : event.deltaY > 0;
      setBox((current) => zoomedBox(current, [at.x, at.y], zoomIn ? 1 / 1.2 : 1.2));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [sheetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const measure = () => setSize((held) => (held[0] === svg.clientWidth && held[1] === svg.clientHeight ? held : [svg.clientWidth, svg.clientHeight]));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [sheetKey]);

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement | null)?.closest("input, select, textarea")) return;
      // A sketch open has the keys of the sketcher.
      if (store.get().sketch) return;
      const ui = drawingUi.get();
      if (event.key === "Escape" && (ui.command || ui.selected)) {
        if (ui.command?.kind === "dimension" && resetDimensionPicks()) setPickHover(null);
        else if (ui.command?.kind === "annotation" && resetAnnotationPicks()) setPickHover(null);
        else if (ui.command) closeCommand();
        else drawingUi.set({ selected: null });
      } else if (event.key === "Enter" && ui.command?.kind === "dimension" && ui.command.set !== "none") {
        placeDimensionHere();
      } else if (event.key === "Delete" && ui.selected?.kind === "view") {
        removeViews(selectedViews());
      } else if (event.key === "Enter" && ui.command?.kind === "align") {
        endViewPicks();
      } else if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !ui.command && "cxv".includes(event.key.toLowerCase()) && !window.getSelection()?.toString()) {
        // Taken even with nothing to act on, so that the status says so rather than a hidden window's own copy and paste acting.
        const key = event.key.toLowerCase();
        if (key === "c") copyViews();
        else if (key === "x") cutViews();
        else pasteViews();
      } else if (event.key === "Delete" && ui.selected?.kind === "dimension") {
        removeDimension(ui.selected.id);
      } else if (event.key === "Delete" && ui.selected?.kind === "annotation") {
        removeAnnotation(ui.selected.id);
      } else if (event.key === "f" && !event.ctrlKey && !event.metaKey && !event.altKey && sheet) {
        setZoom(null);
      } else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, sheet]);

  if (!drawing) return null;
  if (!sheet) {
    return (
      <div data-testid="drawing-sheet" className="absolute inset-0 z-[1] flex items-center justify-center bg-[var(--chrome)] text-sm text-[var(--text-dim)]">
        {t("The drawing has no sheet: New Sheet adds one")}
      </div>
    );
  }
  const weights = lineWeights(sheet.width, sheet.height);
  // The last frame stays until that of the new revision arrives, so that the sheet does not blink.
  const frame = allFrames[dimensionsKey(doc, sheet.id, revision)] ?? Object.entries(allFrames).find(([name]) => name.startsWith(`${doc}:${sheet.id}:`))?.[1];
  // ISO 3098: a text height is that of the capitals; before the engine answers, osifont's ratio.
  const emPerCap = frame?.emPerCap ?? 1.3518;
  const view = box ?? fitted();
  // preserveAspectRatio "meet": the larger ratio is the one shown.
  const mmPerPixel = size[0] > 0 && size[1] > 0 ? Math.max(view.width / size[0], view.height / size[1]) : 0;
  const ink = (width: number) => screenStroke(width, mmPerPixel);
  const thick = ink(weights.thick);
  const thin = ink(weights.thin);
  const y = (value: number) => sheet.height - value;
  const curvesOf = (id: number) => {
    const shown = drawing.views.find((each) => each.id === id);
    return shown ? curvesForView(allCurves, doc, shown, revision) : undefined;
  };

  const dimensionList = listsAt(allDimensions, doc, sheet.id, revision);
  const laidDimensions = dimensionList?.dimensions ?? [];
  /** The sheet millimetres a few pixels of the window cover. */
  const pixels = (count: number): number => count / (svgRef.current?.getScreenCTM()?.a || 1);
  const laidSketchOf = (view: number) => sketchList?.sketches.find((laid) => laid.view === view);
  /** The view whose sketch spans the point, for a region closed by sketch curves outside the view's own outline. */
  const sketchViewAt = (at: Vec2): number | null => sketchList?.sketches.find((laid) => laid.view !== undefined && withinSketch(laid, at))?.view ?? null;
  /** The loop of the view's sketch through the curve of it under the cursor, for a break-out boundary. */
  const sketchLoopAt = (view: number, at: Vec2) => {
    const laid = laidSketchOf(view);
    const near = laid ? pickNear([{ view, curves: sketchCurves(laid) }], at, pixels(PICK_PIXELS), false) : null;
    const source = near?.curve.source;
    return laid && source && "sketch" in source ? sketchLoop(laid.entities, source.sketch) : null;
  };
  const pickAt = (at: Vec2): CurvePick | null => {
    const callout = command?.kind === "annotation" && command.annotation === "holeCallout";
    const boundaryCurves = command?.kind === "annotation" && isHatchKind(command.annotation) && command.hatchMode === "curves";
    const pickable = views.flatMap((each) => {
      const curves = curvesOf(each.id);
      if (!curves) return [];
      const all = CATEGORIES.flatMap((category) => curves.curves[category] ?? []);
      const sketched = laidSketchOf(each.id);
      return [{ view: each.id, curves: callout ? all.filter(calloutCurve) : boundaryCurves && sketched ? [...all, ...sketchCurves(sketched)] : all }];
    });
    const near = pickNear(
      pickable,
      at,
      pixels(PICK_PIXELS),
      // A chamfer is a short line whose end snaps would win over it; Chamfer, Thickness and Arc Length take whole curves only.
      !(command?.kind === "dimension" && curvesOnly(command.name)),
    );
    if (near || !callout) return near;
    return holeAround(pickable, at);
  };
  const dimensionUnder = (target: EventTarget | null): number | null => {
    const found = (target as Element | null)?.closest?.("[data-dimension]");
    return found ? Number(found.getAttribute("data-dimension")) : null;
  };
  const sketchDimensionUnder = (target: EventTarget | null): { view: number | null; constraint: number } | null => {
    const found = (target as Element | null)?.closest?.("[data-sketch-dimension]");
    if (!found) return null;
    const owner = found.closest("[data-sketch]")?.getAttribute("data-sketch");
    return { view: owner === "sheet" || !owner ? null : Number(owner), constraint: Number(found.getAttribute("data-sketch-dimension")) };
  };
  const laidSketchFor = (view: number | null) => sketchList?.sketches.find((laid) => (view === null ? laid.view === undefined : laid.view === view));
  const symbolsItem = (view: number | null): MenuItem[] => {
    const laid = laidSketchFor(view);
    return laid ? [{ label: "Display Constraint Symbols", checked: laid.constraintSymbols === true, action: () => void setConstraintSymbols(doc, laid, !laid.constraintSymbols) }] : [];
  };
  /** Which member of a set is under the cursor; undefined for a dimension of its own. */
  const memberUnder = (target: EventTarget | null): number | undefined => {
    const member = (target as Element | null)?.closest?.("[data-dimension]")?.getAttribute("data-member");
    return member === null || member === undefined ? undefined : Number(member);
  };
  const editText = (id: number, member: number | undefined) => drawingUi.set({ selected: { kind: "dimension", id }, editingText: id, editingMember: member ?? null });
  const annotationList = listsAt(allAnnotations, doc, sheet.id, revision);
  const laidAnnotations = annotationList?.annotations ?? [];
  const sketchList = listsAt(allSketches, doc, sheet.id, revision);
  const sketchingIn = sketchViews[doc] !== undefined ? activeSketchView(doc) : null;
  const startDrag = () => {
    layouts.stop();
    setDragLayout(null);
    setSettling(null);
  };
  const dragged = textDrag ? { ...textDrag, kind: "dimension" as const } : annotationDrag ? { ...annotationDrag, kind: "annotation" as const } : null;
  const liveLayout = dragged && dragLayout?.kind === dragged.kind && dragLayout.id === dragged.id ? dragLayout : null;
  // The two lists land separately: the layout stays until both have, or the one still old would jump back for a moment.
  const settled = !dragged && settling && (settling.lists[0] === dimensionList || settling.lists[1] === annotationList) ? settling : null;
  const shownDrag = dragged ?? settled?.drag ?? null;
  const shownLayout = dragged ? liveLayout : (settled?.layout ?? null);
  const drawnDimensions = withDimensionLayout(laidDimensions, shownLayout);
  const drawnAnnotations = withAnnotationLayout(laidAnnotations, shownLayout);
  const dragShift = shownDrag ? residual(shownDrag.delta, shownLayout) : null;
  const dimensionMenu = (id: number, member?: number): MenuItem[] => {
    const laid = laidDimensions.find((each) => each.id === id && each.member === member);
    const current = laid?.tolerance?.type ?? "none";
    // A retained dimension can only be moved, deleted, hidden or reassociated.
    if (laid?.state === "retained") {
      return [
        { label: "Reassociate…", primary: true, action: () => openReassociate("dimension", id) },
        { label: "Delete", icon: "delete", shortcut: "Delete", action: () => removeDimension(id) },
      ];
    }
    // A set has no tolerance or appended text of its own, nor a chamfer dimension: the engine refuses them.
    if (laid?.set !== undefined || laid?.type === "chamfer") {
      const other = laid.set === "chain" ? "baseline" : laid.set === "baseline" ? "chain" : null;
      return [
        { label: "Edit Text", primary: true, action: () => editText(id, member) },
        ...(other ? [{ label: other === "baseline" ? "Convert to Baseline" : "Convert to Chain", action: () => convertDimensionSet(id, other) }] : []),
        { label: "Delete", icon: "delete", shortcut: "Delete", action: () => removeDimension(id) },
      ];
    }
    return [
      { label: "Edit…", primary: true, action: () => laid && openDimensionEdit(laid) },
      { label: "Edit Text", action: () => drawingUi.set({ selected: { kind: "dimension", id }, editingText: id }) },
      { label: "Edit Appended Text…", action: () => laid && openDimensionEdit(laid) },
      { label: "Tolerance", children: TOLERANCE_TYPES.filter(([type]) => type !== "fit" || takesFit(laid?.type)).map(([type, label]) => ({ label, checked: type === current, action: () => laid && chooseTolerance(laid, type) })) },
      { label: "Delete", icon: "delete", shortcut: "Delete", action: () => removeDimension(id) },
    ];
  };
  const annotationMenu = (id: number): MenuItem[] => {
    const laid = laidAnnotations.find((each) => each.id === id);
    if (laid?.state === "retained") {
      return [
        ...(reassociableMode(laid.kind, laid.attachedTo !== undefined) !== null ? [{ label: "Reassociate…", primary: true, action: () => openReassociate("annotation", id) }] : []),
        { label: "Delete", icon: "delete" as const, shortcut: "Delete", action: () => removeAnnotation(id) },
      ];
    }
    return [
      { label: "Edit…", primary: true, action: () => laid && openAnnotationEdit(laid) },
      ...(laid?.kind === "revisionTable" ? [{ label: "Add Revision", action: () => addRevision() }] : []),
      ...(laid?.placed ? [{ label: "Return Above Title Block", action: () => returnTable(id) }] : []),
      { label: "Delete", icon: "delete", shortcut: "Delete", action: () => removeAnnotation(id) },
    ];
  };

  /** Right-click on a view, as far as Monge3D honours it. */
  const viewMenu = (id: number): MenuItem[] => {
    const chosen = viewsForMenu(id);
    if (chosen.length > 1) {
      return [
        { label: "View Alignment…", action: () => startViewAlignment(chosen) },
        { label: "Update", action: () => updateViews(chosen) },
        { label: "Cut", shortcut: "Ctrl+X", action: () => cutViews(chosen) },
        ...(canCopyAll(views, chosen) ? [{ label: "Copy", shortcut: "Ctrl+C", action: () => copyViews(chosen) }] : []),
        { label: "Delete", icon: "delete", shortcut: "Delete", action: () => removeViews(chosen) },
      ];
    }
    const type = views.find((each) => each.id === id)?.type;
    const detail = type === "detail";
    // Off its parent's sheet a view cannot be placed against its parent, which the edit commands do.
    const apart = isApart(views.find((each) => each.id === id) ?? {});
    return [
      ...(type === "section" && !apart ? [{ label: "Edit…", primary: true, action: () => editSectionView(id) }] : []),
      ...(type === "projected" && !apart && views.find((each) => each.id === id)?.direction ? [{ label: "Edit…", primary: true, action: () => editProjectedView(id) }] : []),
      ...(detail ? [{ label: "Edit…", primary: true, action: () => editDetailView(id) }] : []),
      ...(detail
        ? []
        : [
            { label: "Add Projected View", action: () => startProjectedView(id) },
            { label: "Add Detail View", action: () => startDetailView(id) },
            { label: "Add Section View", action: () => startSectionView(id) },
            { label: "Add Half Section View", action: () => startSectionView(id, "half") },
          ]),
      ...(views.find((each) => each.id === id) ? breakMenuItems(views.find((each) => each.id === id)!) : []),
      ...(tableOf("partsList") !== null ? [{ label: "Show Balloon", action: () => autoBalloon(id) }] : []),
      { label: "Automatic Centerline", action: () => automaticCenterlines([id]) },
      ...((drawing?.sheets.length ?? 0) > 1 ? [{ label: "Move to Sheet…", action: () => openMoveViewDialog(id) }] : []),
      ...(views.find((each) => each.id === id && canCopyView(each)) ? [{ label: "Copy View…", action: () => openMoveViewDialog(id, true) }] : []),
      { label: "View Alignment…", action: () => startViewAlignment([id]) },
      sketchingIn === id ? { label: "Active Sketch View: Sheet", action: () => setActiveSketchView(doc, null) } : { label: "Active Sketch View", action: () => setActiveSketchView(doc, id) },
      ...symbolsItem(id),
      { label: "Update", action: () => updateViews([id]) },
      { label: "Cut", shortcut: "Ctrl+X", action: () => cutViews([id]) },
      ...(canCopyAll(views, [id]) ? [{ label: "Copy", shortcut: "Ctrl+C", action: () => copyViews([id]) }] : []),
      { label: "Delete", icon: "delete", shortcut: "Delete", action: () => removeView(id) },
    ];
  };
  /** The point of a view's curves a cut or a boundary snaps to near the cursor. */
  const cutSnap = (view: number, at: Vec2): CutSnap | null => {
    const curves = curvesOf(view);
    return curves ? snapCutPoint(CATEGORIES.flatMap((category) => curves.curves[category] ?? []), at, pixels(PICK_PIXELS * 1.5)) : null;
  };

  /** What a click of the section or detail command would snap to at `at`: on the parent for a cut point, on any view for a detail centre. */
  const cutSnapFor = (at: Vec2): CutSnap | null => {
    if (command?.kind === "section" && command.parent !== null && (takesPoint(command) || command.editing !== null)) {
      const curves = curvesOf(command.parent);
      return curves && within(curves.bounds, at, BORDER_GAP) ? cutSnap(command.parent, at) : null;
    }
    if (command?.kind === "detail" && command.center === null) {
      const hit = hitView(at);
      return hit === null ? null : cutSnap(hit, at);
    }
    return null;
  };

  const shownCurves = (): DrawingCurve[] =>
    views.flatMap((each) => {
      const curves = curvesOf(each.id);
      return curves ? CATEGORIES.flatMap((category) => curves.curves[category] ?? []) : [];
    });

  const hitView = (at: Vec2): number | null => {
    let best: { id: number; area: number } | null = null;
    for (const each of views) {
      const curves = curvesOf(each.id);
      if (!curves) continue;
      const { min, max } = curves.bounds;
      if (at[0] < min[0] - BORDER_GAP || at[0] > max[0] + BORDER_GAP || at[1] < min[1] - BORDER_GAP || at[1] > max[1] + BORDER_GAP) continue;
      const area = (max[0] - min[0] + 1) * (max[1] - min[1] + 1);
      if (!best || area < best.area) best = { id: each.id, area };
    }
    return best?.id ?? null;
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!active) return;
    if (event.button === 1) {
      event.preventDefault();
      pan.current = { x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (event.button !== 0) return;
    const at = toSheet(event.clientX, event.clientY);
    if (!at) return;
    if (sketchingHere && editing) {
      const pointer = pointerOf(event);
      if (referenceEdge(editing.view !== null ? pickAt(at) : null, pointer.x, pointer.y)) setPickHover(null);
      event.currentTarget.setPointerCapture(event.pointerId);
      return app.sketchPointer("down", pointer);
    }
    if (command?.kind === "base") return placeBaseView(command, sheet, at);
    if (command?.kind === "viewSettings" && command.picking !== null) return pickAssemblyCurve(pickAt(at)?.curve.source ?? null);
    if (command?.kind === "align") {
      const pick = command.step === "views" ? null : pickAt(at);
      return alignClick({ view: hitView(at), at: pick?.snap?.at ?? at, line: pick?.curve.type === "line" ? [pick.curve.start, pick.curve.end] : null });
    }
    // Ctrl+click places a set over the geometry, or by the outline of the view, without picking.
    if (command?.kind === "dimension") return dimensionClick(event.ctrlKey ? null : pickAt(at), at);
    // The annotation being edited is still dragged, as its dialog says, the dialog left open.
    if (command?.kind === "annotation" && command.id !== null && annotationUnder(event.target) === command.id) {
      const laid = laidAnnotations.find((each) => each.id === command.id);
      if (laid && movable(laid)) {
        startDrag();
        setAnnotationDrag({ id: laid.id, from: at, delta: [0, 0] });
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
    }
    if (command?.kind === "annotation") {
      const balloon = laidAnnotations.find((each) => each.kind === "balloon" && each.origin && Math.hypot(at[0] - each.origin[0], at[1] - each.origin[1]) <= BALLOON_REACH);
      return annotationClick(pickAt(at), at, dimensionUnder(event.target), hitView(at) ?? (isHatchKind(command.annotation) ? sketchViewAt(at) : null), balloon?.id ?? null);
    }
    if (command?.kind === "reassociate") {
      setPickHover(null);
      return reassociateClick(pickAt(at), at);
    }
    const annotation = command ? null : annotationUnder(event.target);
    if (annotation !== null) {
      drawingUi.set({ selected: { kind: "annotation", id: annotation } });
      const laid = laidAnnotations.find((each) => each.id === annotation);
      if (laid && movable(laid)) {
        startDrag();
        setAnnotationDrag({ id: annotation, from: at, delta: [0, 0] });
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      return;
    }
    const sketchDimension = command ? null : sketchDimensionUnder(event.target);
    if (sketchDimension) {
      setSketchTextDrag({ ...sketchDimension, from: at, delta: [0, 0] });
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    const dimension = command ? null : dimensionUnder(event.target);
    if (dimension !== null) {
      drawingUi.set({ selected: { kind: "dimension", id: dimension } });
      startDrag();
      setTextDrag({ id: dimension, member: memberUnder(event.target), from: at, delta: [0, 0] });
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    const hit = hitView(at);
    if (command?.kind === "section") {
      if (command.parent === null) {
        if (hit !== null) setSectionParent(hit);
        return;
      }
      const handles = editedLine();
      if (handles) {
        const radius = pixels(PICK_PIXELS);
        const arrows = handles.sight ? arrowHandle(handles.line, handles.sight) : null;
        const index = handleAt(handles.points, at, radius);
        if (index !== null && command.segment === "remove") return removeSectionSegment(index);
        if (index !== null || (arrows && Math.hypot(arrows[0] - at[0], arrows[1] - at[1]) <= radius)) {
          setCutDrag(index ?? "arrow");
          event.currentTarget.setPointerCapture(event.pointerId);
          return;
        }
      }
      const parentCurves = curvesOf(command.parent);
      const onParent = parentCurves ? within(parentCurves.bounds, at, BORDER_GAP) : false;
      if (onParent && (takesPoint(command) || command.editing !== null)) return addSectionPoint(cutSnap(command.parent, at)?.at ?? at);
      if (command.points.length >= pointsNeeded(command.method) && command.editing === null) return placeSectionView(command, sheet, at);
      return;
    }
    if (command?.kind === "detail") {
      if (command.parent === null || command.center === null) {
        if (hit === null) return;
        const parent = views.find((each) => each.id === hit);
        if (parent?.type === "detail") return updateCommand({ error: "A detail view is not enlarged again: pick a base, projected or section view" });
        if (command.editing !== null && hit !== command.parent) return updateCommand({ error: "A detail view keeps its parent: pick its boundary on the view it enlarges" });
        updateCommand({ parent: hit, center: cutSnap(hit, at)?.at ?? at, radius: null, size: null, error: "" });
        store.set({ status: command.type === "circular" ? "Detail View: pick a point of the boundary" : command.type === "corners" ? "Detail View: pick the opposite corner" : "Detail View: pick a corner" });
        return;
      }
      if (command.type === "circular" ? command.radius === null : command.size === null) return setDetailExtent(command, at);
      if (command.editing !== null) return hit === command.parent ? updateCommand({ center: cutSnap(command.parent, at)?.at ?? at, radius: null, size: null, error: "" }) : undefined;
      return placeDetailView(command, sheet, at);
    }
    if (command?.kind === "breakOut") {
      const loop = command.view !== null && !command.closed && command.points.length === 0 ? sketchLoopAt(command.view, at) : null;
      return breakOutClick(at, hit, pixels(PICK_PIXELS * 1.5), command.closed ? depthSnap(shownCurves(), at, pixels(PICK_PIXELS * 1.5)) : null, loop);
    }
    if (command?.kind === "viewBreak") {
      if (command.view === null) return void (hit !== null && setBreakView(hit, curvesOf(hit)?.bounds));
      return viewBreakClick(at);
    }
    if (command?.kind === "projected") {
      if (command.parent === null) {
        if (hit !== null) startProjectedView(hit);
        return;
      }
      if (command.hinge === "defined" && hit === command.parent) return pickHinge(at);
      return placeProjectedView(command, sheet, at);
    }
    if (hit !== null && event.shiftKey) return removeViewFromSelection(hit);
    if (hit === null) drawingUi.set({ selected: null });
    else addViewToSelection(hit);
    if (hit !== null) {
      setDrag({ view: hit, from: at, delta: [0, 0], lines: [] });
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (pan.current) {
      const svg = svgRef.current;
      const matrix = svg?.getScreenCTM();
      if (!matrix) return;
      const dx = (event.clientX - pan.current.x) / matrix.a;
      const dy = (event.clientY - pan.current.y) / matrix.d;
      pan.current = { x: event.clientX, y: event.clientY };
      setBox((current) => ({ ...current, x: current.x - dx, y: current.y - dy }));
      return;
    }
    const at = toSheet(event.clientX, event.clientY);
    if (!at) return;
    if (sketchingHere && editing) {
      const pointer = pointerOf(event);
      app.sketchPointer("move", pointer);
      // An edge of the view sketched in is shown where a click would make it a reference.
      const pick = editing.view !== null && event.buttons === 0 ? pickAt(at) : null;
      const shown = takesEdge(pick, pointer.x, pointer.y) ? pick : null;
      if (shown?.curve !== pickHover?.curve) setPickHover(shown);
      return;
    }
    if (cutDrag !== null) {
      if (cutDrag === "arrow") updateCommand({ at });
      else moveSectionPoint(cutDrag, cutSnapFor(at)?.at ?? at);
      return;
    }
    if (sketchTextDrag) {
      setSketchTextDrag({ ...sketchTextDrag, delta: [at[0] - sketchTextDrag.from[0], at[1] - sketchTextDrag.from[1]] });
      return;
    }
    if (textDrag) {
      const delta: Vec2 = [at[0] - textDrag.from[0], at[1] - textDrag.from[1]];
      setTextDrag({ ...textDrag, delta });
      const moved = laidDimensions.find((each) => each.id === textDrag.id && each.member === textDrag.member);
      if (moved && Math.hypot(delta[0], delta[1]) > DRAG_THRESHOLD) layouts.ask({ doc, kind: "dimension", id: moved.id, member: moved.member, delta, to: [moved.position[0] + delta[0], moved.position[1] + delta[1]] });
      return;
    }
    if (annotationDrag) {
      const delta: Vec2 = [at[0] - annotationDrag.from[0], at[1] - annotationDrag.from[1]];
      setAnnotationDrag({ ...annotationDrag, delta });
      const moved = laidAnnotations.find((each) => each.id === annotationDrag.id);
      if (moved?.origin && Math.hypot(delta[0], delta[1]) > DRAG_THRESHOLD) layouts.ask({ doc, kind: "annotation", id: moved.id, delta, to: [moved.origin[0] + delta[0], moved.origin[1] + delta[1]] });
      return;
    }
    if (command?.kind === "annotation") {
      const centre = isCentreKind(command.annotation);
      const pick = centre || takesLeader(command) || command.annotation === "holeTable" ? pickAt(at) : null;
      if (pick?.curve !== pickHover?.curve || pick?.snap?.point !== pickHover?.snap?.point) setPickHover(pick);
      annotationMove(at, hitView(at));
      return;
    }
    if (command?.kind === "reassociate") {
      const pick = slotPick(command.slots[command.active], pickAt(at));
      if (pick?.curve !== pickHover?.curve || pick?.snap?.point !== pickHover?.snap?.point) setPickHover(pick);
      return;
    }
    if (command?.kind === "dimension") {
      const pick = command.picks.length < picksOf(command.name, command.set).most ? pickAt(at) : null;
      if (pick?.curve !== pickHover?.curve || pick?.snap?.point !== pickHover?.snap?.point) setPickHover(pick);
      dimensionMove(at);
      return;
    }
    if (drag) {
      const dragged = views.find((each) => each.id === drag.view);
      if (!dragged) return;
      const delta = constrainedDrag(dragged, [at[0] - drag.from[0], at[1] - drag.from[1]]);
      const bounds = curvesOf(dragged.id)?.bounds;
      const carried = movingViews(drawing.views, dragged.id);
      const others = views.flatMap((each) => {
        const other = carried.has(each.id) ? undefined : curvesOf(each.id)?.bounds;
        return other ? [other] : [];
      });
      const snapped = bounds && !event.altKey ? snapViewDrag(bounds, others, delta, pixels(SNAP_PIXELS), dragAxes(dragged)) : { delta, lines: [] };
      setDrag({ ...drag, ...snapped });
      return;
    }
    if (command?.kind === "align") {
      const pick = command.step === "line" || (command.alignment === "pointToPoint" && command.step !== "views") ? pickAt(at) : null;
      if (pick?.curve !== pickHover?.curve || pick?.snap?.point !== pickHover?.snap?.point) setPickHover(pick);
    }
    if (command?.kind === "breakOut" || command?.kind === "viewBreak") {
      setBreakCursor(at);
      setDepthHover(command.kind === "breakOut" && command.closed ? depthSnap(shownCurves(), at, pixels(PICK_PIXELS * 1.5)) : null);
      return;
    }
    if (command?.kind === "section" || command?.kind === "detail") {
      const snap = cutSnapFor(at);
      if (snap?.at[0] !== cutHover?.at[0] || snap?.at[1] !== cutHover?.at[1]) setCutHover(snap);
    }
    if (command?.kind === "base" || (command?.kind === "projected" && command.parent !== null) || command?.kind === "section" || command?.kind === "detail") {
      updateCommand({ at });
      return;
    }
    const hit = hitView(at);
    if (hit !== hover) drawingUi.set({ hover: hit });
  };

  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    const panned = pan.current !== null;
    pan.current = null;
    if (sketchingHere && !panned && event.button === 0) return app.sketchPointer("up", pointerOf(event));
    if (cutDrag !== null) {
      setCutDrag(null);
      const current = drawingUi.get().command;
      if (current?.kind !== "section") return;
      if (cutDrag !== "arrow") return commitSectionLine(current);
      const handles = editedLine();
      const at = toSheet(event.clientX, event.clientY);
      if (handles?.sight && at) setSectionArrows(reversedByArrows(handles.line, handles.sight, current.reversed, at));
      return;
    }
    if (annotationDrag) {
      setAnnotationDrag(null);
      layouts.stop();
      const moved = laidAnnotations.find((each) => each.id === annotationDrag.id);
      if (moved?.origin && Math.hypot(annotationDrag.delta[0], annotationDrag.delta[1]) > DRAG_THRESHOLD) {
        setSettling({ drag: { ...annotationDrag, kind: "annotation" }, layout: liveLayout, lists: [dimensionList, annotationList] });
        void moveAnnotation(moved.id, [moved.origin[0] + annotationDrag.delta[0], moved.origin[1] + annotationDrag.delta[1]]).then((took) => {
          if (!took) setSettling(null);
        });
      }
      return;
    }
    if (sketchTextDrag) {
      setSketchTextDrag(null);
      const laid = laidSketchFor(sketchTextDrag.view);
      if (laid && Math.hypot(sketchTextDrag.delta[0], sketchTextDrag.delta[1]) > DRAG_THRESHOLD) void moveSketchDimension(doc, laid, sketchTextDrag.constraint, sketchTextDrag.delta);
      return;
    }
    if (textDrag) {
      setTextDrag(null);
      layouts.stop();
      const moved = laidDimensions.find((each) => each.id === textDrag.id && each.member === textDrag.member);
      if (moved && Math.hypot(textDrag.delta[0], textDrag.delta[1]) > DRAG_THRESHOLD) {
        setSettling({ drag: { ...textDrag, kind: "dimension" }, layout: liveLayout, lists: [dimensionList, annotationList] });
        void moveDimension(moved.id, [moved.position[0] + textDrag.delta[0], moved.position[1] + textDrag.delta[1]], moved.member).then((took) => {
          if (!took) setSettling(null);
        });
      }
      return;
    }
    if (!drag) return;
    const dragged = views.find((each) => each.id === drag.view);
    setDrag(null);
    // A detail view is placed by where the centre of its boundary falls, not by the origin of the part.
    const from = dragged?.type === "detail" && dragged.origin ? dragged.origin : dragged?.frame.origin;
    if (dragged && from && Math.hypot(drag.delta[0], drag.delta[1]) > 0.5) moveView(dragged.id, [from[0] + drag.delta[0], from[1] + drag.delta[1]]);
  };

  const moving = drag ? movingViews(drawing.views, drag.view) : new Set<number>();
  const preview = (() => {
    if (command?.kind === "section" && command.at && command.parent !== null && command.points.length > 0) {
      const parent = views.find((each) => each.id === command.parent);
      const parentCurves = curvesOf(command.parent);
      if (!parent || !parentCurves || within(parentCurves.bounds, command.at, BORDER_GAP)) return null;
      const placed = sectionPlacement(command, doc, parent, sheet, revision, command.at);
      return placed && placed.projection ? { projection: placed.projection, origin: placed.origin, scale: parent.frame.scale } : null;
    }
    if (!command || (command.kind !== "base" && command.kind !== "projected") || !command.at) return null;
    if (command.kind === "base") {
      const placed = basePlacement(command, sheet, command.at);
      return placed.projection ? { projection: placed.projection, origin: placed.origin, scale: placed.scale } : null;
    }
    const parent = views.find((each) => each.id === command.parent);
    if ((command.editing ?? null) !== null) return null;
    const placed = parent && projectedCommandPlacement(command, doc, parent, sheet, revision, command.at);
    return placed && placed.projection && parent ? { projection: placed.projection, origin: placed.origin, scale: parent.frame.scale } : null;
  })();

  /** The line of a simple or stepped section edited, with its handles: its cut points and, square to a side, the way it is seen. */
  function editedLine(): { points: Vec2[]; line: Vec2[]; sight: Vec2 | null } | null {
    if (command?.kind !== "section" || command.parent === null || !lineHandles(command)) return null;
    const parent = views.find((each) => each.id === command.parent);
    const parentCurves = curvesOf(command.parent);
    const edited = views.find((each) => each.id === command.editing);
    if (!parent || !parentCurves || !edited) return null;
    const points = command.points.map((point) => viewToSheet(parent.frame, point));
    if (edited.direction) return { points, line: inclinedPolyline(points, [-edited.direction[1], edited.direction[0]], parentCurves.bounds, 4), sight: null };
    const side = edited.side ?? "below";
    return { points, line: sectionPolyline(points, side, parentCurves.bounds, 4), sight: sightOf(side, sheet?.projection === "first", command.reversed) };
  }

  const lineHandleMarks = (() => {
    const handles = editedLine();
    if (!handles) return null;
    const half = 4 * mmPerPixel;
    const arrows = handles.sight ? arrowHandle(handles.line, handles.sight) : null;
    return (
      <g data-section-handles pointerEvents="none" fill={SELECTED} stroke="none">
        {handles.points.map((point, index) => (
          <rect key={index} data-section-handle={index} x={at3(point[0] - half)} y={at3(y(point[1]) - half)} width={at3(2 * half)} height={at3(2 * half)} fillOpacity={0.85} />
        ))}
        {arrows && <circle data-section-arrows cx={at3(arrows[0])} cy={at3(y(arrows[1]))} r={at3(half * 1.2)} fillOpacity={0.85} />}
        {cutDrag === "arrow" && command?.kind === "section" && command.at && <circle cx={at3(command.at[0])} cy={at3(y(command.at[1]))} r={at3(half)} fill="none" stroke={SELECTED} strokeWidth={thin} />}
      </g>
    );
  })();

  const sectionPreview = (() => {
    if (command?.kind !== "section" || command.parent === null) return null;
    const parent = views.find((each) => each.id === command.parent);
    const parentCurves = curvesOf(command.parent);
    if (!parent || !parentCurves) return null;
    const onParent = command.at ? within(parentCurves.bounds, command.at, BORDER_GAP) : false;
    const picking = command.at && onParent && takesPoint(command);
    const snap = picking ? cutHover : null;
    const candidate = picking && command.at ? [(snap?.at ?? command.at)] : [];
    const sheetPoints = [...command.points.map((point) => viewToSheet(parent.frame, point)), ...candidate];
    // The hinge follows the cursor once it leaves the parent; on it, the line keeps the last side, below to start.
    const side = command.editing !== null ? (parent.id === command.parent ? (views.find((each) => each.id === command.editing)?.side ?? "below") : "below") : command.at && !onParent ? inferSide(viewCentre(doc, parent, revision), command.at).side : "below";
    // An inclined section edited: its line runs along its hinge, across its direction.
    const editedDirection = command.editing !== null ? views.find((each) => each.id === command.editing)?.direction : undefined;
    const line =
      command.method === "pointToPoint"
        ? sheetPoints
        : command.method === "half" || command.method === "revolved"
        ? bentPolyline(command.method, sheetPoints, side, sightOf(side, sheet.projection === "first", command.reversed), command.half, parentCurves.bounds, 4)
        : editedDirection
          ? inclinedPolyline(sheetPoints, [-editedDirection[1], editedDirection[0]], parentCurves.bounds, 4)
          : sectionPolyline(sheetPoints, side, parentCurves.bounds, 4);
    return (
      <g data-section-preview pointerEvents="none" fill="none" stroke={PRESELECTED}>
        {line.length > 1 && <path d={line.map((point, index) => `${index === 0 ? "M" : "L"}${at3(point[0])} ${at3(y(point[1]))}`).join(" ")} strokeWidth={thin} strokeDasharray={chainArray(dashUnit(weights.thin, mmPerPixel))} />}
        {sheetPoints.map((point, index) => (
          <circle key={index} cx={at3(point[0])} cy={at3(y(point[1]))} r={0.8} fill={PRESELECTED} stroke="none" />
        ))}
        {snap && <SnapMark snap={snap} height={sheet.height} width={thin} />}
      </g>
    );
  })();
  const detailPreview = (() => {
    if (command?.kind !== "detail" || !command.at) return null;
    const snap = command.center === null ? cutHover : null;
    if (command.center === null) return snap ? <g data-detail-preview pointerEvents="none" fill="none" stroke={PRESELECTED}><SnapMark snap={snap} height={sheet.height} width={thin} /></g> : null;
    const parent = views.find((each) => each.id === command.parent);
    const factor = parent ? detailScale(command, parent) / parent.frame.scale : 1;
    const placing = command.editing === null;
    if (command.type !== "circular") {
      const cursor = command.at;
      const dx = cursor[0] - command.center[0];
      const dy = cursor[1] - command.center[1];
      const size: Vec2 = command.size ?? (command.type === "corners" ? [Math.abs(dx), Math.abs(dy)] : [2 * Math.abs(dx), 2 * Math.abs(dy)]);
      const centre: Vec2 = command.size || command.type === "centerCorner" ? command.center : [command.center[0] + dx / 2, command.center[1] + dy / 2];
      const box = (c: Vec2, w: number, h: number, dashed: boolean) => (
        <rect x={at3(c[0] - w / 2)} y={at3(y(c[1] + h / 2))} width={at3(w)} height={at3(h)} strokeDasharray={dashed ? "3 1.5" : undefined} />
      );
      return (
        <g data-detail-preview pointerEvents="none" fill="none" stroke={PRESELECTED} strokeWidth={thin}>
          {box(centre, size[0], size[1], false)}
          {command.size && placing && box(cursor, size[0] * factor, size[1] * factor, true)}
        </g>
      );
    }
    const radius = command.radius ?? Math.hypot(command.at[0] - command.center[0], command.at[1] - command.center[1]);
    const enlarged = parent && command.radius !== null && placing ? radius * factor : null;
    return (
      <g data-detail-preview pointerEvents="none" fill="none" stroke={PRESELECTED} strokeWidth={thin}>
        <circle cx={at3(command.center[0])} cy={at3(y(command.center[1]))} r={at3(radius)} />
        {enlarged !== null && <circle cx={at3(command.at[0])} cy={at3(y(command.at[1]))} r={at3(enlarged)} strokeDasharray="3 1.5" />}
      </g>
    );
  })();

  return (
    <div ref={areaRef} data-testid="drawing-sheet" data-sheet={sheet.id} data-sheet-size={`${sheet.width}x${sheet.height}`} className="absolute inset-0 z-[1] bg-[var(--chrome-strong)]">
      {outOfDateOf(doc, revision).sheets.includes(sheet.id) && (
        <div data-testid="sheet-out-of-date" className="pointer-events-none absolute bottom-2 left-2 z-[2] text-[12px] text-[var(--error)]">
          {sheet.name} {t("Out of Date")}
        </div>
      )}
      <svg
        ref={svgRef}
        aria-label={`Sheet ${sheet.name}`}
        role="img"
        viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
        preserveAspectRatio="xMidYMid meet"
        className={`h-full w-full ${(command && command.kind !== "sheet") || sketchingHere ? "cursor-crosshair" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => hover !== null && drawingUi.set({ hover: null })}
        onDoubleClick={(event) => {
          if (sketchingHere) return app.sketchPointer("double", pointerOf(event));
          if (event.ctrlKey) return setZoom(null);
          // The pointer captured by the press of a text drag makes the svg the target of the double-click.
          const under = document.elementFromPoint(event.clientX, event.clientY);
          const annotation = command ? null : annotationUnder(under);
          const edited = annotation === null ? undefined : laidAnnotations.find((each) => each.id === annotation);
          if (edited) return openAnnotationEdit(edited);
          const dimension = command ? null : dimensionUnder(under);
          if (dimension !== null) {
            const member = memberUnder(under);
            const laid = laidDimensions.find((each) => each.id === dimension && each.member === member);
            // A set or a chamfer dimension takes no tolerance or appended text, and a retained one is reassociated first: their text only.
            if (laid && laid.set === undefined && laid.type !== "chamfer" && laid.state !== "retained") return openDimensionEdit(laid);
            return editText(dimension, member);
          }
          const at = command ? null : toSheet(event.clientX, event.clientY);
          // As Populate on a title block.
          if (at && frame && { ...DEFAULT_BORDERS, ...sheet.borders }.titleBlock && inTitleBlock(at, sheet.width)) return openTitleBlockDialog();
          const view = at ? hitView(at) : null;
          if (view !== null) openViewSettings(view);
        }}
        onContextMenu={(event) => {
          if (sketchingHere) {
            event.preventDefault();
            return app.contextMenu(null, pointerOf(event));
          }
          const annotation = active && !command ? annotationUnder(event.target) : null;
          if (annotation !== null) {
            event.preventDefault();
            drawingUi.set({ selected: { kind: "annotation", id: annotation } });
            const main = document.querySelector("main")!.getBoundingClientRect();
            store.set({ menu: { x: Math.max(0, event.clientX - main.left), y: Math.max(0, event.clientY - main.top), items: annotationMenu(annotation) } });
            return;
          }
          const dimension = active && !command ? dimensionUnder(event.target) : null;
          const at = active && !command && dimension === null ? toSheet(event.clientX, event.clientY) : null;
          const view = at ? hitView(at) : null;
          if (dimension === null && view === null) {
            // Right-click on the sheet updates the sheet.
            if (!active || command) return;
            event.preventDefault();
            const main = document.querySelector("main")!.getBoundingClientRect();
            store.set({ menu: { x: Math.max(0, event.clientX - main.left), y: Math.max(0, event.clientY - main.top), items: [{ label: "Update", action: () => updateViews(views.map((each) => each.id)) }, ...(clipboard?.doc === doc ? [{ label: "Paste", shortcut: "Ctrl+V", action: pasteViews }] : []), ...symbolsItem(null)] } });
            return;
          }
          event.preventDefault();
          if (dimension !== null) drawingUi.set({ selected: { kind: "dimension", id: dimension } });
          const main = document.querySelector("main")!.getBoundingClientRect();
          store.set({ menu: { x: Math.max(0, event.clientX - main.left), y: Math.max(0, event.clientY - main.top), items: dimension !== null ? dimensionMenu(dimension, memberUnder(event.target)) : viewMenu(view!) } });
        }}
      >
        <SheetPixel.Provider value={mmPerPixel}>
        <rect x={0} y={0} width={sheet.width} height={sheet.height} fill={PAPER} stroke={INK} strokeWidth={thin} />
        <Frame frame={frame} height={sheet.height} mmPerPixel={mmPerPixel} />
        {views.map((each: DrawingView) => {
          const curves = curvesOf(each.id);
          const shift = moving.has(each.id) && drag ? drag.delta : null;
          const shown = (selected?.kind === "view" && selected.id === each.id) || alsoViews.includes(each.id) || (command?.kind === "align" && command.views.includes(each.id));
          const hovered = hover === each.id;
          return (
            <g key={each.id} data-view={each.id} data-view-name={each.name} data-view-type={each.type} transform={shift ? `translate(${shift[0]} ${-shift[1]})` : undefined}>
              {curves?.shading && curves.shading.length > 0 && <Shading polygons={curves.shading} height={sheet.height} />}
              <g fill="none" stroke={INK} strokeLinecap="round">
                {curves && <Curves curves={curves.curves} height={sheet.height} thick={thick} thin={thin} dash={dashUnit(weights.thin, mmPerPixel)} prefix="" visible={curves.wireColor} />}
              </g>
              {curves?.items && curves.items.length > 0 && (
                <g data-view-items fill="none" stroke={INK} color={INK} strokeLinecap="butt" fontFamily="osifont, sans-serif">
                  {curves.items.map((item, index) => {
                    const { tag, attrs, text } = frameElement(item, sheet.height, false, mmPerPixel);
                    return createElement(tag, { key: index, ...attrs, "data-layer": item.layer }, text);
                  })}
                </g>
              )}
              {curves?.pmi && curves.pmi.length > 0 && (
                <g data-view-pmi fill="none" stroke={INK} color={INK} strokeLinecap="butt" fontFamily="osifont, sans-serif">
                  {curves.pmi.map((pmi) => (
                    <g key={`${pmi.occurrence.join(".")}:${pmi.name}`} data-pmi={pmi.name}>
                      {pmi.items.map((item, index) => {
                        const { tag, attrs, text } = frameElement(item, sheet.height, false, mmPerPixel);
                        return createElement(tag, { key: index, ...attrs, "data-layer": item.layer }, text);
                      })}
                    </g>
                  ))}
                </g>
              )}
              {curves && (shown || hovered || shift) && (
                <rect
                  data-view-border={shown ? "selected" : "hover"}
                  x={curves.bounds.min[0] - BORDER_GAP}
                  y={y(curves.bounds.max[1] + BORDER_GAP)}
                  width={curves.bounds.max[0] - curves.bounds.min[0] + 2 * BORDER_GAP}
                  height={curves.bounds.max[1] - curves.bounds.min[1] + 2 * BORDER_GAP}
                  fill="none"
                  stroke={shown ? "#e8730c" : "#3b82f6"}
                  strokeWidth={ink(shown ? 0.5 : 0.35)}
                  strokeDasharray={shown ? undefined : "3 1.5"}
                />
              )}
            </g>
          );
        })}
        {dimensionList && (
          <g aria-label="Dimensions">
            {drawnDimensions.map((laid) => {
              const chosen = selected?.kind === "dimension" && selected.id === laid.id;
              const colour = chosen ? SELECTED : laid.state === "retained" ? RETAINED : INK;
              return (
                <g key={`${laid.id}:${laid.member ?? ""}`} data-dimension={laid.id} data-member={laid.member} data-set={laid.set} data-dimension-type={laid.type} data-state={laid.state} data-text={laid.text} data-value={laid.value} className={command ? undefined : "cursor-move"}>
                  <Dimension laid={laid} style={dimensionList.style} height={sheet.height} thin={thin} colour={colour} textShift={shownDrag?.kind === "dimension" && shownDrag.id === laid.id && (laid.set === undefined || shownDrag.member === laid.member) && dragShift ? dragShift : undefined} emPerCap={emPerCap} />
                </g>
              );
            })}
          </g>
        )}
        {sketchList && sketchList.sketches.length > 0 && (
          <g aria-label="Sketches" fill="none" stroke={INK} color={INK} strokeLinecap="round">
            {/* The sketch being edited is drawn by the sketcher, not as it was last laid out. */}
            {sketchList.sketches
              .filter((laid) => !(sketchingHere && editing && (editing.view === null ? laid.view === undefined : laid.view === editing.view)))
              .map((laid) => (
                <g key={laid.view === undefined ? `sheet` : `view:${laid.view}`} data-sketch={laid.view === undefined ? "sheet" : laid.view} data-sketch-curves={laid.items.length} data-sketch-solved={laid.solved}>
                  {laid.items.map((item, index) => {
                    const { tag, attrs, text } = frameElement(item, sheet.height, false, mmPerPixel);
                    return (
                      <g key={index} data-sketch-entity={(item as { entity?: number }).entity}>
                        {createElement(tag, attrs, text)}
                      </g>
                    );
                  })}
                  {laid.symbols.map((symbol, index) => (
                    <g key={`symbol:${index}`} data-sketch-symbol={symbol.kind} data-constraint={symbol.constraint} pointerEvents="none">
                      {symbol.items.map((item, at) => {
                        const { tag, attrs, text } = frameElement(item, sheet.height, false, mmPerPixel);
                        return createElement(tag, { key: at, ...attrs }, text);
                      })}
                    </g>
                  ))}
                  {dimensionList &&
                    laid.dimensions.map((shown) => {
                      const dragged = sketchTextDrag?.constraint === shown.constraint && sketchTextDrag.view === (laid.view ?? null) ? sketchTextDrag.delta : undefined;
                      return (
                        <g key={`dimension:${shown.constraint}`} data-sketch-dimension={shown.constraint} data-text={shown.text} data-reference={shown.reference || undefined} className={command ? undefined : "cursor-move"}>
                          <Dimension laid={shown} style={dimensionList.style} height={sheet.height} thin={thin} colour={INK} textShift={dragged} emPerCap={emPerCap} />
                        </g>
                      );
                    })}
                </g>
              ))}
          </g>
        )}
        {sketchingHere && editing && sketchSession && (
          <>
            <EditedSketch session={sketchSession} owner={editing} height={sheet.height} mmPerPixel={mmPerPixel} />
            {pickHover && (
              <g data-sketch-edge-hover pointerEvents="none">
                <PickMark pick={{ ...pickHover, snap: null }} height={sheet.height} colour={PRESELECTED} width={thick} />
              </g>
            )}
          </>
        )}
        {annotationList && (
          <g aria-label="Annotations">
            {drawnAnnotations.map((laid) => {
              const chosen = selected?.kind === "annotation" && selected.id === laid.id;
              const colour = chosen ? SELECTED : laid.state === "retained" ? RETAINED : INK;
              // `plain` makes a hatch of its own colour take the retained colour too.
              return <Annotation key={laid.id} laid={laid} height={sheet.height} colour={colour} shift={dragShift && ((shownDrag?.kind === "annotation" && shownDrag.id === laid.id) || (shownDrag?.kind === "dimension" && laid.attachedTo === shownDrag.id)) ? dragShift : undefined} shiftTextOnly={shownLayout !== null} interactive={!command || (command.kind === "annotation" && command.id === laid.id)} plain={chosen || laid.state === "retained"} />;
            })}
          </g>
        )}
        {command?.kind === "reassociate" && (
          <g data-reassociate-command pointerEvents="none">
            {command.picks.map((each, index) =>
              each?.pick ? (
                <PickMark key={index} pick={each.pick} height={sheet.height} colour={SELECTED} width={thick} />
              ) : each ? (
                <circle key={index} data-pick="region" cx={each.at[0]} cy={sheet.height - each.at[1]} r={1.2} fill="none" stroke={SELECTED} strokeWidth={ink(0.35)} />
              ) : null,
            )}
            {pickHover && <PickMark pick={pickHover} height={sheet.height} colour={PRESELECTED} width={thick} />}
          </g>
        )}
        {drag && drag.lines.length > 0 && (
          <g data-align-lines pointerEvents="none" stroke={PRESELECTED} strokeWidth={ink(0.35)} strokeDasharray={`${6 * mmPerPixel} ${3 * mmPerPixel}`}>
            {drag.lines.map((line, index) => (
              <line key={index} x1={line.from[0]} y1={y(line.from[1])} x2={line.to[0]} y2={y(line.to[1])} />
            ))}
          </g>
        )}
        {command?.kind === "align" && (
          <g data-align-command pointerEvents="none">
            {command.line && <line data-align-line x1={command.line[0][0]} y1={y(command.line[0][1])} x2={command.line[1][0]} y2={y(command.line[1][1])} stroke={SELECTED} strokeWidth={thick} />}
            {command.stationary && <circle data-align-point cx={command.stationary.at[0]} cy={y(command.stationary.at[1])} r={4 * mmPerPixel} fill="none" stroke={SELECTED} strokeWidth={ink(0.35)} />}
            {pickHover && <PickMark pick={pickHover} height={sheet.height} colour={PRESELECTED} width={thick} />}
          </g>
        )}
        {command?.kind === "annotation" && (
          <g data-annotation-command pointerEvents="none">
            {command.leaders.flatMap((each, index) => (each.pick ? [<PickMark key={`l${index}`} pick={each.pick} height={sheet.height} colour={SELECTED} width={thick} />] : []))}
            {command.references.map((pick, index) => (
              <PickMark key={`r${index}`} pick={{ ...pick, snap: null }} height={sheet.height} colour={SELECTED} width={thick} />
            ))}
            {pickHover && <PickMark pick={command.annotation === "centerMark" || command.annotation === "centerline" || command.annotation === "centerline3d" || command.annotation === "holeCallout" ? { ...pickHover, snap: null } : pickHover} height={sheet.height} colour={PRESELECTED} width={thick} />}
            {command.preview && command.id === null && (
              <g data-annotation-preview>
                <Annotation laid={command.preview} height={sheet.height} colour={PRESELECTED} interactive={false} />
              </g>
            )}
          </g>
        )}
        {command?.kind === "dimension" && (
          <g data-dimension-command pointerEvents="none">
            {command.picks.map((pick, index) => (
              <PickMark key={index} pick={pick} height={sheet.height} colour={SELECTED} width={thick} />
            ))}
            {pickHover && <PickMark pick={pickHover} height={sheet.height} colour={PRESELECTED} width={thick} />}
            {command.preview && command.style && (
              <g data-dimension-preview>
                {(command.preview.members ?? [command.preview]).map((member, index) => (
                  <Dimension key={index} laid={member} style={command.style!} height={sheet.height} thin={thin} colour={PRESELECTED} emPerCap={emPerCap} />
                ))}
              </g>
            )}
          </g>
        )}
        {sectionPreview}
        {lineHandleMarks}
        {(command?.kind === "breakOut" || command?.kind === "viewBreak") && (
          <BreakPreview
            command={command}
            views={views}
            boundsOf={(id) => curvesOf(id)?.bounds}
            cursor={breakCursor}
            depthHover={depthHover}
            height={sheet.height}
            thin={thin}
          />
        )}
        {detailPreview}
        {preview && (
          <g data-preview fill="none" stroke="#3b82f6" strokeLinecap="round" opacity={0.8}>
            <Curves
              curves={Object.fromEntries(Object.entries(preview.projection.curves).map(([category, list]) => [category, list.map((curve) => laidCurve(curve, preview.scale, preview.origin))])) as Record<CurveCategory, DrawingCurve[]>}
              height={sheet.height}
              thick={thick}
              thin={thin}
              dash={dashUnit(weights.thin, mmPerPixel)}
              prefix="p"
            />
          </g>
        )}
        {editingText !== null &&
          (() => {
            const laid = laidDimensions.find((each) => each.id === editingText && (each.set === undefined || each.member === (editingMember ?? 0)));
            if (!laid) return null;
            const close = () => drawingUi.set({ editingText: null });
            const override = laid.text === laid.measuredText ? "" : laid.text;
            // In sheet millimetres, just above the foot of the text, as on-screen box.
            return (
              <foreignObject x={laid.textPosition[0] - 20} y={sheet.height - laid.textPosition[1] - 7.5} width={40} height={7}>
                <input
                  key={`${laid.id}:${laid.member ?? ""}`}
                  aria-label="Dimension text"
                  title={t("Text")}
                  autoFocus
                  defaultValue={override}
                  placeholder={laid.measuredText}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      const text = event.currentTarget.value;
                      close();
                      if (text.trim() !== override) setDimensionText(laid.id, text, laid.member);
                    } else if (event.key === "Escape") close();
                    event.stopPropagation();
                  }}
                  onPointerDown={(event) => event.stopPropagation()}
                  onBlur={close}
                  style={{ width: "100%", height: "100%", fontSize: 4, padding: "0 0.5px", borderWidth: 0.3 }}
                  className="border-solid border-[var(--accent)] bg-[var(--field)] text-center text-[var(--text)] outline-none"
                />
              </foreignObject>
            );
          })()}
        </SheetPixel.Provider>
      </svg>
      {sketchingHere && (
        <>
          <SketchOverlay />
          <QuickPick />
        </>
      )}
      <div className="absolute right-2 top-2 flex gap-1 rounded-[var(--radius-button)] bg-[var(--dialog)] p-0.5 shadow-[var(--dialog-shadow)]">
        <button type="button" aria-label="Fit sheet" title={t("Fit (F)")} onClick={() => setZoom(null)} className="flex h-5 w-6 items-center justify-center rounded-[var(--radius-button)] text-[var(--muted)] hover:bg-[var(--chip)]">
          <Icon name="fit" size={14} />
        </button>
      </div>
    </div>
  );
}
