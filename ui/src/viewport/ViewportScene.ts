// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t, tm } from "../i18n/i18n";
import { chainSegments, type FlatPatternStyle } from "../app/flatPattern";
import { fontSegments, widthPixels } from "../app/objectDisplay";
import { distanceToSegment } from "../app/measureItems";
import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";

import type { BodyVisual, DatumName, Frame, LineFont, Mesh, SurfaceTexture, Vec2, Vec3 } from "../engine/types";
import type { SketchDrawing } from "../sketch/drawing";
import type { PlaneOutline, PmiText, ShownPmi } from "../app/pmiModel";
import { edgeOn, hitsPmi, readableAxes } from "./pmiView";
import { processPixels, type PixelSettings } from "../app/rasterImageModel";
import { css, hex, theme, type Rgb } from "../theme";
import { codeAt, decodePick, encodePick, MAX_PICK_ID, pickCandidates, resolvePick, samePick, writePickColour, type Pick, type PickKind } from "./picking";
import { angleAbout, dragAlong, faceFrame, placeValueBoxes, trianglesBox } from "./handles";
import { nearestOrthographic, orientationOf, quarterTurn, VIEW_ORIENTATIONS, type StandardView } from "./views";
import { cameraTurn, clampToSphere, markerInside, nearestOnSight, PIVOT_LINGER_MS, SPACE_MARKER_RADIUS, SpacePivot, type SpaceMotion } from "./spacemouse";
import { closedBodyRanges, DRAFT_COLOURS, draftClass, idBounds, placedMeshWithin, rectangleZoom, sectionFrame, sectionPlanes, sectionSegments, type ClipPlane, type SectionColour, type ViewMode, type ViewSection } from "./viewtools";
import { carriedMatrix, COMPONENT_MOTION_MS, easeMotion, interpolateMatrix, motionAllowed, sameMatrix } from "./motion";
import { orbitAbout, surfacePivot } from "./orbit";
import { borrows, disposeGeometry, drawCallsUnder, highlightOverLooks, hitMatrix, hitValue, InstancedLines, moveInstance, moveInstances, pickSlotColour, syncBatch, type Batch, type Slot } from "./instances";
import { IMAGE_LIMIT, IMAGE_TYPES, imageSize, supersample, type ImageOptions } from "./imageExport";
import { traceFrames, turntableAngle, turntableAxisVector, type FrameTracer, type TurntableAxis, type TurntableDirection } from "../render/movie";
import { setSurfaceCoordinates, shareSurfaceCoordinates, surfaceMaps } from "./surfaceTextures";
import { blend, bodyAppearance, colourLook, deemphasisedMeshLook, faceGroups, faceLooks, finishOf, meshLook, occurrenceTone, rasterSurface, studioPhysics, type BodyLook, type Finish, type MeshLook } from "./visualMaterials";
import { StudioStage } from "./studioStage";
import { BodyViews, type BodyViewInput } from "./bodyViews";
import { DEFAULT_RAY_TRACE_SETTINGS, formatDuration, rayTraceContentKey, rayTraceDone, rayTraceProblem, rayTraceStatus, traceFinish, tracedFloor, type RayTraceSettings, type RenderQuality } from "../render/rayTraceScene";
import type { RayTracer, TraceContent, TraceScene } from "../render/pathTrace";
import { RayTraceTimes } from "../render/rayTraceTimes";
import { ContextLosses, RESTORE_WAIT_MS } from "../render/tracePacing";
import { desktop } from "../desktop";
import { watchRedraw } from "./redraw";
import { sectionCaps } from "../render/sectionCut";
import { makeLights, placeLights, type SceneLight } from "./lights";
import { isHdri, loadHdri } from "./hdri";
import { backgroundCss, DEFAULT_BACKGROUND, DEFAULT_FLOOR, DEFAULT_STUDIO_SCENE, eyeDistance, floorNormal, type FloorSettings, PERSPECTIVE_FOV, projectView, styleTraits, unitsPerPixelAtDepth, surfaceFinish, type BackgroundSettings, type RenderStyle, type StudioScene } from "./rendering";

export type { StandardView } from "./views";

const PICK_WINDOW = 9;
const CLICK_TOLERANCE_PX = 4;
/** A blind gesture of the right button: at least this far, in at most this long. */
const FLICK_MIN_PX = 28;
const FLICK_MAX_MS = 700;
const MIN_SCENE_RADIUS = 60;
/** How long the middle button rests before the rotation centre moves under the cursor. */
const ROTATION_POINT_DELAY_MS = 400;
/** Width of the bands along the window edges from which a drag turns about one screen axis only. */
const EDGE_BAND = 0.07;

/** Duration of a view change. Monge3D animates them; set to 0 to make them immediate. */
export const viewAnimation = { milliseconds: 450 };

export const DATUM_FRAMES: Record<DatumName, Frame> = {
  XY: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] },
  XZ: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 0, 1], normal: [0, -1, 0] },
  YZ: { origin: [0, 0, 0], x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] },
};
export const DATUM_NAMES: DatumName[] = ["XY", "XZ", "YZ"];

/** A sketch shown in the model, outside of its own editing. */
export interface SketchDisplay {
  id: number;
  /** Consecutive pairs of world positions. */
  segments: Float32Array;
  /** World positions of the standalone points of the sketch, those that are no end or centre of a curve. */
  points: Float32Array;
  /** False on a Visible Only layer: the sketch is drawn but its points do not designate it. */
  selectable?: boolean;
  /** Each curve on its own, with the id a pick of kind "curve" reports. */
  curves?: { id: number; segments: Float32Array }[];
  style?: LineStyle;
}

/** The colour, line font and width (millimetres) of Edit Object Display; a setting left out is the default of the object. */
export interface LineStyle {
  colour?: Rgb;
  font?: LineFont;
  width?: number;
}

/** How a body is shown: Hide, and the colour and translucency of Edit Object Display. */
export interface BodyDisplay {
  hidden?: boolean;
  colour?: Rgb;
  /** 0 opaque to 100 invisible. */
  translucency?: number;
  /** A sheet body: its faces have two sides to show and to pick. */
  sheet?: boolean;
  layer?: number;
  /** Drawn but not designated, and picks go through it: a body on a Visible Only layer. */
  unpickable?: boolean;
  visual?: BodyVisual;
  /** The line style of its edges, and of edges with one of their own by edge id. */
  edges?: LineStyle;
  edgeStyles?: ReadonlyMap<number, LineStyle>;
}

/** A datum plane or a datum axis of the part, with the id its picks report (16 or more). */
export type DatumObject =
  /** `extent` is what the engine suggests to draw, in the coordinates of the frame. */
  | { id: number; kind: "plane"; frame: Frame; extent?: { min: Vec2; max: Vec2 }; preview?: boolean; look?: DatumLook }
  /** `extent` runs along the direction from the point. */
  | { id: number; kind: "axis"; point: Vec3; direction: Vec3; extent?: Vec2; preview?: boolean; look?: DatumLook };

/** Edit Object Display on a datum: translucency 0 to 100 fades a plane. */
export type DatumLook = LineStyle & { translucency?: number };

/** How a datum coordinate system is drawn: the length and the width of its axes in pixels, whatever the zoom, and its colour (`null`: that of datums). */
export interface CsysDisplay {
  size: number;
  width: number;
  color: Rgb | null;
}
export const CSYS_DISPLAY: CsysDisplay = { size: 52, width: 1.5, color: null };
/** DCS (0) is drawn as every other datum coordinate system. */
export const ABSOLUTE_CSYS_DISPLAY: CsysDisplay = CSYS_DISPLAY;
/** The length of the axes of the WCS on screen, in pixels. */
const WCS_PIXELS = 70;

/** A datum coordinate system of the part, drawn from its origin; `axes` (X, Y, Z) and `planes` (XY, XZ, YZ) are the ids their picks report, 0 for none. */
export interface DatumSystem {
  origin: Vec3;
  x: Vec3;
  y: Vec3;
  z: Vec3;
  axes: [number, number, number];
  planes: [number, number, number];
  display: CsysDisplay;
  preview?: boolean;
  /** XY, XZ, YZ: false for a plane hidden, neither drawn nor designated. */
  shownPlanes?: readonly [boolean, boolean, boolean];
  shownAxes?: readonly [boolean, boolean, boolean];
  /** Edit Object Display on each axis (X, Y, Z) and plane (XY, XZ, YZ), over `display`. */
  axisLooks?: readonly (DatumLook | undefined)[];
  planeLooks?: readonly (DatumLook | undefined)[];
}

/** Points and curves in space: each edge as its polyline, with the id a pick of kind "edge" reports (0: not designated). */
export interface WireDisplay {
  /** `style`: a curve of a flat pattern, drawn in the colour and line type of its kind. */
  edges: { id: number; positions: Float32Array; style?: FlatPatternStyle; look?: LineStyle }[];
  points: Vec3[];
  /** The colour of each point, by its place in `points`, when one has its own. */
  pointColours?: (Rgb | undefined)[];
}

/** The cycle of a chain line along a polyline: a fifth of its length, between 1 and 12 millimetres. */
function chainCycle(polyline: Float32Array): number {
  let length = 0;
  const coordinate = (k: number): number => polyline[k] ?? 0;
  for (let i = 0; i + 5 < polyline.length; i += 3) length += Math.hypot(coordinate(i + 3) - coordinate(i), coordinate(i + 4) - coordinate(i + 1), coordinate(i + 5) - coordinate(i + 2));
  return Math.min(12, Math.max(1, length / 5));
}

/** What the right button held down, or flicked, asks for. */
export type RadialEvent = { phase: "open"; pick: Pick | null } | { phase: "move" | "release"; dx: number; dy: number } | { phase: "flick"; pick: Pick | null; dx: number; dy: number } | { phase: "cancel" };

/** A point that can be clicked in the model, drawn as a small square: an instance of a pattern. */
export interface Marker {
  id: number;
  at: Vec3;
  off: boolean;
}

export type { RenderStyle } from "./rendering";

/** Marker ids start here among the picks of kind "handle"; arrows are below. */
export const FIRST_MARKER = 100;
/** The stem of a manipulator arrow, on screen. */
const HANDLE_STEM_PX = 34;
/** The head of a linear handle, on screen. */
const HANDLE_HEAD_PX = 16;
/** How much of the shaft below the head takes the pointer, on screen. */
const HANDLE_GRIP_PX = 12;
/** Datum objects of the part start here among the picks of kinds "datum" and "axis"; the datum coordinate system is below. */
export const FIRST_DATUM_OBJECT = 16;
/** Datums of the components start here among the picks of kinds "datum" and "axis", far above those of the part. */
export const FIRST_COMPONENT_DATUM = 1 << 20;
/** The axes of the WCS among the picks of kind "axis": this one for XC, then YC and ZC. */
export const FIRST_WCS_AXIS = 4;
/** How long the right button is held before its radial menu opens. */
export const RADIAL_DELAY_MS = 350;

/** One occurrence of a part to draw: its document, where it is, and the bases of its ids in the assembly. */
interface MotionRun {
  from: number[];
  to: number[];
  start: number;
  /** For an instance carried by another: `from` and `to` are its carrier's, and this is where it ends. */
  carried?: number[];
  /** The last frame computed and the time it was for: one tick reads it for every object of the run. */
  last?: { now: number; matrix: number[] };
}

const runFrame = (run: MotionRun, now: number): number[] => {
  if (run.last?.now === now) return run.last.matrix;
  const frame = interpolateMatrix(run.from, run.to, easeMotion((now - run.start) / COMPONENT_MOTION_MS));
  const matrix = run.carried ? carriedMatrix(frame, run.to, run.carried) : frame;
  run.last = { now, matrix };
  return matrix;
};

/**
 * A light grey disappears on the light theme's background, itself light grey: there the grey is
 * darker than the background and a little less translucent, so that the rest of the assembly reads.
 */
export function deemphasis(background: readonly number[]): { grey: [number, number, number]; opacity: number } {
  const light = 0.2126 * background[0]! + 0.7152 * background[1]! + 0.0722 * background[2]! > 150;
  return light ? { grey: [138, 142, 147], opacity: 0.5 } : { grey: [196, 199, 202], opacity: 0.38 };
}

/** A promoted body shares its component's bases (a root document, 0, 0): the body index tells the instances apart. */
export const motionKey = (instance: { doc: number; faceBase: number; edgeBase: number; body?: number | undefined }): string => `${instance.doc}:${instance.faceBase}:${instance.edgeBase}${instance.body === undefined ? "" : `:b${instance.body}`}`;

type BatchKind = "faces" | "dim" | "edges" | "pickFaces" | "pickEdges";

/** A solid of an occurrence where it settles: what its section caps and curves are made from. */
/** How far an image or the frames of a movie are ray traced: see `traceFinish`. */
interface Traced {
  samples: number;
  quality?: RenderQuality | undefined;
  noise?: number | undefined;
  ratio?: number | undefined;
}

/** A movie drawn off screen at `size`; ray traced a frame when `samples` is given. */
interface MovieFrames {
  size: { width: number; height: number };
  frames: number;
  background: "current" | "white";
  datums: boolean;
  samples?: number | undefined;
  quality?: RenderQuality | undefined;
  noise?: number | undefined;
  ratio?: number | undefined;
}

interface DrawnSolid {
  geometry: THREE.BufferGeometry;
  colour: Rgb;
  key: string;
  matrix: number[];
}

const sameSolids = (a: readonly DrawnSolid[], b: readonly DrawnSolid[]): boolean => a.length === b.length && a.every((each, i) => each.geometry === b[i]!.geometry && each.key === b[i]!.key && each.colour.every((value, k) => value === b[i]!.colour[k]) && sameMatrix(each.matrix, b[i]!.matrix));

export interface ComponentInstance {
  doc: number;
  matrix: number[];
  faceBase: number;
  edgeBase: number;
  state: "normal" | "preselected" | "selected";
  /** A part being placed, shown where it will go and not pickable. */
  translucent?: boolean;
  /** Its index among the parts being placed, which `movePlacing` moves without drawing the assembly again. */
  placing?: number;
  /** Faces and edges of the occurrence picked one by one, by their ids in the assembly. */
  highlights?: ReadonlyMap<string, "selected" | "preselected" | "source" | "target">;
  /** The solid two components have in common, drawn in its own colour and not pickable. */
  interference?: boolean;
  /** Outside the work part: De-emphasis, a dull blend of its colours with the background, still pickable. */
  dimmed?: boolean;
  /** The display override of its component, in place of the colour of bodies. */
  colour?: Rgb;
  /** 0 to 100, the override of its component. */
  translucency?: number;
  /** The line font and width (millimetres) of its edges, the override of its component. */
  font?: LineFont;
  width?: number;
  /** Drawn but not designated, as a body on a Visible Only layer. */
  unpickable?: boolean;
  /** The instance this one moves with: a glide of the carrier carries it frame by frame. */
  carrier?: ComponentInstance;
  /** The body of the mesh of `setMesh` this instance draws elsewhere; its highlights and threads follow the instance. */
  body?: number;
  /** The bodies of its part with their visual materials; occurrences of one mesh with the same `lookKey` are given the same. */
  looks?: readonly BodyLook[];
  /** Set when the looks are not those of its part: names the visual material of its component. */
  lookKey?: string;
  /** Faces of its part given a colour (0 to 1) or a translucency in this occurrence, by face id of the part, and a short text naming them. */
  faceDisplay?: { faces: ReadonlyMap<number, { colour?: Vec3; translucency?: number }>; key: string };
}

export interface PointerInfo {
  /** Position in the viewport, in CSS pixels. */
  x: number;
  y: number;
  button: number;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  /** Set on the hover sent when the pointer leaves the graphics window. */
  left?: boolean;
}

/** A camera placement that can be returned to. */
export interface SavedView {
  orientation: THREE.Quaternion;
  centre: THREE.Vector3;
  half: number;
}

/** A move the user made in a view: a turn, or a pan and zoom; `start` when it begins an operation Restore undoes as one. */
export interface ViewMove {
  before: SavedView;
  after: SavedView;
  turned: boolean;
  start: boolean;
}

/** An arrow in the model that can be dragged along its own direction. */
export interface DirectionArrow {
  /** What a pick of kind "handle" on its head reports. */
  id: number;
  origin: Vec3;
  direction: Vec3;
  /** Distance from the origin to the tip, in world units; for an angular handle, the angle swept in degrees. */
  length: number;
  /** On-screen value next to the handle, such as "End 25". */
  label?: string;
  /** The unit written after the value of `label`. */
  unit?: string;
  /**
   * Makes it an angular handle, a sphere on an arc about `direction` through `origin`: the arc starts
   * at `origin + radial` and its drag reports degrees, counter-clockwise seen against `direction`.
   */
  radial?: Vec3;
  /**
   * Makes it a distance handle: anchored on `origin`, its shaft stretching to the value and hidden by
   * the model in front. Without it, a manipulator arrow standing at the tip, drawn over everything.
   */
  occluded?: boolean;
  /** The text of the dialog field the handle stands for, which its value box starts from. */
  text?: string;
}

export interface ViewportCallbacks {
  onHover(pick: Pick | null, pointer: PointerInfo): void;
  onClick(pick: Pick | null, pointer: PointerInfo): void;
  onDoubleClick(pick: Pick | null, pointer: PointerInfo): void;
  /** A press and release of the middle button without moving: "OK". */
  onMiddleClick(): void;
  /** A press and release of the right button without moving. */
  onContextMenu(pick: Pick | null, pointer: PointerInfo): void;
  /** Left-button activity while a sketch owns the pointer. */
  onSketchPointer(type: "move" | "down" | "up" | "double", pointer: PointerInfo): void;
  /** The direction arrow is dragged: `distance` is how far along its direction since the press. */
  onArrowDrag(phase: "start" | "move" | "end", distance: number, id: number): void;
  /** A value typed in the on-screen box of a handle. */
  onHandleValue(id: number, text: string): void;
  /** A PMI pressed in the model and dragged: "start" answers whether it is taken; "cancel", released without moving. */
  onPmiDrag?(phase: "start" | "move" | "end" | "cancel", name: string, pointer: PointerInfo): boolean;
  /** A component pressed in the model: "start" answers whether a drag may follow; "cancel", released without moving, which is then a click. */
  onComponentDrag?(phase: "start" | "move" | "end" | "cancel", pick: Pick | null, pointer: PointerInfo): boolean;
  /** The left button dragged a rectangle in the model: what lies wholly inside it. */
  onRectangle(inside: RectangleContents, pointer: PointerInfo): void;
  /** The right button held still, then moved and released; or flicked without waiting. */
  onRadial(event: RadialEvent, pointer: PointerInfo): void;
  /** Preferences on the bar of Ray Traced Studio; without it the bar has no such button. */
  onRayTracePreferences?(): void;
  onRayTraceSaveImage?(): void;
  /** The samples gathered changed, or the target: the status line follows them. */
  onRayTraceProgress?(status: string): void;
}

type Range = { first: number; count: number };
type Highlight = { pick: Pick; role: "selection" | "preselection" | "source" | "target" | "problem" };
/** Picks of what a rectangle holds: edges of curves in space among the edges, by their pick id. */
export interface RectangleContents {
  faces: number[];
  edges: number[];
  curves: number[];
  /** The points offered by `setPoints`, by their vertex pick id. */
  points: number[];
  /** The occurrences of components drawn wholly inside, by their `faceBase`. */
  components: number[];
}

// `pressed`: a distance handle's arrow as drawn when taken, which the pointer is measured against
// for the whole drag (`draggedDistance`).
type ViewDrag = { kind: "rotate" | "pan" | "zoom" | "arrow" | "rectangle" | "zoomRectangle" | "pmi" | "component"; handle?: number; pmi?: string; pressed?: { origin: Vec3; direction: Vec3 }; axis: "free" | "x" | "y" | "z"; pivot: THREE.Vector3; moved: boolean; x: number; y: number; startX: number; startY: number };

// Draws the pick code of each vertex as a flat colour, untouched by lighting or
// colour management, so that the value read back is exactly the one written.
const pickShader: THREE.ShaderMaterialParameters = {
  // Clipped by the planes of a view section, as what is drawn: nothing cut away is picked.
  clipping: true,
  vertexShader: `
    #include <clipping_planes_pars_vertex>
    attribute vec4 pickColour;
    varying vec4 vPick;
    void main() {
      vPick = pickColour;
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <clipping_planes_vertex>
    }`,
  fragmentShader: `
    #include <clipping_planes_pars_fragment>
    varying vec4 vPick;
    void main() {
      #include <clipping_planes_fragment>
      gl_FragColor = vPick;
    }`,
};

// The pick shader of the occurrences of a part: one geometry per part carries the ids inside the part,
// and each instance adds its base, held in its instance colour as two 16-bit halves, so that thousands of
// occurrences hold no buffer of their own. The sum is made in integers: a float holds integers exactly
// only below 2^24, and the codes of the faces and edges of an assembly of thousands of occurrences reach beyond.
const componentPickShader: THREE.ShaderMaterialParameters = {
  clipping: true,
  vertexShader: `
    #include <clipping_planes_pars_vertex>
    attribute float pickLocal;
    varying vec4 vPick;
    void main() {
      int code = int(instanceColor.r) + (int(instanceColor.g) << 16) + int(pickLocal);
      vPick = vec4(float(code & 255), float((code >> 8) & 255), float((code >> 16) & 255), float((code >> 24) & 255)) / 255.0;
      vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <clipping_planes_vertex>
    }`,
  fragmentShader: pickShader.fragmentShader!,
};

/** The pick code of the entity of a kind with id 0: the code of `base + id` is this plus `id`. */
const pickBase = (kind: "face" | "edge", base: number): number => encodePick({ kind, id: base + 1 }) - 1;
/** Whether ids up to `base + count` have a code: those beyond would read as another kind. */
const pickable = (base: number, count: number): boolean => base + count <= MAX_PICK_ID;

/** The ids inside the part of each vertex of its faces and its edges, on the positions and indices of its drawn geometry. */
function componentPickGeometry(mesh: Mesh, built: { faces: THREE.BufferGeometry; edges: THREE.BufferGeometry }): { pickFaces: THREE.BufferGeometry; pickEdges: THREE.BufferGeometry; lastFace: number; lastEdge: number } {
  const faceIds = new Float32Array(mesh.positions.length / 3);
  let [lastFace, lastEdge] = [0, 0];
  for (let i = 0; i < mesh.faceRanges.length; i += 3) {
    lastFace = Math.max(lastFace, mesh.faceRanges[i]!);
    for (let k = mesh.faceRanges[i + 1]!; k < mesh.faceRanges[i + 1]! + mesh.faceRanges[i + 2]!; k++) faceIds[mesh.indices[k]!] = mesh.faceRanges[i]!;
  }
  const pickFaces = new THREE.BufferGeometry();
  pickFaces.setAttribute("position", built.faces.getAttribute("position"));
  pickFaces.setIndex(built.faces.getIndex());
  pickFaces.setAttribute("pickLocal", new THREE.BufferAttribute(faceIds, 1));
  const edgeIds = new Float32Array(mesh.edgePositions.length / 3);
  for (let i = 0; i < mesh.edgeRanges.length; i += 3) {
    lastEdge = Math.max(lastEdge, mesh.edgeRanges[i]!);
    edgeIds.fill(mesh.edgeRanges[i]!, mesh.edgeRanges[i + 1]!, mesh.edgeRanges[i + 1]! + mesh.edgeRanges[i + 2]!);
  }
  const pickEdges = new THREE.BufferGeometry();
  pickEdges.setAttribute("position", built.edges.getAttribute("position"));
  pickEdges.setIndex(built.edges.getIndex());
  pickEdges.setAttribute("pickLocal", new THREE.BufferAttribute(edgeIds, 1));
  return { pickFaces, pickEdges, lastFace, lastEdge };
}

// Faces are pushed slightly back in depth so that the edges lying exactly on
// them, and the highlights drawn over them, win the depth test.
const AMBIENT = 2.2;
const BEHIND = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };

const WHITE: Rgb = [255, 255, 255];

/** The material of faces in `colour`, or in a visual material's finish, at `opacity` at most. */
function finishMaterial(colour: Rgb, own: Finish | null, style: RenderStyle, opacity: number, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  const traits = styleTraits(style);
  const physics = studioPhysics(own, style);
  const alpha = Math.min(opacity, physics ? 1 : (own?.opacity ?? 1));
  const surface = rasterSurface(own, style);
  const maps = own?.texture && traits.shaded ? surfaceMaps(own.texture) : null;
  const marks = maps ? { normalMap: maps.normalMap, roughnessMap: maps.roughnessMap } : {};
  const parameters = { color: hex(colour), ...surface, ...marks, transparent: alpha < 1, opacity: alpha, depthWrite: alpha === 1 && traits.occluding, colorWrite: traits.shaded, ...BEHIND, ...extra };
  const grain = maps && maps.anisotropy > 0 ? { anisotropy: maps.anisotropy, anisotropyMap: maps.anisotropyMap } : null;
  if (!physics && !grain) return new THREE.MeshStandardMaterial(parameters);
  // A thin wall: no thickness, so light goes through unbent, as no thickness of the part is known per face.
  const material = new THREE.MeshPhysicalMaterial({ ...parameters, ...physics, ...grain, thickness: 0 });
  if (!physics) return material;
  if (physics.clearcoat > 0) varnishReflection(material);
  return material;
}

/**
 * The varnish reflects the environment at 4% like any dielectric, which the dim room makes a faint blur next to the
 * base colour. Its image is raised so that it reads as a sharp layer over the colour; the path tracer has its own.
 */
const VARNISH_GAIN = "4.0";
function varnishReflection(material: THREE.MeshPhysicalMaterial): void {
  material.customProgramCacheKey = () => "varnish";
  material.onBeforeCompile = (shader) => {
    const chunk = THREE.ShaderChunk.lights_fragment_maps.replace(
      /(clearcoatRadiance\s*\+=\s*)(getIBLRadiance\([^;]*\));/,
      `$1${VARNISH_GAIN} * $2;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_maps>", chunk);
  };
}

function vec(values: readonly [number, number, number]): THREE.Vector3 {
  return new THREE.Vector3(...values);
}

function pickColours(vertexCount: number, pick: Pick, outline = false): THREE.BufferAttribute {
  const colours = new Uint8Array(vertexCount * 4);
  writePickColour(colours, 0, vertexCount, pick, outline);
  return new THREE.BufferAttribute(colours, 4, true);
}

/** What the Simulation application draws over the part or in its place. */
export interface SimulationDrawing {
  /** The mesh surface: a contour with `values` from 0 to 1 per vertex, or plain when null; drawn in place of the part. */
  surface: { positions: Float32Array; indices: Uint32Array; values: Float32Array | null; colours: Rgb[]; smooth: boolean } | null;
  /** The element edges on the surface, pairs of points. */
  edges: Float32Array | null;
  /** The undeformed outline, pairs of points. */
  outline: Float32Array | null;
  /** Constraint and load symbols, pairs of points by colour. */
  glyphs: { lines: Float32Array; colour: Rgb }[];
  dots: { at: Vec3; colour: Rgb }[];
  /** Vector plot cones, colours from 0 to 1 per vertex. */
  cones?: { positions: Float32Array; indices: Uint32Array; colours: Float32Array } | null;
  /** Contour lines of the field, pairs of points. */
  isolines?: Float32Array | null;
}

/** Paints over a frame drawn off screen or recorded, `size` the frame's and `window` the graphics window's. */
export type OverlayPainter = (context: CanvasRenderingContext2D, size: { width: number; height: number }, window: { width: number; height: number }) => void;

export interface CurvatureDrawing {
  lines: number[];
  points: number[];
  inflections: number[];
  meshes: { positions: Float32Array; indices: Uint32Array; colours: Float32Array }[];
  reflections: { positions: Float32Array; indices: Uint32Array; settings: { lines: number; direction: "horizontal" | "vertical"; thickness: number; image: "black" | "blackWhite" | "colored" } }[];
  /** Pairs of points drawn in a colour of their own, red, green and blue from 0 to 1. */
  coloured?: { lines: number[]; colour: [number, number, number] }[];
}

// Reflection lines: black stripes of an even sky of horizontal (or vertical) bands, mirrored by the
// face towards the eye. The reflected direction is taken in view space, so that the stripes move over
// the face as the view turns, and their flow shows where the face loses tangency or curvature.
const reflectionShader: THREE.ShaderMaterialParameters = {
  clipping: true,
  vertexShader: `
    #include <clipping_planes_pars_vertex>
    varying vec3 vNormal;
    varying vec3 vView;
    void main() {
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      vNormal = normalize(normalMatrix * normal);
      vView = mvPosition.xyz;
      gl_Position = projectionMatrix * mvPosition;
      #include <clipping_planes_vertex>
    }`,
  fragmentShader: `
    #include <clipping_planes_pars_fragment>
    uniform float lines;
    uniform float thickness;
    uniform float vertical;
    uniform float perspective;
    uniform float colored;
    varying vec3 vNormal;
    varying vec3 vView;
    void main() {
      #include <clipping_planes_fragment>
      vec3 n = normalize(gl_FrontFacing ? vNormal : -vNormal);
      vec3 eye = perspective > 0.5 ? normalize(vView) : vec3(0.0, 0.0, -1.0);
      vec3 r = reflect(eye, n);
      float across = mix(r.y, r.x, vertical);
      float position = (asin(clamp(across, -1.0, 1.0)) / 3.14159265 + 0.5) * lines;
      float band = fract(position);
      if (colored > 0.5) {
        // Each band its own hue round the colour wheel, edges left unblended so that a kink stays sharp.
        float hue = fract(floor(position) / 6.0);
        gl_FragColor = vec4(clamp(abs(fract(hue + vec3(0.0, 2.0, 1.0) / 3.0) * 6.0 - 3.0) - 1.0, 0.0, 1.0), 1.0);
        return;
      }
      // Edges one pixel wide, capped so that a grazing face does not blur into grey; pure black and white
      // so that no lighting or theme colour reaches the stripes.
      float edge = clamp(fwidth(band) * 0.5, 1e-4, 0.12);
      float light = smoothstep(thickness - edge, thickness + edge, band) * (1.0 - smoothstep(1.0 - edge, 1.0, band));
      gl_FragColor = vec4(vec3(light), 1.0);
    }`,
};

function fatLines(positions: Float32Array, material: LineMaterial, colours?: Float32Array): LineSegments2 {
  const geometry = new LineSegmentsGeometry().setPositions(positions);
  if (colours) geometry.setColors(colours);
  const lines = new LineSegments2(geometry, material);
  if (material.dashed) lines.computeLineDistances();
  return lines;
}

/** Colours given as displayed (sRGB) turned into the linear values vertex colours are read as. */
function linear(colours: Float32Array): Float32Array {
  return colours.map((channel) => (channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)));
}

/** A geometry drawing a sub-range of another one without duplicating its data. */
function shareAttributes(source: THREE.BufferGeometry, range: Range): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", source.getAttribute("position"));
  geometry.setIndex(source.getIndex());
  geometry.setDrawRange(range.first, range.count);
  return geometry;
}

function disposeChildren(group: THREE.Group): void {
  for (const object of [...group.children]) {
    object.traverse((child) => {
      const drawable = child as Partial<THREE.Mesh>;
      if (drawable.geometry) disposeGeometry(drawable.geometry);
      for (const material of [drawable.material].flat()) {
        const map = (material as THREE.SpriteMaterial | undefined)?.map;
        if (map !== plus) map?.dispose();
        material?.dispose();
      }
    });
    group.remove(object);
  }
}

let plus: THREE.Texture | null = null;

/** Monge3D draws a point as a small plus sign. */
function plusTexture(): THREE.Texture {
  if (plus) return plus;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const context = canvas.getContext("2d")!;
  context.strokeStyle = "white";
  context.lineWidth = 5;
  context.beginPath();
  context.moveTo(16, 3);
  context.lineTo(16, 29);
  context.moveTo(3, 16);
  context.lineTo(29, 16);
  context.stroke();
  plus = new THREE.CanvasTexture(canvas);
  return plus;
}

/** A raster image as the graphics window draws it: its picture, its corners from the lower left, counter-clockwise. */
export interface ShownRasterImage {
  id: number;
  key: string;
  url: string;
  corners: [Vec3, Vec3, Vec3, Vec3];
  pixels: PixelSettings;
  opacity: number;
}

/** Points drawn, a plus sign over whatever lies in front; `renderOrder` sets which plus covers which. */
function plusPoints(positions: Float32Array, colour: number, renderOrder = 2): THREE.Points {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({ color: colour, map: plusTexture(), size: 13, sizeAttenuation: false, transparent: true, alphaTest: 0.4, depthTest: false }));
  points.renderOrder = renderOrder;
  return points;
}

const DATUM_AXES: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** The side of the planes of a datum coordinate system, in lengths of its axes. */
const CSYS_PLANE_SIDE = 0.5;
const ABSOLUTE_SYSTEM: DatumSystem = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], axes: [1, 2, 3], planes: [1, 2, 3], display: CSYS_DISPLAY };

/** The corners of a plane of a datum coordinate system, a square of side `side` from its origin: XY (0), XZ (1) or YZ (2). */
function systemPlaneCorners(system: DatumSystem, plane: number, side: number, origin: Vec3 = system.origin): THREE.Vector3[] {
  const axes = [system.x, system.y, system.z].map((axis) => vec(axis).normalize());
  const [u, v] = ([[0, 1], [0, 2], [1, 2]] as const)[plane]!;
  const at = (a: number, b: number) => vec(origin).addScaledVector(axes[u]!, a).addScaledVector(axes[v]!, b);
  return [at(0, 0), at(side, 0), at(side, side), at(0, side)];
}

/**
 * A line of PMI text lying on its annotation plane, its foot at `text.at`. The canvas is drawn with
 * a cap height of `CAP` of its font size: the quad is scaled so that the capitals are `text.height` high.
 */
function pmiText(text: PmiText, colour: string): THREE.Mesh {
  const FONT = 64;
  const CAP = 0.72;
  const HEIGHT = 96;
  const FOOT = 76;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d")!;
  const font = `${FONT}px osifont, sans-serif`;
  context.font = font;
  canvas.width = Math.max(8, Math.ceil(context.measureText(text.text).width) + 8);
  canvas.height = HEIGHT;
  context.font = font;
  context.fillStyle = colour;
  context.textBaseline = "alphabetic";
  context.textAlign = "left";
  context.fillText(text.text, 4, FOOT);
  const scale = text.height / (CAP * FONT);
  const width = canvas.width * scale;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, HEIGHT * scale), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const x = vec(text.x).normalize();
  const y = vec(text.y).normalize();
  const shift = text.anchor === "middle" ? 0 : (text.anchor === "end" ? -1 : 1) * (width / 2 - 4 * scale);
  const centre = vec(text.at).addScaledVector(x, shift).addScaledVector(y, (HEIGHT / 2 - (HEIGHT - FOOT)) * scale);
  const corner = (u: number, v: number): Vec3 => centre.clone().addScaledVector(x, (u * width) / 2).addScaledVector(y, (v * HEIGHT * scale) / 2).toArray();
  mesh.userData.text = { centre, x: x.toArray(), y: y.toArray(), corners: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)] } satisfies PmiTextFrame;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 4;
  return mesh;
}

/** Where a PMI text lies on its plane; `orientPmi` turns it about its centre to read from the view. */
interface PmiTextFrame {
  centre: THREE.Vector3;
  x: Vec3;
  y: Vec3;
  corners: Vec3[];
}

/** What the cursor is tested against on a PMI drawn: its segments as point pairs, its arrowheads as triples, its texts as quads. */
interface PmiShape {
  name: string | null;
  normal: Vec3;
  lines: Vec3[];
  triangles: Vec3[];
  quads: Vec3[][];
  /** Parallel to Screen: the group is turned about `pivot` so that the plane's axes are the view's, its points then taken through the group's matrix. */
  screen?: ShownPmi["screen"];
}

const triples = (flat: readonly number[]): Vec3[] => Array.from({ length: Math.floor(flat.length / 3) }, (_, k) => [flat[3 * k]!, flat[3 * k + 1]!, flat[3 * k + 2]!]);

/** A letter that always faces the viewer; its size on screen is set each frame. */
function label(text: string, colour: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d")!;
  context.font = `bold ${text.length > 1 ? 30 : 44}px sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = colour;
  context.fillText(text, 32, 34);
  const texture = new THREE.CanvasTexture(canvas);
  // The canvas is drawn in sRGB: read as linear, the letters came out washed out, pale on a light background.
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.renderOrder = 4;
  sprite.userData.pixels = text.length > 1 ? 26 : 16;
  return sprite;
}

/**
 * The graphics window: the solid, the datum coordinate system, the sketches. Hovering and
 * selecting are resolved here, on the graphics card, from the ranges that tie each rendered
 * primitive to its entity: the engine is never consulted while the mouse moves.
 *
 * The mouse: the middle button rotates, with Shift or with the right button it pans,
 * with Ctrl or with the left button it zooms, clicked it accepts; the wheel zooms about the
 * cursor; the left button selects and draws; the right button, clicked, opens the context menu.
 * Every change of view made by a command is animated.
 */
export class ViewportScene {
  private static readonly contentListeners = new Set<(scene: ViewportScene) => void>();
  private static made = 0;
  /** Counts the scenes made, so that a listener tells a scene made after a moment from one before. */
  static madeSoFar(): number {
    return ViewportScene.made;
  }
  readonly serial = ++ViewportScene.made;
  /** Told of every scene that draws bodies or components, once they are drawn. */
  static onContentDrawn(listener: (scene: ViewportScene) => void): () => void {
    ViewportScene.contentListeners.add(listener);
    return () => void ViewportScene.contentListeners.delete(listener);
  }
  private tellContentDrawn(): void {
    for (const listener of [...ViewportScene.contentListeners]) listener(this);
  }
  private readonly renderer: THREE.WebGLRenderer;
  /** The window that shows the host: a floating frame is another document, with its own frames, pixel ratio and observers. */
  private readonly view: Window & typeof globalThis;
  private loop = 0;
  private readonly scene = new THREE.Scene();
  private readonly pickScene = new THREE.Scene();
  private readonly pickTarget = new THREE.WebGLRenderTarget(PICK_WINDOW, PICK_WINDOW);
  private readonly pickPixels = new Uint8Array(PICK_WINDOW * PICK_WINDOW * 4);
  /** The window before the front pass of coordinate systems, and the pixels that pass drew as borders of their planes. */
  private readonly parallelCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1000);
  private readonly perspectiveCamera = new THREE.PerspectiveCamera(PERSPECTIVE_FOV, 1, 0.1, 1000);
  private camera: THREE.OrthographicCamera | THREE.PerspectiveCamera = this.parallelCamera;
  /** What only Studio draws, made on entering it and disposed on leaving it. */
  private studio: StudioStage | null = null;
  private studioScene: StudioScene = DEFAULT_STUDIO_SCENE;
  private floor: FloorSettings = DEFAULT_FLOOR;
  /** The user lights of the part, drawn in Studio only. */
  private sceneLights: SceneLight[] = [];
  private readonly userLights = new THREE.Group();
  private madeLights: ReturnType<typeof makeLights> = [];
  /** Ray Traced Studio: asked for, and the tracer once its module is loaded. */
  private rayTraceWanted = false;
  private rayTrace: RayTracer | null = null;
  private rayTracePaused = false;
  private rayTraceSettings: RayTraceSettings = DEFAULT_RAY_TRACE_SETTINGS;
  /** Time spent rendering: `elapsed` until `since`, running from `since` when not null; `first`, when the first traced image showed. */
  private rayTraceClock: { elapsed: number; since: number | null; first: number | null } = { elapsed: 0, since: null, first: null };
  /** The bar said the scene is being built; it is built on the next frame. */
  private rayTraceAnnounced = false;
  /** From the press to the first traced image, logged once it shows. */
  private rayTraceTimes = new RayTraceTimes();
  private rayTraceStage: string | null = null;
  private rayTraceFailed = false;
  /** The context was lost while tracing: Ray Traced Studio resumes when the browser gives it back. */
  private rayTraceLost = false;
  private rayTraceLosses = new ContextLosses();
  private rayTraceLostTimer: ReturnType<typeof setTimeout> | null = null;
  /** Said on the status line in place of the count until the first sample after it. */
  private rayTraceNote: string | null = null;
  private rayTraceShown = "";
  private rayTraceCheck: string | null | undefined = undefined;
  private readonly rayTraceBar = document.createElement("div");
  /** An image is being ray traced off screen: the window draws nothing meanwhile. */
  private tracingImage = false;
  private readonly ambient = new THREE.HemisphereLight(0xffffff, 0x8a8f96, AMBIENT);
  /** The views left by the last view operations, latest last, for Restore. */
  private readonly previousViews: SavedView[] = [];
  private lastWheelSaved = 0;
  private readonly resizeObserver: ResizeObserver;
  private readonly stopRedraw: () => void;
  private readonly lineMaterials = new Set<LineMaterial>();
  private readonly viewListeners = new Set<() => void>();
  private readonly sprites: THREE.Sprite[] = [];
  private readonly rotationMarker = document.createElement("div");
  private readonly referenceMarker = document.createElement("div");
  private readonly spaceMarker = document.createElement("div");
  private spaceMarkerTimer: ReturnType<typeof setTimeout> | undefined;
  /** Set Rotation Reference: the centre middle-button orbits and the 3D mouse turn about while set. */
  private reference: THREE.Vector3 | null = null;
  private readonly spacePivot = new SpacePivot();
  private readonly rubberBand = document.createElement("div");
  private readonly handleLabels: HTMLDivElement[] = [];

  private readonly body = new THREE.Group();
  private readonly preview = new THREE.Group();
  private readonly datums = new THREE.Group();
  private readonly wire = new THREE.Group();
  private readonly pickWire = new THREE.Group();
  private readonly sketches = new THREE.Group();
  private readonly activeSketch = new THREE.Group();
  private readonly highlights = new THREE.Group();
  private readonly bodyViews: BodyViews;
  private readonly arrow = new THREE.Group();
  private readonly annotation = new THREE.Group();
  private readonly pmi = new THREE.Group();
  /** The annotation planes drawn while a PMI is placed, and the candidates a click takes. */
  private readonly pmiPlanes = new THREE.Group();
  private pmiPlaneOutlines: readonly PlaneOutline[] = [];
  /** Show PMI Perpendicular to View Plane. */
  private pmiEdgeOn = false;
  private readonly rasterImages = new THREE.Group();
  /** Decoded pictures by key, so that a change of placement does not decode them again. */
  private readonly rasterSources = new Map<string, Promise<HTMLImageElement>>();
  private rasterRound = 0;
  private readonly axisCue = new THREE.Group();
  private readonly threads = new THREE.Group();
  private readonly placeholders = new THREE.Group();
  private readonly curvature = new THREE.Group();
  private readonly simulation = new THREE.Group();
  /** A result contour is drawn in place of the part. */
  private simulationHides = false;
  private readonly pickPoints = new THREE.Group();
  private readonly pickBody = new THREE.Group();
  private readonly pickDatums = new THREE.Group();
  private readonly pickSketches = new THREE.Group();
  /** The standalone points of sketches, which designate their sketch: shown to a pick only when the filter takes sketches. */
  private readonly pickSketchPoints = new THREE.Group();
  private readonly pickArrow = new THREE.Group();

  private mesh: Mesh | null = null;
  private bodyDisplay: BodyDisplay[] = [];
  private style: RenderStyle = "shadedEdges";
  private faceGeometry: THREE.BufferGeometry | null = null;
  private faceMeshes: THREE.Mesh[] = [];
  private points = new Map<number, Vec3>();
  private curveSegments = new Map<number, { sketch: number; segments: Float32Array }>();
  private datumObjects: DatumObject[] = [];
  private datumSystems: DatumSystem[] = [];
  /** Null while the part draws DCS (0) among its systems, or has deleted it. */
  private absoluteDisplay: CsysDisplay | null = ABSOLUTE_CSYS_DISPLAY;
  /** Groups drawn at a constant size on screen: each is scaled, at every change of the view, by its `userData.pixels`. */
  private readonly screenSized: THREE.Object3D[] = [];
  /** The pick quads of the planes of coordinate systems, set apart from their borders in the front pass of `renderPickWindow`. */
  private readonly planeFills: THREE.Object3D[] = [];
  private lastPixel = 0;
  private wirePolylines = new Map<number, Float32Array>();
  private wireBounds = new THREE.Box3();
  private datumBounds = new THREE.Box3();
  private datumAnchors = new THREE.Box3();
  private wcs: { frame: Frame; pickable: boolean } | null = null;
  private radial: { timer: ReturnType<typeof setTimeout> | undefined; open: boolean; x: number; y: number; time: number } | null = null;
  private hiddenDatums: ReadonlySet<string> = new Set();
  private datumLabels = true;
  private datumsShown = true;
  private markers: Marker[] = [];
  /** Pixels at the left of the window that a dialog covers: fitting keeps the part clear of them. */
  private inset = 0;
  private faceRanges = new Map<number, Range>();
  private edgePolylines = new Map<number, Float32Array>();
  private sketchSegments = new Map<number, Float32Array>();
  private sketchPoints = new Map<number, Float32Array>();
  /** What the sketch being edited occupies; fitting the view frames this when set. */
  private focus: Float32Array | null = null;
  private bounds = new THREE.Box3();
  private datumSize = 0;
  private arrows: DirectionArrow[] = [];
  /** The handle under the pointer, drawn as active handle. */
  private hoveredHandle: number | null = null;
  /** The handle whose value box is being typed in. */
  private editedHandle: number | null = null;

  private orientation = new THREE.Quaternion();
  private centre = new THREE.Vector3();
  /** Half the height of the view, in world units. */
  private half = MIN_SCENE_RADIUS;
  private animation: { from: SavedView; to: SavedView; start: number; duration: number } | null = null;

  private highlighted: Highlight[] = [];
  private filter: ReadonlySet<PickKind> | undefined;
  private curvesFirst = false;
  private pointerMode: "model" | "sketch" = "model";
  /** F7: the left button rotates until the mode is left. */
  private viewMode: ViewMode | null = null;
  private get rotateMode(): boolean {
    return this.viewMode !== null;
  }
  private analysis: { direction: Vec3; limit: number } | null = null;
  private clipping: ViewSection | null = null;
  /**
   * The planes of the section, shared by every material that refers to them, so that moving the
   * section changes them in place; the scene and the pick scene are clipped by them as a whole.
   */
  private clipPlaneObjects: THREE.Plane[] = [];
  /** Drawn after the scene, unclipped: the caps, the section curves and the plane of the section. */
  private readonly capScene = new THREE.Scene();
  private readonly bodyCaps = new THREE.Group();
  private readonly componentCaps = new THREE.Group();
  private readonly sectionCurves = new THREE.Group();
  private bodyCapSources: { geometry: THREE.BufferGeometry; colour: Rgb }[] = [];
  private componentCapSources: DrawnSolid[] = [];
  /** The cap fills and the quads that reset the stencil after them, by the index of their plane. */
  private fills: { mesh: THREE.Mesh; plane: number }[] = [];
  private readonly unitQuad = new THREE.PlaneGeometry(1, 1);
  private readonly solidGeometry = new WeakMap<Mesh, THREE.BufferGeometry[]>();
  private curvesPending = false;
  private readonly sectionDecor = new THREE.Group();
  /** The triangles of each body shown, with its colour, for the section curves. */
  private bodyTriangles: { first: number; count: number; colour: Rgb }[] = [];
  private pointerDown: { x: number; y: number; button: number } | null = null;
  private drag: ViewDrag | null = null;
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingPointer: PointerInfo | null = null;
  private dirty = true;
  private disposed = false;
  /** 1: turning the wheel away from oneself zooms in; -1: towards oneself. */
  private wheelDirection: 1 | -1 = 1;
  private backgroundKind: "graduated" | "plain" = "graduated";
  private backgroundSettings: BackgroundSettings = DEFAULT_BACKGROUND;

  constructor(
    private readonly host: HTMLElement,
    private readonly callbacks: ViewportCallbacks,
    options: { powerPreference?: WebGLPowerPreference } = {},
  ) {
    this.view = (host.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
    // The canvas belongs to the document that shows it: a context made in another document would draw in that one's frames.
    this.renderer = new THREE.WebGLRenderer({ canvas: host.ownerDocument.createElement("canvas"), antialias: true, alpha: true, stencil: true, powerPreference: options.powerPreference ?? "high-performance" });
    this.renderer.setPixelRatio(this.view.devicePixelRatio);
    this.renderer.setClearColor(0x000000, 0);
    host.appendChild(this.renderer.domElement);
    host.style.position = "relative";
    this.bodyViews = new BodyViews(host);
    Object.assign(this.rotationMarker.style, { position: "absolute", width: "16px", height: "16px", margin: "-8px 0 0 -8px", borderRadius: "50%", border: `2px solid ${css(theme().graphics.selection)}`, pointerEvents: "none", display: "none" });
    this.rotationMarker.dataset.testid = "rotation-point";
    host.appendChild(this.rotationMarker);
    Object.assign(this.referenceMarker.style, { position: "absolute", width: "10px", height: "10px", margin: "-5px 0 0 -5px", transform: "rotate(45deg)", border: `2px solid ${css(theme().graphics.selection)}`, pointerEvents: "none", display: "none" });
    this.referenceMarker.dataset.testid = "rotation-reference";
    host.appendChild(this.referenceMarker);
    Object.assign(this.spaceMarker.style, { position: "absolute", width: "12px", height: "12px", margin: "-8px 0 0 -8px", borderRadius: "50%", background: css(theme().graphics.selection), border: "2px solid #fff", boxShadow: "0 0 0 1px #000", pointerEvents: "none", display: "none" });
    this.spaceMarker.dataset.testid = "space-rotation-center";
    host.appendChild(this.spaceMarker);
    Object.assign(this.rubberBand.style, { position: "absolute", border: `1px dashed ${css(theme().graphics.helper)}`, background: css(theme().graphics.preselection, 0.06), pointerEvents: "none", display: "none" });
    host.appendChild(this.rubberBand);
    this.setBackground("graduated");

    this.scene.add(this.ambient);
    // The key light follows the camera so that no orientation leaves the part dark.
    for (const camera of [this.parallelCamera, this.perspectiveCamera]) {
      const key = new THREE.DirectionalLight(0xffffff, 1.5);
      key.position.set(0.6, 1, 2);
      camera.add(key);
    }
    this.scene.add(this.components);
    this.capScene.add(this.bodyCaps, this.componentCaps, this.sectionCurves, this.sectionDecor);
    this.pickScene.add(this.pickComponents);
    this.scene.add(this.parallelCamera, this.perspectiveCamera, this.rasterImages, this.datums, this.body, this.preview, this.wire, this.sketches, this.highlights, this.annotation, this.pmi, this.pmiPlanes, this.arrow, this.activeSketch, this.threads, this.placeholders, this.curvature, this.simulation, this.axisCue);
    this.pickScene.add(this.pickDatums, this.pickBody, this.pickWire, this.pickSketches, this.pickSketchPoints, this.pickPoints, this.pickArrow);

    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("dblclick", this.onDoubleClick);
    canvas.addEventListener("contextmenu", (event) => event.preventDefault());
    // The middle button would otherwise start the browser's own scrolling.
    canvas.addEventListener("mousedown", (event) => event.preventDefault());
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    // For automation: a view whose context the browser took away draws nothing more.
    canvas.addEventListener("webglcontextlost", () => {
      if (this.disposed) return;
      host.dataset.contextLost = "true";
      this.loseRayTrace();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      if (this.disposed) return;
      delete host.dataset.contextLost;
      this.rebuildAfterContextLoss();
    });
    // A view drawn only on change shows nothing once the system dropped the window's surface, after a minimize above all.
    this.stopRedraw = watchRedraw(this.view, () => {
      if (!this.disposed && !this.renderer.getContext().isContextLost()) this.dirty = true;
    }, desktop?.onWindowShown);

    this.resizeObserver = new this.view.ResizeObserver(this.resize);
    this.resizeObserver.observe(host);
    this.orientation.copy(orientationOf(VIEW_ORIENTATIONS.trimetric));
    this.resize();
    this.rebuildDatums();
    this.fit(false);
    this.tick();
  }

  /** The animation loop, on the frames of the window that shows the host, which go on while the main window is hidden. */
  private readonly tick = (): void => {
    if (this.disposed) return;
    this.loop = this.view.requestAnimationFrame(this.tick);
    // A window moved to a screen of another density keeps its size: only the ratio tells.
    if (this.view.devicePixelRatio !== this.renderer.getPixelRatio()) {
      this.renderer.setPixelRatio(this.view.devicePixelRatio);
      this.resize();
    }
    this.frame();
  };

  // --- content ---------------------------------------------------------------------

  /** Replaces the displayed bodies, or removes them. */
  setMesh(mesh: Mesh | null, display: BodyDisplay[] = this.bodyDisplay): void {
    this.mesh = mesh;
    this.bodyDisplay = display;
    this.rebuildBody();
    if (mesh && mesh.indices.length > 0) this.tellContentDrawn();
  }

  /** How body `index` of the mesh of `setMesh` is shown. */
  bodyDisplayOf(index: number): BodyDisplay {
    return this.bodyDisplay[index] ?? {};
  }

  private movedBodies: ReadonlyMap<number, readonly number[]> = new Map();
  private readonly bodyBounds = new THREE.Box3();
  /** The moved body each face and edge id belongs to. */
  private movedIds = { faces: new Map<number, number>(), edges: new Map<number, number>() };

  /**
   * Bodies, by index, that `setComponents` draws elsewhere, with the matrix that takes them there: left
   * out of the drawing here, their highlights and threads drawn moved by it.
   */
  setMovedBodies(bodies: ReadonlyMap<number, readonly number[]>): void {
    const sameBodies = bodies.size === this.movedBodies.size && [...bodies.keys()].every((body) => this.movedBodies.has(body));
    if (sameBodies && [...bodies].every(([body, matrix]) => matrix.every((value, k) => value === this.movedBodies.get(body)![k]))) return;
    this.movedBodies = bodies;
    if (sameBodies) this.rebuildHighlights();
    else this.rebuildBody();
    this.setThreads(this.threadInput);
  }

  private readonly components = new THREE.Group();
  private readonly pickComponents = new THREE.Group();
  private componentBounds = new THREE.Box3();
  private partGeometry = new Map<number, { mesh: Mesh; faces: THREE.BufferGeometry; edges: THREE.BufferGeometry; pickFaces: THREE.BufferGeometry; pickEdges: THREE.BufferGeometry; lastFace: number; lastEdge: number }>();
  /** What `setComponents` was last given, drawn again when the rendering style changes. */
  private componentInput: { parts: ReadonlyMap<number, Mesh>; instances: readonly ComponentInstance[] } | null = null;

  /**
   * The components of an assembly: the mesh of each part, built once, drawn at every occurrence with
   * its matrix. Pick colours carry the ids of the assembly, the base of the occurrence added to the
   * ids of its part, so that a pick names the occurrence as the engine numbers it.
   */
  setComponents(parts: ReadonlyMap<number, Mesh>, instances: readonly ComponentInstance[], animate = false): void {
    const started = performance.now();
    const shared = new Set([...this.partGeometry.values()].flatMap((held) => [held.faces, held.edges, held.pickFaces, held.pickEdges]));
    for (const object of this.componentSingles) {
      object.removeFromParent();
      const drawable = object as THREE.Mesh;
      for (const material of [drawable.material].flat()) material?.dispose();
      if (drawable.geometry && !shared.has(drawable.geometry)) disposeGeometry(drawable.geometry);
    }
    this.componentSingles = [];
    this.movingObjects = this.movingObjects.filter(({ object }) => object.parent !== null);
    for (const [doc, held] of this.partGeometry) {
      if (parts.get(doc) === held.mesh) continue;
      this.dropBatches(doc);
      for (const geometry of [held.faces, held.edges, held.pickFaces, held.pickEdges]) geometry.dispose();
      this.partGeometry.delete(doc);
    }
    this.componentBounds.makeEmpty();
    this.componentInput = { parts, instances };
    const now = performance.now();
    const allowed = motionAllowed();
    const runs = new Map<string, MotionRun>();
    const settled = new Map<string, number[]>();
    const moving = instances.filter((instance) => !instance.translucent && !instance.interference);
    // Carriers first, so that what they carry starts with their run.
    for (const instance of [...moving.filter((each) => !each.carrier), ...moving.filter((each) => each.carrier)]) {
      const key = motionKey(instance);
      const carrierRun = instance.carrier ? runs.get(motionKey(instance.carrier)) : undefined;
      const shown = this.shownMatrix(key, now);
      const run = this.motionRuns.get(key);
      if (carrierRun) runs.set(key, { from: carrierRun.from, to: carrierRun.to, start: carrierRun.start, carried: instance.matrix });
      else if (run && !run.carried && sameMatrix(run.to, instance.matrix)) runs.set(key, run);
      else if (animate && allowed && shown && !sameMatrix(shown, instance.matrix)) runs.set(key, { from: shown, to: instance.matrix, start: now });
      settled.set(key, instance.matrix);
    }
    this.motionRuns = runs;
    this.settledMatrix = settled;
    this.movedBodyKeys = new Map(instances.flatMap((instance) => (instance.body === undefined ? [] : [[instance.body, motionKey(instance)] as const])));
    const colours = theme().graphics;
    const traits = styleTraits(this.style);
    const dull = deemphasis(colours.backgroundBottom);
    const capSources: DrawnSolid[] = [];
    const drawn: DrawnSolid[] = [];
    const wanted = new Map<string, { doc: number; kind: BatchKind; opacity: number; look: MeshLook | null; slots: Slot[] }>();
    // The theme's body colour is baked into a batch with looks, whose instances are white: it names the batch too.
    const lookName = (look: MeshLook | null) => (look ? `:${look.key}:${hex(colours.body)}` : "");
    const want = (kind: BatchKind, doc: number, opacity: number, slot: Slot, look: MeshLook | null = null): { name: string; index: number } => {
      const name = `${kind}:${doc}:${opacity}${lookName(look)}`;
      let batch = wanted.get(name);
      if (!batch) wanted.set(name, (batch = { doc, kind, opacity, look, slots: [] }));
      batch.slots.push(slot);
      return { name, index: batch.slots.length - 1 };
    };
    const gliding: { name: string; index: number; run: MotionRun }[] = [];
    const box = new THREE.Box3();
    const placed = new THREE.Matrix4();
    this.placingObjects = [];
    const looks = new Map<string, MeshLook | null>();
    for (const instance of instances) {
      const mesh = parts.get(instance.doc);
      if (!mesh) continue;
      let held = this.partGeometry.get(instance.doc);
      if (!held) {
        const built = this.buildSolid(mesh);
        built.faces.computeBoundingBox();
        held = { mesh, ...built, ...componentPickGeometry(mesh, built) };
        this.partGeometry.set(instance.doc, held);
      }
      const key = motionKey(instance);
      const run = this.motionRuns.get(key);
      const drawnAt = run ? this.shownMatrix(key, now)! : instance.matrix;
      const own = instance.colour ?? colours.body;
      const { plain, withLooks } = occurrenceTone(instance, traits.shaded, colours.body, dull.grey);
      const colour = instance.interference ? colours.curveConflicting : instance.state === "selected" ? colours.selection : instance.state === "preselected" ? colours.preselection : plain;
      const overridden = instance.translucency ? 1 - Math.min(Math.max(instance.translucency, 0), 95) / 100 : 1;
      const resting = instance.translucent ? 0.35 : instance.dimmed ? Math.min(dull.opacity, overridden) : overridden;
      // A dimmed occurrence under the highlight stays in its dull batch, which holds nearly every occurrence of its part, and is covered by a solid of its own, pushed back less than the faces and still behind the edges.
      const opacity = instance.dimmed && instance.state !== "normal" && !instance.translucent ? overridden : resting;
      const edgeColour = instance.state === "normal" ? (instance.dimmed ? blend(colours.edge, colours.backgroundBottom, 0.5) : colours.edge) : colour;
      // A selected or preselected component keeps its edges in every style: they carry its highlight.
      const showEdges = traits.edges || instance.state !== "normal";
      if (resting === 1) for (const geometry of this.solidsOf(mesh, held.faces)) capSources.push({ geometry, colour: own, key, matrix: instance.matrix });
      if (!instance.translucent && !instance.interference) drawn.push({ geometry: held.faces, colour: own, key, matrix: instance.matrix });
      const single = (object: THREE.Object3D) => {
        object.matrixAutoUpdate = false;
        object.matrix.fromArray(drawnAt);
        object.matrixWorldNeedsUpdate = true;
        if (run) this.movingObjects.push({ object, run });
        this.components.add(object);
        this.componentSingles.push(object);
        return object;
      };
      if (instance.placing !== undefined || instance.interference) {
        // Few and short-lived, and moved by `movePlacing` without drawing the assembly again: objects of their own.
        const first = this.componentSingles.length;
        single(new THREE.Mesh(held.faces, new THREE.MeshStandardMaterial({ color: hex(colour), ...surfaceFinish(this.style), transparent: opacity < 1, opacity, depthWrite: opacity === 1 && traits.occluding, colorWrite: traits.shaded, ...BEHIND }))).renderOrder = opacity < 1 ? 1 : 0;
        if (traits.dimHidden) single(new THREE.LineSegments(held.edges, new THREE.LineBasicMaterial({ color: hex(edgeColour), transparent: true, opacity: 0.22, depthTest: false }))).renderOrder = -1;
        if (showEdges) single(new THREE.LineSegments(held.edges, new THREE.LineBasicMaterial({ color: hex(edgeColour) })));
        if (instance.placing !== undefined) this.placingObjects[instance.placing] = this.componentSingles.slice(first);
      } else {
        const slot = (tone: Rgb): Slot => ({ key, matrix: drawnAt, colour: new THREE.Color(hex(tone)) });
        const glide = (at: { name: string; index: number }) => run && gliding.push({ ...at, run });
        // A recoloured occurrence is drawn in one colour, over its looks; a highlighted one keeps its batch, see `highlightOverLooks`.
        let look: MeshLook | null = null;
        const ownFaces = traits.shaded && instance.faceDisplay !== undefined ? instance.faceDisplay : null;
        if (withLooks || ownFaces) {
          const named = `${instance.doc}${instance.lookKey ? `=${instance.lookKey}` : ""}${instance.dimmed ? ":dim" : ""}${ownFaces ? `:${ownFaces.key}:${instance.colour?.join(".") ?? ""}` : ""}`;
          if (!looks.has(named)) {
            const faces = withLooks ? faceLooks(instance.looks!, this.style) : new Map<number, ReturnType<typeof colourLook>>();
            setSurfaceCoordinates(held.faces, mesh, (id) => faces.get(id)?.texture);
            for (const [id, own] of ownFaces?.faces ?? []) faces.set(id, colourLook(own.colour ?? faces.get(id)?.color ?? ((instance.colour ?? colours.body).map((channel) => channel / 255) as Vec3), own.translucency));
            const made = instance.dimmed ? deemphasisedMeshLook(mesh.faceRanges, faces, dull.grey, plain) : meshLook(mesh.faceRanges, faces);
            // Faces without a look of their own keep the occurrence's colour.
            looks.set(named, made && !instance.dimmed && instance.colour ? { ...made, base: instance.colour, key: `${made.key}-c${instance.colour.join(".")}` } : made);
          }
          look = looks.get(named)!;
        }
        glide(want("faces", instance.doc, resting, slot(look && instance.state === "normal" ? WHITE : colour), look));
        if (opacity !== resting) {
          const cover = single(new THREE.Mesh(held.faces, new THREE.MeshStandardMaterial({ color: hex(colour), ...surfaceFinish(this.style), transparent: opacity < 1, opacity, depthWrite: opacity === 1 && traits.occluding, colorWrite: traits.shaded, ...BEHIND, polygonOffsetFactor: 0.5, polygonOffsetUnits: 0.5 })));
          cover.renderOrder = opacity < 1 ? 1 : 0;
          cover.userData.untraced = true;
        }
        if (traits.dimHidden) glide(want("dim", instance.doc, 1, slot(edgeColour)));
        // A line font or width of its own makes the edges of the occurrence objects of their own, out of the batch of its part.
        const styled = instance.state === "normal" && ((instance.font !== undefined && instance.font !== "solid") || instance.width !== undefined);
        if (showEdges && !styled) glide(want("edges", instance.doc, 1, slot(edgeColour)));
        if (showEdges && styled) {
          const at = held.edges.getAttribute("position");
          for (let i = 0; i < mesh.edgeRanges.length; i += 3) {
            const [first, count] = [mesh.edgeRanges[i + 1]!, mesh.edgeRanges[i + 2]!];
            if (count < 2) continue;
            const flat = new Float32Array((count - 1) * 6);
            for (let k = 0; k + 1 < count; k++) flat.set([at.getX(first + k), at.getY(first + k), at.getZ(first + k), at.getX(first + k + 1), at.getY(first + k + 1), at.getZ(first + k + 1)], k * 6);
            const drawn = fontSegments(flat, instance.font);
            if (drawn.length >= 6) single(fatLines(drawn, this.lineMaterial({ color: hex(edgeColour), linewidth: widthPixels(instance.width, 1.2) })));
          }
        }
      }
      for (const [entity, state] of instance.highlights ?? []) {
        const [kind, id] = [entity[0], Number(entity.slice(2))];
        const side = state === "source" || state === "target";
        const tone = hex(state === "selected" ? colours.selection : state === "preselected" ? colours.preselection : state === "source" ? colours.axisX : colours.axisZ);
        const ranges = kind === "f" ? mesh.faceRanges : mesh.edgeRanges;
        const base = kind === "f" ? instance.faceBase : instance.edgeBase;
        for (let i = 0; i < ranges.length; i += 3) {
          if (base + ranges[i]! !== id) continue;
          const [first, count] = [ranges[i + 1]!, ranges[i + 2]!];
          const part = new THREE.BufferGeometry();
          if (kind === "f") {
            part.setAttribute("position", held.faces.getAttribute("position"));
            part.setAttribute("normal", held.faces.getAttribute("normal"));
            part.setIndex(Array.from(mesh.indices.subarray(first, first + count)));
            borrows(part, ["position", "normal"]);
            // The sides of a join lie between two bodies: they show through, the source over the target.
            const material = side ? new THREE.MeshBasicMaterial({ color: tone, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false }) : new THREE.MeshStandardMaterial({ color: tone, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
            const highlight = single(new THREE.Mesh(part, material));
            highlight.renderOrder = state === "source" ? 5 : side ? 4 : 1;
            highlight.userData.untraced = true;
          } else {
            part.setAttribute("position", held.edges.getAttribute("position"));
            const segments: number[] = [];
            for (let k = first; k + 1 < first + count; k++) segments.push(k, k + 1);
            part.setIndex(segments);
            borrows(part, ["position"]);
            single(new THREE.LineSegments(part, new THREE.LineBasicMaterial({ color: tone, depthTest: false }))).renderOrder = 2;
          }
        }
      }
      if (!instance.translucent && !instance.interference) {
        // What is picked and measured is at the final position from the first frame of a glide.
        const code = (base: number): Slot => ({ key, matrix: instance.matrix, colour: pickSlotColour(base), value: base });
        if (!instance.unpickable && pickable(instance.faceBase, held.lastFace)) want("pickFaces", instance.doc, 1, code(pickBase("face", instance.faceBase)));
        if (!instance.unpickable && pickable(instance.edgeBase, held.lastEdge)) want("pickEdges", instance.doc, 1, code(pickBase("edge", instance.edgeBase)));
        this.componentBounds.union(box.copy(held.faces.boundingBox!).applyMatrix4(placed.fromArray(instance.matrix)));
      }
    }
    for (const [name, batch] of this.batches) if (!wanted.has(name)) this.dropBatch(name, batch);
    let batchesMade = 0;
    const looked = [...wanted.values()].flatMap((batch) => (batch.look ? [`${batch.slots.length}x${batch.look.base ? "dim " : ""}${batch.look.materials.map((material) => material.name).join("+")}`] : []));
    // Published for automation: occurrences drawn with looks, and the materials of each part, as "2xBrushed Steel+Clear Glass|1xdim Brushed Steel|...".
    this.host.dataset.componentLooks = looked.sort().join("|");
    for (const [name, { doc, kind, opacity, look, slots }] of wanted) {
      const held = this.batches.get(name);
      const { batch, rebuilt } = syncBatch(held, slots, (count) => this.makeBatch(this.partGeometry.get(doc)!, kind, opacity, count, look));
      if (!rebuilt) continue;
      batchesMade++;
      if (held) this.dropBatch(name, held);
      (kind === "pickFaces" || kind === "pickEdges" ? this.pickComponents : this.components).add(batch.object);
      this.batches.set(name, { ...batch, doc });
    }
    this.glidingSlots = gliding.map(({ name, index, run }) => ({ batch: this.batches.get(name)!, index, run }));
    const capsChanged = !sameSolids(capSources, this.componentCapSources);
    this.componentCapSources = capSources;
    const curvesChanged = !sameSolids(drawn, this.componentDrawn);
    this.componentDrawn = drawn;
    this.bounds.makeEmpty();
    if (this.faceGeometry) this.bounds.copy(this.bodyBounds);
    this.bounds.union(this.componentBounds);
    this.host.dataset.dimmedComponents = String(instances.filter((instance) => instance.dimmed).length);
    this.host.dataset.componentBounds = this.componentBounds.isEmpty() ? "" : [...this.componentBounds.min.toArray(), ...this.componentBounds.max.toArray()].map((value) => Math.round(value * 1000) / 1000 + 0).join(",");
    if (capsChanged) this.rebuildCaps("components");
    else this.placeFills();
    this.rebuildHandle();
    if (curvesChanged) this.scheduleCurves();
    this.applyCamera();
    this.dirty = true;
    this.placeMovedBodies(now);
    this.placeGround();
    this.publishMotion(now);
    this.componentsTime = performance.now() - started;
    this.batchesMade = batchesMade;
    if (parts.size > 0 && instances.length > 0) this.tellContentDrawn();
  }

  /** The occurrences drawn, one instanced object per part, kind and opacity, kept across calls of `setComponents`. */
  private batches = new Map<string, Batch & { doc: number }>();
  /** Objects drawn for one occurrence alone: its face and edge highlights, a dimmed occurrence highlighted, a part being placed, the solid in common. */
  private componentSingles: THREE.Object3D[] = [];
  private glidingSlots: { batch: Batch; index: number; run: MotionRun }[] = [];
  /** What the section curves are made of, so that they are made again only when it changes. */
  private componentDrawn: DrawnSolid[] = [];

  private makeBatch(held: { faces: THREE.BufferGeometry; edges: THREE.BufferGeometry; pickFaces: THREE.BufferGeometry; pickEdges: THREE.BufferGeometry }, kind: BatchKind, opacity: number, count: number, look: MeshLook | null = null): THREE.InstancedMesh {
    const traits = styleTraits(this.style);
    switch (kind) {
      case "faces": {
        if (look) {
          // Groups live on a geometry, and occurrences of one part may differ in looks: each look has a geometry of its own
          // over the part's buffers. Never disposed, as disposing it would free the shared buffers; it goes with `held`.
          const looked = (held as { looked?: Map<string, THREE.BufferGeometry> }).looked ?? new Map<string, THREE.BufferGeometry>();
          (held as { looked?: Map<string, THREE.BufferGeometry> }).looked = looked;
          let geometry = looked.get(look.key);
          if (!geometry) {
            geometry = new THREE.BufferGeometry();
            geometry.setIndex(held.faces.index);
            for (const group of look.groups) geometry.addGroup(group.start, group.count, group.material);
            looked.set(look.key, geometry);
          }
          // Surface coordinates may be set on the part's geometry after this one was made.
          for (const [name, attribute] of Object.entries(held.faces.attributes)) if (geometry.getAttribute(name) !== attribute) geometry.setAttribute(name, attribute);
          const finishes = look.materials.map(finishOf);
          const materials = [finishMaterial(look.base ?? theme().graphics.body, null, this.style, opacity), ...finishes.map((finish) => finishMaterial(finish.colour, finish, this.style, opacity))];
          for (const material of materials) highlightOverLooks(material);
          const faces = new THREE.InstancedMesh(geometry, materials, count);
          faces.renderOrder = opacity < 1 ? 1 : 0;
          return faces;
        }
        const faces = new THREE.InstancedMesh(held.faces, new THREE.MeshStandardMaterial({ color: 0xffffff, ...surfaceFinish(this.style), transparent: opacity < 1, opacity, depthWrite: opacity === 1 && traits.occluding, colorWrite: traits.shaded, ...BEHIND }), count);
        faces.renderOrder = opacity < 1 ? 1 : 0;
        return faces;
      }
      case "dim": {
        const dim = new InstancedLines(held.edges, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthTest: false }), count);
        dim.renderOrder = -1;
        return dim;
      }
      case "edges":
        return new InstancedLines(held.edges, new THREE.LineBasicMaterial({ color: 0xffffff }), count);
      case "pickFaces":
        return new THREE.InstancedMesh(held.pickFaces, new THREE.ShaderMaterial({ ...componentPickShader, ...BEHIND }), count);
      case "pickEdges":
        return new InstancedLines(held.pickEdges, new THREE.ShaderMaterial(componentPickShader), count);
    }
  }

  private dropBatch(name: string, batch: Batch): void {
    batch.object.removeFromParent();
    for (const material of [batch.object.material].flat()) material.dispose();
    batch.object.dispose();
    if (this.batches.get(name) === batch) this.batches.delete(name);
  }

  /** Drops the batches of a part, or all of them: their geometry or their materials no longer hold. */
  private dropBatches(doc?: number): void {
    for (const [name, batch] of this.batches) if (doc === undefined || batch.doc === doc) this.dropBatch(name, batch);
  }

  private placingObjects: THREE.Object3D[][] = [];

  /** Moves the parts being placed to new matrices, by their `placing` index. */
  movePlacing(matrices: readonly (readonly number[])[]): void {
    this.host.dataset.placingAt = matrices[0] ? [12, 13, 14].map((k) => Math.round(matrices[0]![k]! * 1000) / 1000 + 0).join(",") : "";
    matrices.forEach((matrix, index) => {
      for (const object of this.placingObjects[index] ?? []) {
        object.matrix.fromArray(matrix);
        object.matrixWorldNeedsUpdate = true;
      }
    });
    this.dirty = true;
    this.studio?.castersMoved();
  }

  private motionRuns = new Map<string, MotionRun>();
  private settledMatrix = new Map<string, number[]>();
  private movingObjects: { object: THREE.Object3D; run: MotionRun }[] = [];

  /** Where an occurrence is drawn now: partway along its run, or where it last settled. */
  private shownMatrix(key: string, now: number): number[] | undefined {
    const run = this.motionRuns.get(key);
    if (!run) return this.settledMatrix.get(key);
    return runFrame(run, now);
  }

  /** The instance key of each moved body that `setComponents` draws, by body. */
  private movedBodyKeys = new Map<number, string>();
  /** The groups that carry the highlights and threads of each moved body. */
  private movedBodyGroups: { body: number; group: THREE.Object3D }[] = [];

  /** Where a moved body is drawn now: with its instance, partway along a glide, or where `setMovedBodies` puts it. */
  private movedBodyMatrix(body: number, now: number): readonly number[] | undefined {
    const key = this.movedBodyKeys.get(body);
    return (key === undefined ? undefined : this.shownMatrix(key, now)) ?? this.movedBodies.get(body);
  }

  private movedBodyGroup(body: number, parent: THREE.Object3D): THREE.Group {
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    group.matrix.fromArray(this.movedBodyMatrix(body, performance.now()) as number[]);
    parent.add(group);
    this.movedBodyGroups = [...this.movedBodyGroups.filter((each) => each.group.parent), { body, group }];
    return group;
  }

  private placeMovedBodies(now: number): void {
    this.movedBodyGroups = this.movedBodyGroups.filter((each) => each.group.parent);
    for (const { body, group } of this.movedBodyGroups) {
      const matrix = this.movedBodyMatrix(body, now);
      if (!matrix) continue;
      group.matrix.fromArray(matrix as number[]);
      group.matrixWorldNeedsUpdate = true;
    }
  }

  componentsGliding(): boolean {
    return this.motionRuns.size > 0;
  }

  private stepMotion(): void {
    if (this.motionRuns.size === 0) return;
    const now = performance.now();
    for (const { object, run } of this.movingObjects) {
      object.matrix.fromArray(runFrame(run, now));
      object.matrixWorldNeedsUpdate = true;
    }
    const moved = new Set<THREE.InstancedMesh>();
    for (const { batch, index, run } of this.glidingSlots) {
      moveInstance(batch, index, runFrame(run, now));
      moved.add(batch.object);
    }
    for (const object of moved) moveInstances(object);
    this.glidingSlots = this.glidingSlots.filter(({ run }) => now - run.start < COMPONENT_MOTION_MS);
    this.placeMovedBodies(now);
    for (const [key, run] of this.motionRuns) if (now - run.start >= COMPONENT_MOTION_MS) this.motionRuns.delete(key);
    const ended = this.motionRuns.size === 0;
    this.movingObjects = this.movingObjects.filter(({ run }) => now - run.start < COMPONENT_MOTION_MS);
    this.dirty = true;
    this.studio?.castersMoved();
    // The section curves of a gliding component follow it.
    if (this.clipping?.curves.show) this.scheduleCurves();
    this.publishMotion(now);
    if (ended) for (const listener of this.motionEndListeners) listener();
  }

  private readonly motionEndListeners = new Set<() => void>();

  /** Called when the last gliding component has arrived, so that what was drawn as moving until then can be drawn as it is. */
  onMotionEnd(listener: () => void): () => void {
    this.motionEndListeners.add(listener);
    return () => this.motionEndListeners.delete(listener);
  }

  /** Published for automation: whether components are gliding, and where each is drawn (translation by face base). */
  private publishMotion(now: number): void {
    if (this.motionRuns.size > 0) this.host.dataset.componentMotion = "true";
    else delete this.host.dataset.componentMotion;
    const positions: Record<string, number[]> = {};
    for (const [key, matrix] of this.settledMatrix) {
      const at = this.shownMatrix(key, now) ?? matrix;
      positions[key] = [at[12]!, at[13]!, at[14]!].map((value) => Math.round(value * 1000) / 1000);
    }
    this.host.dataset.componentPositions = JSON.stringify(positions);
  }

  /** How each body is shown, in the order of the bodies of the mesh. */
  setBodyDisplay(display: BodyDisplay[]): void {
    this.bodyDisplay = display;
    this.rebuildBody();
  }

  setRenderStyle(style: RenderStyle): void {
    this.style = style;
    if (style !== "studio") this.setRayTraced(false);
    if (style === "studio") this.enterStudio();
    else this.leaveStudio();
    // The environment lights the faces from every side already: the ambient light gives way to it, or the part washes out.
    this.ambient.intensity = style === "studio" ? AMBIENT * 0.25 : AMBIENT;
    // Published for automation: the style is not readable from the image alone.
    this.host.dataset.renderStyle = style;
    this.rebuildBody();
    // The materials of the batches and the caps depend on the style.
    this.dropBatches();
    this.componentCapSources = [];
    if (this.componentInput) this.setComponents(this.componentInput.parts, this.componentInput.instances);
    if (this.previewMesh) this.setPreview(this.previewMesh, this.previewTool, this.previewChanged);
  }

  /** The scene of Studio: environment, background and ground shadow. Takes effect at once when Studio is shown. */
  setStudioScene(scene: StudioScene): void {
    const same = JSON.stringify(scene) === JSON.stringify(this.studioScene);
    this.studioScene = scene;
    this.publishScene();
    if (isHdri(scene.map)) void this.whenLoaded(scene.map);
    if (same || !this.studio) return;
    this.studio.setScene(scene);
    this.placeGround();
  }

  /** The floor kept with the part: Studio's shadow lies on it, and the path tracer traces it unless it only catches the shadow. */
  setFloor(floor: FloorSettings): void {
    if (JSON.stringify(floor) === JSON.stringify(this.floor)) return;
    this.floor = floor;
    this.publishScene();
    if (!this.studio) return;
    this.studio.setFloor(floor);
    this.placeGround();
  }

  // Published for automation: the scene and the floor are not readable from the image alone.
  private publishScene(): void {
    const { studioScene: scene, floor } = this;
    const turned = scene.rotation === 0 ? "" : `@${scene.rotation}`;
    this.host.dataset.studioScene = `${scene.environment}|${scene.groundShadow ? "shadow" : "none"}|${scene.background}|${scene.map}${turned}|${floor.plane}:${floor.offset ?? "under"}`;
    this.host.dataset.floor = floor.on ? `${floor.material}|${floorNormal(floor).map((k) => Math.round(k * 1000) / 1000 + 0).join(",")}` : "off";
  }

  /** A photographed environment is drawn black until its file is loaded, then again from it. */
  private async whenLoaded(map: StudioScene["map"]): Promise<void> {
    if (!isHdri(map)) return;
    this.host.dataset.environmentLoaded = "";
    try {
      await loadHdri(map);
    } catch {
      this.host.dataset.environmentLoaded = "failed";
      return;
    }
    if (this.studioScene.map !== map) return;
    this.host.dataset.environmentLoaded = map;
    this.studio?.refreshEnvironment();
    this.dirty = true;
  }

  /** The user lights of the part: Studio and Ray Traced Studio light the faces with those switched on. */
  setSceneLights(lights: SceneLight[]): void {
    if (JSON.stringify(lights) === JSON.stringify(this.sceneLights)) return;
    this.sceneLights = lights;
    for (const { light } of this.madeLights) light.dispose();
    this.userLights.clear();
    this.madeLights = makeLights(lights);
    for (const { light } of this.madeLights) {
      this.userLights.add(light);
      const target = (light as THREE.DirectionalLight).target;
      if (target) this.userLights.add(target);
    }
    // Published for automation: the lights are not readable from the image alone.
    this.host.dataset.sceneLights = this.madeLights.map(({ source }) => `${source.kind}:${source.fixed}`).join("|");
    this.dirty = true;
  }

  /** Half the diagonal of what is drawn, or 100 when nothing is. */
  sceneSpan(): number {
    return this.bounds.isEmpty() ? 100 : this.bounds.getSize(new THREE.Vector3()).length() / 2;
  }

  private viewFrame(): { centre: THREE.Vector3; orientation: THREE.Quaternion } {
    return { centre: this.centre, orientation: this.orientation };
  }

  private traceScene(): TraceScene {
    return { intensity: this.rayTraceIntensity(), map: this.studioScene.map, up: floorNormal(this.floor), rotation: this.studioScene.rotation, lights: this.sceneLights, frame: this.viewFrame() };
  }

  private enterStudio(): void {
    this.studio ??= new StudioStage(this.renderer, this.scene, [this.body, this.components], this.studioScene, this.floor);
    this.scene.add(this.userLights);
    this.placeGround();
  }

  private leaveStudio(): void {
    this.userLights.removeFromParent();
    this.studio?.dispose();
    this.studio = null;
    this.host.dataset.groundShadow = "false";
    this.host.dataset.floorReflection = "false";
    this.dirty = true;
  }

  /** Lays the ground under everything drawn; meshes added since are made to cast. */
  private placeGround(): void {
    if (!this.studio) return;
    this.studio.place(this.bounds);
    this.host.dataset.groundShadow = String(this.studio.groundShown);
    this.host.dataset.floorReflection = String(this.studio.reflectionShown);
    this.dirty = true;
  }

  /** Before each render of the main scene. */
  private prepareStudio(backdrop = true): void {
    if (this.studio) placeLights(this.madeLights, this.viewFrame());
    this.studio?.prepare({ orientation: this.orientation, aspect: this.host.clientWidth / Math.max(this.host.clientHeight, 1), camera: this.camera, clip: this.clipPlaneObjects }, backdrop, this.windowColours());
  }

  // --- Ray Traced Studio ------------------------------------------------------------

  /** Why this window cannot ray trace, or null; asked of the graphics card once. */
  rayTraceProblem(): string | null {
    if (this.rayTraceCheck === undefined) this.rayTraceCheck = rayTraceProblem(this.renderer);
    return this.rayTraceCheck;
  }

  /** The graphics card the window draws with, as the browser names it, or null when it hides it. */
  graphicsCard(): string | null {
    const gl = this.renderer.getContext();
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name: unknown = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    return typeof name === "string" && name.length > 0 ? name : null;
  }

  /**
   * Ray Traced Studio: the samples refine while the view stays still and start again when it or
   * what is drawn changes. Studio only; the path tracer is loaded the first time it is asked for.
   */
  setRayTraced(on: boolean): void {
    const wanted = on && this.style === "studio" && this.rayTraceProblem() === null;
    if (wanted === this.rayTraceWanted) return;
    this.rayTraceWanted = wanted;
    this.rayTracePaused = false;
    this.rayTraceStatusShown = null;
    this.endRayTraceLoss();
    this.rayTraceLosses = new ContextLosses();
    if (!wanted) {
      this.rayTrace?.dispose();
      this.rayTrace = null;
      this.host.dataset.rayTraced = "off";
      delete this.host.dataset.raySamples;
      delete this.host.dataset.rayFirstImage;
      delete this.host.dataset.rayPhases;
      this.rayTraceBar.remove();
      this.dirty = true;
      this.publishGlMemory();
      return;
    }
    this.startRayTrace();
  }

  private startRayTrace(budget?: number): void {
    this.host.dataset.rayTraced = "loading";
    this.restartRayTraceClock();
    this.rayTraceTimes = new RayTraceTimes();
    this.showRayTraceBar();
    this.rayTraceFailed = false;
    void this.loadRayTracer(budget).then((tracer) => {
      if (!this.rayTraceWanted || this.disposed || this.rayTrace || this.rayTraceFailed || this.rayTraceLost) return tracer.dispose();
      this.rayTrace = tracer;
      this.rayTraceTimes.mark("load");
      this.host.dataset.rayTraced = "on";
      this.updateRayTraceBar(true);
      this.dirty = true;
    }, (error: unknown) => {
      if (!this.rayTraceWanted || this.disposed || this.rayTraceFailed) return;
      this.failRayTrace(`Ray Traced Studio could not start: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /**
   * Three uploads again what it keeps in memory; the studio's prefiltered environment and shadows
   * lived on the card only, and so did everything the path tracer uploaded: a tracer lost with the
   * context is made anew, from a smaller budget.
   */
  private rebuildAfterContextLoss(): void {
    if (this.studio) {
      this.studio.dispose();
      this.studio = null;
      this.enterStudio();
    }
    this.rayTraceCheck = undefined;
    this.resize();
    this.dirty = true;
    if (!this.rayTraceLost || !this.rayTraceWanted) return;
    this.endRayTraceLoss();
    this.rayTraceNote = "Ray Traced Studio: resumed, graphics context restored";
    this.startRayTrace(this.rayTraceLosses.resumeBudget());
  }

  /**
   * A lost context never finishes compiling a program begun in it, nor keeps what the tracer
   * uploaded: the tracer is dropped and the bar waits for the context to come back.
   */
  private loseRayTrace(): void {
    if (!this.rayTraceWanted || (this.rayTraceFailed && !this.rayTraceLost)) return;
    const tracer = this.rayTrace;
    const memory = this.renderer.info.memory;
    const line = `Ray Traced Studio lost the graphics context: ${this.rayTraceStage ?? (tracer?.shown ? `${tracer.samples} samples` : "before the first image")}, ${tracer ? JSON.stringify(tracer.pacing) : "no tracer"}, ${memory.textures} textures, ${memory.geometries} geometries, ${this.renderer.info.programs?.length ?? 0} programs`;
    console.warn(line);
    desktop?.log?.(line);
    tracer?.dispose();
    this.rayTrace = null;
    this.dirty = true;
    this.rayTraceNote = null;
    if (this.rayTraceLosses.lost(performance.now()) === "stop") {
      this.rayTraceLost = false;
      return this.failRayTrace("Ray Traced Studio stopped: graphics context lost too often");
    }
    this.rayTraceLost = true;
    this.failRayTrace("Ray Traced Studio: graphics context lost, waiting for it to come back");
    this.host.dataset.rayTraced = "lost";
    this.callbacks.onRayTraceProgress?.((this.rayTraceStatusShown = "Ray Traced Studio: graphics context lost, waiting for it to come back"));
    if (this.rayTraceLostTimer !== null) clearTimeout(this.rayTraceLostTimer);
    // A context the browser keeps from the page, after too many resets, never comes back.
    this.rayTraceLostTimer = setTimeout(() => {
      this.rayTraceLostTimer = null;
      if (this.rayTraceLost && !this.disposed) this.failRayTrace("Ray Traced Studio stopped: graphics context lost");
    }, RESTORE_WAIT_MS);
  }

  /** For automation: what three holds on the card, to tell a leak from a run of Ray Traced Studio to the next. */
  private publishGlMemory(): void {
    const { memory, programs } = this.renderer.info;
    this.host.dataset.glMemory = `${memory.textures}|${memory.geometries}|${programs?.length ?? 0}`;
  }

  private endRayTraceLoss(): void {
    this.rayTraceLost = false;
    this.rayTraceNote = null;
    if (this.rayTraceLostTimer !== null) clearTimeout(this.rayTraceLostTimer);
    this.rayTraceLostTimer = null;
  }

  private failRayTrace(message: string): void {
    this.rayTraceFailed = true;
    this.host.dataset.rayTraced = "failed";
    this.rayTraceBar.replaceChildren(Object.assign(document.createElement("span"), { textContent: tm(message) }));
    if (message.startsWith("Ray Traced Studio stopped")) this.callbacks.onRayTraceProgress?.((this.rayTraceStatusShown = "Ray Traced Studio: stopped, graphics context lost"));
  }

  /** Ray Traced Studio Preferences: applied at once, the samples starting again when what they trace changes. */
  setRayTraceSettings(settings: RayTraceSettings): void {
    this.rayTraceSettings = settings;
    this.rayTrace?.configure(settings);
    // A target raised past the samples gathered: the clock stopped at the old one runs again.
    const clock = this.rayTraceClock;
    if (this.rayTrace && !this.rayTracePaused && clock.since === null) clock.since = performance.now();
    this.dirty = true;
    this.updateRayTraceBar(true);
  }

  /** Pause: the samples gathered stay on screen and no more are added until Resume or a change of the view. */
  pauseRayTrace(paused = !this.rayTracePaused): void {
    if (paused === this.rayTracePaused) return;
    this.rayTracePaused = paused;
    const clock = this.rayTraceClock;
    if (paused && clock.since !== null) [clock.elapsed, clock.since] = [clock.elapsed + performance.now() - clock.since, null];
    else if (!paused && clock.since === null) clock.since = performance.now();
    this.updateRayTraceBar(true);
  }

  /** Restart: the samples start again from none, as after a change of the view. */
  restartRayTrace(): void {
    this.rayTrace?.forget();
    this.rayTracePaused = false;
    this.dirty = true;
  }

  private restartRayTraceClock(): void {
    this.rayTraceClock = { elapsed: 0, since: performance.now(), first: null };
  }

  /** Milliseconds spent rendering since the samples last started again, pauses left out. */
  private rayTraceElapsed(): number {
    const clock = this.rayTraceClock;
    return clock.elapsed + (clock.since === null ? 0 : performance.now() - clock.since);
  }

  private async loadRayTracer(budget?: number): Promise<RayTracer> {
    const { RayTracer } = await import("../render/pathTrace");
    const tracer = new RayTracer(this.renderer, {
      raster: () => this.renderScene(),
      backdrop: (camera) => this.drawBackdrop(camera),
    }, budget);
    tracer.configure(this.rayTraceSettings);
    return tracer;
  }

  /**
   * The faces the path tracer draws: those of the part and of the components, not previews, datums or
   * highlights; cut by the section shown, with its caps.
   */
  private traceContent(): TraceContent {
    const roots = [this.body, this.components];
    const floor = tracedFloor(this.floor, this.bounds);
    const section = this.clipping;
    if (!section) return { roots, clip: [], floor };
    const clip = sectionPlanes(section);
    const caps = section.cap.show ? this.traceCapGroup(section, clip, rayTraceContentKey(roots)) : null;
    return { roots: caps ? [...roots, caps] : roots, clip, floor };
  }

  private readonly traceCaps = new THREE.Group();
  private traceCapKey = "";

  /** The caps of the closed solids as faces of their own, unclipped, in the cap colour of each. */
  private traceCapGroup(section: ViewSection, clip: readonly ClipPlane[], content: string): THREE.Group {
    const key = `${JSON.stringify(section)}|${content}`;
    if (key === this.traceCapKey) return this.traceCaps;
    this.traceCapKey = key;
    disposeChildren(this.traceCaps);
    const now = performance.now();
    const byColour = new Map<number, number[]>();
    const sources = [...this.bodyCapSources.map((source) => ({ ...source, key: null, matrix: null })), ...this.componentCapSources];
    for (const source of sources) {
      const geometry = source.geometry;
      const index = geometry.getIndex();
      if (!index) continue;
      const matrix = source.key === null || source.matrix === null ? undefined : (this.shownMatrix(source.key, now) ?? source.matrix);
      const colour = hex(this.sectionColour(section.cap.colour, source.colour));
      const found = sectionCaps(geometry.getAttribute("position").array, index.array, geometry.drawRange.start, Math.min(geometry.drawRange.count, index.count - geometry.drawRange.start), clip, matrix);
      let list = byColour.get(colour);
      if (!list) byColour.set(colour, (list = []));
      for (const value of found) list.push(value);
    }
    for (const [colour, triangles] of byColour) {
      if (triangles.length === 0) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(triangles), 3));
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: colour, roughness: 0.7, metalness: 0 }));
      mesh.userData.unclipped = true;
      this.traceCaps.add(mesh);
    }
    this.traceCaps.updateMatrixWorld(true);
    return this.traceCaps;
  }

  private rayTraceIntensity(): number {
    return this.studioScene.environment * 2 ** this.rayTraceSettings.exposure;
  }

  private stepRayTrace(tracer: RayTracer): void {
    let restarted = false;
    if (this.dirty) {
      this.placeHandleLabels();
      this.orientPmi();
      this.prepareStudio();
      this.scene.updateMatrixWorld();
      // Building the scene holds the main thread: the bar says so on a frame painted before it starts.
      if (!this.rayTraceAnnounced && tracer.contentChanged(this.traceContent())) {
        this.rayTraceAnnounced = true;
        this.rayTraceStage = "Preparing the scene";
        this.updateRayTraceBar(true);
        return;
      }
      this.dirty = false;
      this.rayTraceAnnounced = false;
      const building = tracer.contentChanged(this.traceContent());
      if (tracer.follow(this.traceContent(), this.camera, this.traceScene())) {
        this.rayTracePaused = false;
        // Until a first image shows, the clock runs from the request, the loading of the tracer counted.
        if (this.rayTraceClock.first !== null) this.restartRayTraceClock();
        else this.rayTraceClock.since ??= performance.now();
        restarted = true;
      }
      // An image drawn off screen in the meantime cleared the window: what was gathered is shown again.
      else if (tracer.shown) tracer.present();
      if (building) this.rayTraceTimes.mark("scene");
    }
    const times = this.rayTraceTimes;
    if (times.sampled && !tracer.compiling && times.has("scene")) times.mark("compile");
    this.rayTraceStage = tracer.compiling ? "Compiling the shaders" : null;
    if (this.rayTracePaused || this.rayTraceFinished(tracer)) return this.updateRayTraceBar();
    // A new view while the GPU still traces the last batch: the raster follows the mouse until it is done.
    if (!tracer.sample()) {
      if (restarted) this.renderScene();
      return this.updateRayTraceBar();
    }
    times.sampled = true;
    const clock = this.rayTraceClock;
    if (clock.first === null && tracer.shown) {
      clock.first = this.rayTraceElapsed();
      // Published for automation: the time from the request to the first traced image on screen.
      this.host.dataset.rayFirstImage = String(Math.round(clock.first));
      if (!times.has("first")) {
        times.mark("first");
        this.host.dataset.rayPhases = JSON.stringify(times.phases());
        const line = `Ray Traced Studio first image: ${times.summary()}`;
        console.info(line);
        desktop?.log?.(line);
      }
    }
    this.updateRayTraceBar();
  }

  /** The target reached: the clock stops with it. */
  private rayTraceFinished(tracer: RayTracer): boolean {
    const done = rayTraceDone(this.rayTraceSettings, tracer.samples, this.rayTraceElapsed());
    const clock = this.rayTraceClock;
    if (done && clock.since !== null) [clock.elapsed, clock.since] = [clock.elapsed + performance.now() - clock.since, null];
    return done;
  }


  /** The background and the ground shadow, without the faces: what the samples are laid over. */
  private drawBackdrop(camera: THREE.Camera): void {
    const renderer = this.renderer;
    this.backdropScene.background = this.scene.background;
    renderer.clippingPlanes = [];
    renderer.render(this.backdropScene, camera);
    this.backdropScene.background = null;
    this.studio?.drawGround(camera);
  }

  private readonly backdropScene = new THREE.Scene();
  private rayTraceStatusShown: string | null = null;

  private showRayTraceBar(): void {
    const bar = this.rayTraceBar;
    bar.replaceChildren();
    bar.dataset.testid = "ray-trace-bar";
    bar.setAttribute("role", "status");
    Object.assign(bar.style, { position: "absolute", left: "8px", bottom: "8px", display: "flex", alignItems: "center", gap: "6px", padding: "3px 4px 3px 8px", font: "12px var(--font-sans, sans-serif)", color: "var(--text)", background: "var(--panel)", border: "1px solid var(--border)", borderRadius: "var(--radius-group)", maxWidth: "calc(100% - 16px)" });
    const text = document.createElement("span");
    text.dataset.part = "text";
    Object.assign(text.style, { whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" });
    const track = document.createElement("span");
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", "Ray Traced Studio progress");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    Object.assign(track.style, { position: "relative", width: "72px", height: "6px", flex: "none", background: "var(--field)", border: "1px solid var(--border)", borderRadius: "var(--radius-field)", overflow: "hidden" });
    const fill = document.createElement("span");
    Object.assign(fill.style, { position: "absolute", left: "0", top: "0", bottom: "0", width: "0%", background: "var(--accent, #c87533)" });
    track.append(fill);
    const button = (label: string, title: string, action: () => void) => {
      const made = document.createElement("button");
      made.type = "button";
      made.textContent = t(label);
      made.title = t(title);
      Object.assign(made.style, { padding: "1px 8px", border: "1px solid var(--border)", borderRadius: "var(--radius-button)", background: "var(--field)", color: "var(--text)", cursor: "pointer" });
      made.addEventListener("click", action);
      return made;
    };
    const pause = button("Pause", "Pause: keep the image as it is; Resume goes on, a change of the view starts again", () => this.pauseRayTrace());
    pause.dataset.part = "pause";
    const restart = button("Restart", "Restart: gather the samples again from none", () => this.restartRayTrace());
    const preferences = button("Preferences", "Ray Traced Studio Preferences: quality, samples or time limit, bounces, resolution, denoiser, exposure", () => this.callbacks.onRayTracePreferences?.());
    const save = button("Save Image", "Save Image: the image as it is now, as a PNG of the window's size", () => this.callbacks.onRayTraceSaveImage?.());
    save.dataset.part = "save";
    // The buttons first, so that they stay in place as the line changes and clear of the preferences dialog on the right.
    bar.append(pause, restart, ...(this.callbacks.onRayTraceSaveImage ? [save] : []), ...(this.callbacks.onRayTracePreferences ? [preferences] : []), text, track);
    this.host.appendChild(bar);
    this.rayTraceShown = "";
    this.updateRayTraceBar(true);
  }

  private updateRayTraceBar(force = false): void {
    const tracer = this.rayTrace;
    const bar = this.rayTraceBar;
    const text = bar.querySelector<HTMLElement>('[data-part="text"]');
    if (!text) return;
    const settings = this.rayTraceSettings;
    const samples = tracer?.samples ?? 0;
    const elapsed = this.rayTraceElapsed();
    const done = tracer !== null && rayTraceDone(settings, samples, elapsed);
    const seconds = Math.floor(elapsed / 1000);
    const byTime = settings.duration === "time";
    const target = byTime ? Math.min(1, elapsed / (settings.timeLimit * 1000)) : Math.min(1, samples / settings.samples);
    const count = byTime ? t(samples === 1 ? "{count} sample" : "{count} samples", { count: samples }) : t("{count} / {total} samples", { count: samples, total: settings.samples });
    const counted = `${count}, ${formatDuration(seconds)}${byTime ? ` / ${formatDuration(settings.timeLimit)}` : ""}`;
    const stage = !tracer ? "Loading the path tracer" : !tracer.shown ? (this.rayTraceStage ?? "First image") : this.rayTraceStage;
    const line = done
      ? t("Done: {counted}", { counted })
      : this.rayTracePaused
        ? t("Paused: {counted}", { counted })
        : stage
          ? t("Rendering... {counted}", { counted: `${t(stage).toLowerCase()}, ${formatDuration(seconds)}` })
          : t("Rendering... {counted}", { counted: `${counted}${settings.stopAtTarget || target < 1 ? "" : t(", past the target")}` });
    const key = `${line}|${done}|${this.rayTracePaused}|${tracer?.shown}`;
    if (key === this.rayTraceShown && !force) return;
    this.rayTraceShown = key;
    if (this.rayTraceNote && tracer?.shown && samples >= 1) this.rayTraceNote = null;
    const status = this.rayTraceNote ?? rayTraceStatus(settings, samples);
    if (status !== this.rayTraceStatusShown) this.callbacks.onRayTraceProgress?.((this.rayTraceStatusShown = status));
    // Published for automation: the image says nothing of how far it is refined.
    this.host.dataset.raySamples = String(samples);
    if (tracer) this.host.dataset.rayPacing = JSON.stringify(tracer.pacing);
    this.publishGlMemory();
    this.host.dataset.rayState = done ? "done" : this.rayTracePaused ? "paused" : tracer?.shown ? "rendering" : "starting";
    text.textContent = line;
    const track = bar.querySelector<HTMLElement>('[role="progressbar"]');
    if (track) {
      const percent = Math.round(target * 100);
      track.setAttribute("aria-valuenow", String(percent));
      (track.firstElementChild as HTMLElement).style.width = `${percent}%`;
    }
    const save = bar.querySelector<HTMLButtonElement>('[data-part="save"]');
    if (save) {
      save.disabled = !tracer?.shown;
      save.style.opacity = save.disabled ? "0.4" : "1";
    }
    const pause = bar.querySelector<HTMLButtonElement>('[data-part="pause"]');
    if (pause) {
      pause.textContent = t(this.rayTracePaused ? "Resume" : "Pause");
      pause.disabled = done || !tracer;
      pause.style.opacity = pause.disabled ? "0.4" : "1";
    }
  }

  private rebuildBody(): void {
    disposeChildren(this.body);
    disposeChildren(this.pickBody);
    this.faceRanges.clear();
    this.edgePolylines.clear();
    this.faceGeometry = null;
    this.faceMeshes = [];
    this.bodyTriangles = [];
    this.bodyCapSources = [];
    this.movedIds = { faces: new Map(), edges: new Map() };
    this.bounds.makeEmpty();
    const mesh = this.mesh;
    if (mesh) {
      const colours = theme().graphics;
      const { faces, edges } = this.buildSolid(mesh);
      this.faceGeometry = faces;
      for (let i = 0; i < mesh.faceRanges.length; i += 3) {
        this.faceRanges.set(mesh.faceRanges[i]!, { first: mesh.faceRanges[i + 1]!, count: mesh.faceRanges[i + 2]! });
      }
      const edgeIndex = new Map<number, number[]>();
      for (let i = 0; i < mesh.edgeRanges.length; i += 3) {
        const [id, first, count] = [mesh.edgeRanges[i]!, mesh.edgeRanges[i + 1]!, mesh.edgeRanges[i + 2]!];
        this.edgePolylines.set(id, mesh.edgePositions.subarray(first * 3, (first + count) * 3));
        const segments: number[] = [];
        for (let k = first; k + 1 < first + count; k++) segments.push(k, k + 1);
        edgeIndex.set(id, segments);
      }
      const facePicks = new Uint8Array((mesh.positions.length / 3) * 4);
      for (const [id, range] of this.faceRanges) {
        // Vertices are not shared between faces, so colouring every vertex a
        // face's triangles reference colours that face and no other.
        for (let k = range.first; k < range.first + range.count; k++) writePickColour(facePicks, mesh.indices[k]!, 1, { kind: "face", id });
      }
      const edgePicks = new Uint8Array((mesh.edgePositions.length / 3) * 4);
      for (let i = 0; i < mesh.edgeRanges.length; i += 3) {
        writePickColour(edgePicks, mesh.edgeRanges[i + 1]!, mesh.edgeRanges[i + 2]!, { kind: "edge", id: mesh.edgeRanges[i]! });
      }
      const facePickColours = new THREE.BufferAttribute(facePicks, 4, true);
      const edgePickColours = new THREE.BufferAttribute(edgePicks, 4, true);
      const whole = [1, Math.max(0, idBounds(this.faceRanges.keys()).high), 1, Math.max(0, idBounds(this.edgePolylines.keys()).high)];
      const bodies = mesh.bodyRanges.length >= 4 ? mesh.bodyRanges : whole;
      const textured = new Map<number, SurfaceTexture>();
      const plainFaces = this.analysis !== null && styleTraits(this.style).shaded;
      for (let b = 0; !plainFaces && b * 4 < bodies.length; b++) {
        const shown = this.bodyDisplay[b] ?? {};
        const texture = bodyAppearance(shown, this.style, colours).aspect?.texture;
        if (texture) for (let id = bodies[b * 4]!; id < bodies[b * 4]! + bodies[b * 4 + 1]!; id++) textured.set(id, texture);
        for (const face of shown.visual?.faces ?? []) {
          if (face.material.texture) textured.set(face.id, face.material.texture);
          else textured.delete(face.id);
        }
      }
      setSurfaceCoordinates(faces, mesh, (id) => textured.get(id));
      const aspects: string[] = [];
      let physicalCount = 0;
      this.host.dataset.aspects = "";
      this.host.dataset.physicalMaterials = "0";
      for (let b = 0; b * 4 < bodies.length; b++) {
        const [firstFace, faceCount, firstEdge, edgeCount] = [bodies[b * 4]!, bodies[b * 4 + 1]!, bodies[b * 4 + 2]!, bodies[b * 4 + 3]!];
        const shown = this.bodyDisplay[b] ?? {};
        if (this.movedBodies.has(b)) {
          for (let id = firstFace; id < firstFace + faceCount; id++) this.movedIds.faces.set(id, b);
          for (let id = firstEdge; id < firstEdge + edgeCount; id++) this.movedIds.edges.set(id, b);
        }
        if (shown.hidden || this.movedBodies.has(b)) continue;
        let [low, high] = [Infinity, 0];
        for (let id = firstFace; id < firstFace + faceCount; id++) {
          const range = this.faceRanges.get(id);
          if (!range) continue;
          low = Math.min(low, range.first);
          high = Math.max(high, range.first + range.count);
        }
        const segments: number[] = [];
        const plain: number[] = [];
        const styled: { style: LineStyle; indices: number[] }[] = [];
        for (let id = firstEdge; id < firstEdge + edgeCount; id++) {
          const indices = edgeIndex.get(id) ?? [];
          segments.push(...indices);
          const style = shown.edgeStyles?.get(id) ?? shown.edges;
          if (style && (style.font || style.width !== undefined || style.colour)) styled.push({ style, indices });
          else plain.push(...indices);
        }
        const opacity = 1 - Math.min(Math.max(shown.translucency ?? 0, 0), 95) / 100;
        const traits = styleTraits(this.style);
        if (high > low) {
          const range = { first: low, count: high - low };
          const geometry = shareAttributes(faces, range);
          geometry.setAttribute("normal", faces.getAttribute("normal"));
          shareSurfaceCoordinates(faces, geometry);
          const side = shown.sheet ? THREE.DoubleSide : THREE.FrontSide;
          const analysed = this.analysis !== null && traits.shaded;
          if (analysed) geometry.setAttribute("color", draftColours(faces.getAttribute("normal") as THREE.BufferAttribute, this.analysis!.direction, this.analysis!.limit));
          const { aspect, finish, colour: bodyColour } = bodyAppearance(shown, this.style, colours, analysed);
          this.bodyTriangles.push({ ...range, colour: bodyColour });
          const standard = (colour: Rgb, own: Finish | null) => {
            const made = finishMaterial(colour, own, this.style, opacity, { side, ...(analysed ? { color: 0xffffff, vertexColors: true } : {}) });
            if (made instanceof THREE.MeshPhysicalMaterial) physicalCount++;
            return made;
          };
          const material = standard(bodyColour, finish);
          const faceFinishes = analysed || !traits.shaded ? [] : (shown.visual?.faces ?? []).flatMap((face) => {
            const run = this.faceRanges.get(face.id);
            return run ? [{ ...run, finish: finishOf(face.material) }] : [];
          });
          let drawn: THREE.Mesh;
          if (faceFinishes.length > 0) {
            for (const group of faceGroups(low, high, faceFinishes)) geometry.addGroup(group.start, group.count, group.material);
            drawn = new THREE.Mesh(geometry, [material, ...faceFinishes.map((face) => standard(face.finish.colour, face.finish))]);
          } else drawn = new THREE.Mesh(geometry, material);
          aspects.push(`${aspect?.name ?? ""}+${faceFinishes.length}`);
          this.host.dataset.aspects = aspects.join("|");
          this.host.dataset.physicalMaterials = String(physicalCount);
          if (!shown.sheet) this.bodyCapSources.push({ geometry, colour: bodyColour });
          drawn.renderOrder = opacity < 1 ? 1 : 0;
          this.faceMeshes.push(drawn);
          this.body.add(drawn);
          const pickGeometry = shareAttributes(faces, range);
          pickGeometry.setAttribute("pickColour", facePickColours);
          if (!shown.unpickable) this.pickBody.add(new THREE.Mesh(pickGeometry, new THREE.ShaderMaterial({ ...pickShader, side, ...BEHIND })));
        }
        // Added even with no segment, as for a sphere whose only edge is its seam: a body left without
        // its edge pick object stops being picked by its faces once another body has been hovered.
        const lines = new THREE.BufferGeometry();
        lines.setAttribute("position", edges.getAttribute("position"));
        lines.setIndex(segments);
        if (traits.dimHidden) {
          // Hidden edges show through, dimmed's Wireframe with Dim Edges.
          const dim = new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: hex(colours.edge), transparent: true, opacity: 0.22, depthTest: false }));
          dim.renderOrder = -1;
          this.body.add(dim);
        }
        if (traits.edges) {
          const drawnLines = styled.length === 0 ? lines : new THREE.BufferGeometry();
          if (styled.length > 0) {
            drawnLines.setAttribute("position", edges.getAttribute("position"));
            drawnLines.setIndex(plain);
          }
          this.body.add(new THREE.LineSegments(drawnLines, new THREE.LineBasicMaterial({ color: hex(colours.edge) })));
          const at = edges.getAttribute("position");
          for (const { style, indices } of styled) {
            const flat = new Float32Array(indices.length * 3);
            indices.forEach((vertex, k) => flat.set([at.getX(vertex), at.getY(vertex), at.getZ(vertex)], k * 3));
            const drawn = fontSegments(flat, style.font);
            if (drawn.length >= 6) this.body.add(fatLines(drawn, this.lineMaterial({ color: hex(style.colour ?? colours.edge), linewidth: widthPixels(style.width, 1.2) })));
          }
        }
        const pickLines = new THREE.BufferGeometry();
        pickLines.setAttribute("position", edges.getAttribute("position"));
        pickLines.setIndex(segments);
        pickLines.setAttribute("pickColour", edgePickColours);
        if (!shown.unpickable) this.pickBody.add(new THREE.LineSegments(pickLines, new THREE.ShaderMaterial(pickShader)));
      }
      faces.computeBoundingBox();
      if (this.movedBodies.size === 0) this.bodyBounds.copy(faces.boundingBox!);
      else {
        this.bodyBounds.makeEmpty();
        const point = new THREE.Vector3();
        for (const { first, count } of this.bodyTriangles) for (let k = first; k < first + count; k++) this.bodyBounds.expandByPoint(point.fromArray(mesh.positions, 3 * mesh.indices[k]!));
      }
      this.bounds.copy(this.bodyBounds);
    }
    this.bounds.union(this.componentBounds);
    this.placeGround();
    this.rebuildCaps("body");
    this.rebuildHandle();
    this.scheduleCurves();
    this.rebuildDatums();
    this.rebuildHighlights();
    this.applyCamera();
  }

  private previewMesh: Mesh | null = null;
  private previewTool = false;
  private previewChanged: ReadonlySet<number> | undefined;

  /**
   * Shows what an operation would give. As `tool`, the mesh is the material the feature adds or
   * removes, drawn translucent over the part as it is; otherwise it is the result, drawn in place
   * of the part, as Show Result does. `changed`, the faces of a tool preview an edit altered, are
   * drawn strong and the rest of the body faint.
   */
  setPreview(mesh: Mesh | null, tool = false, changed?: ReadonlySet<number>): void {
    disposeChildren(this.preview);
    this.previewMesh = mesh;
    this.previewTool = tool;
    this.previewChanged = changed;
    if (mesh) {
      const colours = theme().graphics;
      const { faces, edges } = this.buildSolid(mesh);
      const traits = styleTraits(this.style);
      const picked = tool && changed && changed.size > 0 ? changed : null;
      const material = (opacity: number) => new THREE.MeshStandardMaterial({ color: hex(tool ? colours.handle : colours.body), ...surfaceFinish(this.style), transparent: tool && opacity < 1, opacity, depthWrite: !tool && traits.occluding, depthTest: !tool, colorWrite: tool || traits.shaded, side: tool ? THREE.DoubleSide : THREE.FrontSide, ...BEHIND });
      if (picked) {
        for (let i = 0; i < mesh.faceRanges.length; i += 3) faces.addGroup(mesh.faceRanges[i + 1]!, mesh.faceRanges[i + 2]!, picked.has(mesh.faceRanges[i]!) ? 1 : 0);
      }
      const drawn = new THREE.Mesh(faces, picked ? [material(0.12), material(0.9)] : material(tool ? 0.4 : 1));
      drawn.renderOrder = tool ? 2 : 0;
      this.preview.add(drawn);
      if (tool || traits.edges) {
        const lines = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: hex(tool ? colours.handle : colours.edge), depthTest: !tool, transparent: picked !== null, opacity: picked ? 0.35 : 1 }));
        lines.renderOrder = tool ? 2 : 0;
        this.preview.add(lines);
      }
    }
    this.body.visible = (!mesh || tool) && !this.simulationHides;
    // Published for automation, as `data-hover` is: how a preview is drawn is not readable from the image alone.
    if (mesh) this.host.dataset.preview = tool ? "tool" : "result";
    else delete this.host.dataset.preview;
    const extent = (this.preview.children[0] as THREE.Mesh | undefined)?.geometry;
    extent?.computeBoundingBox();
    if (extent?.boundingBox) this.host.dataset.previewExtent = extent.boundingBox.getSize(new THREE.Vector3()).toArray().map((size) => size.toFixed(2)).join(",");
    else delete this.host.dataset.previewExtent;
    if (extent?.boundingBox) this.host.dataset.previewBounds = [...extent.boundingBox.min.toArray(), ...extent.boundingBox.max.toArray()].map((value) => Math.round(value * 100) / 100 + 0).join(",");
    else delete this.host.dataset.previewBounds;
    this.dirty = true;
  }

  setSketches(sketches: SketchDisplay[]): void {
    disposeChildren(this.sketches);
    disposeChildren(this.pickSketches);
    disposeChildren(this.pickSketchPoints);
    this.sketchSegments.clear();
    this.sketchPoints.clear();
    this.curveSegments.clear();
    // For automation: what each window of a part draws, active or not.
    this.host.dataset.sketches = String(sketches.length);
    this.host.dataset.sketchPoints = String(sketches.reduce((count, sketch) => count + sketch.points.length / 3, 0));
    const drawn = new THREE.Box3();
    for (const sketch of sketches) for (let i = 0; i + 2 < sketch.segments.length; i += 3) drawn.expandByPoint(new THREE.Vector3(sketch.segments[i], sketch.segments[i + 1], sketch.segments[i + 2]));
    this.host.dataset.sketchBounds = drawn.isEmpty() ? "" : [...drawn.min.toArray(), ...drawn.max.toArray()].map((value) => Math.round(value * 1000) / 1000 + 0).join(",");
    const inactive = hex(theme().graphics.inactiveSketch);
    for (const sketch of sketches) {
      const colour = sketch.style?.colour ? hex(sketch.style.colour) : inactive;
      if (sketch.points.length > 0) {
        this.sketchPoints.set(sketch.id, sketch.points);
        this.sketches.add(plusPoints(sketch.points, colour));
      }
      if (sketch.points.length > 0 && sketch.selectable !== false) {
        const pickGeometry = new THREE.BufferGeometry();
        pickGeometry.setAttribute("position", new THREE.BufferAttribute(sketch.points, 3));
        pickGeometry.setAttribute("pickColour", pickColours(sketch.points.length / 3, { kind: "sketch", id: sketch.id }));
        const grip = new THREE.Points(pickGeometry, new THREE.ShaderMaterial({ ...pickShader, vertexShader: pickShader.vertexShader!.replace("gl_Position =", "gl_PointSize = 7.0; gl_Position =") }));
        grip.frustumCulled = false;
        // Drawn before everything else of the pick scene: an edge, a curve or a vertex at the same place is drawn over it
        // and wins, while the faces, pushed back by `BEHIND`, do not.
        grip.renderOrder = -1;
        this.pickSketchPoints.add(grip);
      }
      if (sketch.segments.length === 0) continue;
      this.sketchSegments.set(sketch.id, sketch.segments);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(sketch.segments, 3));
      if (sketch.style?.font || sketch.style?.width !== undefined) {
        // Each curve dashed on its own, so that its pattern starts at its end.
        for (const curve of sketch.curves ?? [{ id: 0, segments: sketch.segments }]) {
          const drawn = fontSegments(curve.segments, sketch.style?.font);
          if (drawn.length >= 6) this.sketches.add(fatLines(drawn, this.lineMaterial({ color: colour, linewidth: widthPixels(sketch.style?.width, 1) })));
        }
        geometry.dispose();
      } else this.sketches.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: colour })));
      for (const curve of sketch.curves ?? [{ id: 0, segments: sketch.segments }]) {
        if (curve.segments.length === 0) continue;
        if (curve.id > 0) this.curveSegments.set(curve.id, { sketch: sketch.id, segments: curve.segments });
        const pickGeometry = new THREE.BufferGeometry();
        pickGeometry.setAttribute("position", new THREE.BufferAttribute(curve.segments, 3));
        pickGeometry.setAttribute("pickColour", pickColours(curve.segments.length / 3, curve.id > 0 ? { kind: "curve", id: curve.id } : { kind: "sketch", id: sketch.id }));
        this.pickSketches.add(new THREE.LineSegments(pickGeometry, new THREE.ShaderMaterial(pickShader)));
      }
    }
    this.rebuildHighlights();
  }

  /**
   * The points and the curves in space of the part, and those of the feature a dialog is defining,
   * which are drawn in the colour of a preview and cannot be designated.
   */
  setWire(shown: WireDisplay, preview: WireDisplay | null = null): void {
    disposeChildren(this.wire);
    disposeChildren(this.pickWire);
    this.wirePolylines.clear();
    this.wireBounds.makeEmpty();
    const colours = theme().graphics;
    const segmentsOf = (polyline: Float32Array): Float32Array => {
      const segments = new Float32Array(Math.max(0, polyline.length / 3 - 1) * 6);
      for (let i = 0; i + 5 < polyline.length; i += 3) segments.set(polyline.subarray(i, i + 6), i * 2);
      return segments;
    };
    const draw = (display: WireDisplay, colour: Rgb, pickable: boolean) => {
      for (const edge of display.edges) {
        if (edge.positions.length < 6) continue;
        const segments = segmentsOf(edge.positions);
        const style = edge.style;
        const look = edge.look;
        const drawn = look?.font ? fontSegments(segments, look.font) : style?.chain ? chainSegments(edge.positions, chainCycle(edge.positions)) : segments;
        const width = widthPixels(look?.width, style?.thin ? 1.1 : pickable ? 1.6 : 2.2);
        if (drawn.length >= 6) this.wire.add(fatLines(drawn, this.lineMaterial({ color: hex(look?.colour ?? style?.colour ?? colour), linewidth: width })));
        for (let i = 0; i < edge.positions.length; i += 3) this.wireBounds.expandByPoint(new THREE.Vector3(edge.positions[i], edge.positions[i + 1], edge.positions[i + 2]));
        if (!pickable || edge.id === 0) continue;
        this.wirePolylines.set(edge.id, edge.positions);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(segments, 3));
        geometry.setAttribute("pickColour", pickColours(segments.length / 3, { kind: "edge", id: edge.id }));
        this.pickWire.add(new THREE.LineSegments(geometry, new THREE.ShaderMaterial(pickShader)));
      }
      if (display.points.length === 0) return;
      const byColour = new Map<string, { colour: Rgb; points: Vec3[] }>();
      display.points.forEach((at, index) => {
        const own = display.pointColours?.[index] ?? colour;
        const group = byColour.get(own.join()) ?? { colour: own, points: [] };
        group.points.push(at);
        byColour.set(own.join(), group);
      });
      for (const group of byColour.values()) this.wire.add(plusPoints(new Float32Array(group.points.flat()), hex(group.colour)));
      for (const at of display.points) this.wireBounds.expandByPoint(vec(at));
    };
    draw(shown, colours.curve, true);
    if (preview) draw(preview, colours.handle, false);
    this.rebuildDatums();
    this.rebuildHighlights();
  }

  /** The work coordinate system, drawn as XC, YC, ZC triad; `pickable` lets its axes be designated. */
  setWcs(frame: Frame | null, pickable = false): void {
    this.wcs = frame ? { frame, pickable } : null;
    this.rebuildDatums(true);
    this.rebuildHighlights();
  }

  /** Draws the sketch being edited on top of everything else, or stops doing so. */
  setSketchDrawing(drawing: SketchDrawing | null): void {
    disposeChildren(this.activeSketch);
    if (drawing?.regions !== undefined) this.host.dataset.sketchRegions = String(drawing.regions);
    else delete this.host.dataset.sketchRegions;
    if (drawing?.curveStates) this.host.dataset.sketchCurveStates = JSON.stringify(drawing.curveStates);
    else delete this.host.dataset.sketchCurveStates;
    if (drawing) {
      for (const fill of drawing.fills) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(fill.positions, 3));
        geometry.setAttribute("color", new THREE.BufferAttribute(linear(fill.colours), 3));
        const mesh = new THREE.Mesh(
          geometry,
          new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: fill.opacity < 1, opacity: fill.opacity }),
        );
        mesh.renderOrder = fill.opacity < 1 ? 1 : 3;
        this.activeSketch.add(mesh);
      }
      for (const stroke of drawing.strokes) {
        if (stroke.positions.length === 0) continue;
        const material = this.lineMaterial({ vertexColors: true, linewidth: stroke.width, depthTest: false, dashed: stroke.dashed, dashSize: 7 * this.unitsPerPixel(), gapSize: 4 * this.unitsPerPixel() });
        const lines = fatLines(stroke.positions, material, linear(stroke.colours));
        lines.renderOrder = stroke.halo ? 1.5 : 2;
        this.activeSketch.add(lines);
      }
      if (drawing.points.positions.length > 0) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(drawing.points.positions, 3));
        geometry.setAttribute("color", new THREE.BufferAttribute(linear(drawing.points.colours), 3));
        const points = new THREE.Points(geometry, new THREE.PointsMaterial({ size: 6, sizeAttenuation: false, vertexColors: true, depthTest: false }));
        points.renderOrder = 3;
        this.activeSketch.add(points);
      }
    }
    this.dirty = true;
  }

  /** The centre and outward normal of a face of the part shown, to place a handle on it. */
  facePlace(id: number): { centre: Vec3; normal: Vec3 } | null {
    const range = this.faceRanges.get(id);
    return range && this.mesh ? faceFrame(this.mesh.positions, this.mesh.normals, this.mesh.indices, range.first, range.count) : null;
  }

  /** The box of some faces of the part shown, to place a handle on the body they make. */
  facesBox(ids: number[]): { min: Vec3; max: Vec3 } | null {
    const ranges = ids.flatMap((id) => this.faceRanges.get(id) ?? []);
    return this.mesh ? trianglesBox(this.mesh.positions, this.mesh.indices, ranges) : null;
  }

  /** The line through the ends of an edge or curve shown: the axis a handle turns about. */
  linePlace(pick: Pick): { origin: Vec3; direction: Vec3 } | null {
    const points = pick.kind === "curve" ? this.curveSegments.get(pick.id)?.segments : pick.kind === "edge" ? (this.edgePolylines.get(pick.id) ?? this.wirePolylines.get(pick.id)) : undefined;
    if (!points || points.length < 6) return null;
    const n = points.length;
    const [start, end] = [new THREE.Vector3(points[0], points[1], points[2]), new THREE.Vector3(points[n - 3], points[n - 2], points[n - 1])];
    const direction = end.sub(start);
    return direction.length() < 1e-9 ? null : { origin: start.toArray(), direction: direction.normalize().toArray() };
  }

  /** Shows the arrows that can be dragged along their direction. */
  setHandles(arrows: DirectionArrow[]): void {
    this.arrows = arrows;
    this.rebuildArrow();
  }

  handles(): readonly DirectionArrow[] {
    return this.arrows;
  }

  /** Shows points that can be clicked: the instances of a pattern, those left out drawn hollow. */
  /**
   * Symbolic threads: a dashed circle at each end of the thread, at its minor
   * diameter on a shaft and its major one in a hole, joined by four dashed lines along the axis.
   */
  setThreads(threads: { start: Vec3; end: Vec3; diameter: number; body?: number }[]): void {
    this.threadInput = threads;
    disposeChildren(this.threads);
    const material = new THREE.LineDashedMaterial({ color: hex(theme().graphics.edge), dashSize: 1.2, gapSize: 0.8 });
    const movedGroups = new Map<number, THREE.Group>();
    for (const thread of threads) {
      const moved = thread.body !== undefined && this.movedBodies.has(thread.body) ? thread.body : undefined;
      if (moved !== undefined && !movedGroups.has(moved)) movedGroups.set(moved, this.movedBodyGroup(moved, this.threads));
      const into = moved === undefined ? this.threads : movedGroups.get(moved)!;
      const axis = vec(thread.end).sub(vec(thread.start));
      if (axis.length() < 1e-9) continue;
      const direction = axis.clone().normalize();
      const u = new THREE.Vector3(1, 0, 0).cross(direction).length() > 0.1 ? new THREE.Vector3(1, 0, 0).cross(direction).normalize() : new THREE.Vector3(0, 1, 0).cross(direction).normalize();
      const v = direction.clone().cross(u);
      const radius = thread.diameter / 2;
      const around = (centre: THREE.Vector3) => Array.from({ length: 65 }, (_, k) => centre.clone().addScaledVector(u, radius * Math.cos((k * Math.PI) / 32)).addScaledVector(v, radius * Math.sin((k * Math.PI) / 32)));
      const [start, end] = [vec(thread.start), vec(thread.end)];
      for (const centre of [start, end]) {
        const circle = new THREE.Line(new THREE.BufferGeometry().setFromPoints(around(centre)), material);
        circle.computeLineDistances();
        into.add(circle);
      }
      for (let k = 0; k < 4; k++) {
        const offset = u.clone().multiplyScalar(radius * Math.cos((k * Math.PI) / 2)).addScaledVector(v, radius * Math.sin((k * Math.PI) / 2));
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([start.clone().add(offset), end.clone().add(offset)]), material);
        line.computeLineDistances();
        into.add(line);
      }
    }
    this.dirty = true;
  }

  private threadInput: { start: Vec3; end: Vec3; diameter: number; body?: number }[] = [];

  /** The components whose part is not open, each as the dashed edges of its box: pairs of points. */
  setPlaceholderBoxes(boxes: Vec3[][]): void {
    disposeChildren(this.placeholders);
    const material = new THREE.LineDashedMaterial({ color: hex(theme().graphics.edge), dashSize: 3, gapSize: 2 });
    for (const edges of boxes) {
      const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(edges.map((each) => vec(each))), material);
      lines.computeLineDistances();
      lines.name = "placeholder";
      this.placeholders.add(lines);
    }
    this.dirty = true;
  }

  setMarkers(markers: Marker[]): void {
    this.markers = markers;
    this.rebuildArrow();
  }

  /** Points of the model that can be designated without being drawn: vertices, origins, sketch points. */
  setPoints(points: { id: number; at: Vec3 }[]): void {
    disposeChildren(this.pickPoints);
    this.points = new Map(points.map((point) => [point.id, point.at]));
    for (const point of points) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(point.at), 3));
      geometry.setAttribute("pickColour", pickColours(1, { kind: "vertex", id: point.id }));
      const grip = new THREE.Points(geometry, new THREE.ShaderMaterial({ ...pickShader, vertexShader: pickShader.vertexShader!.replace("gl_Position =", "gl_PointSize = 11.0; gl_Position ="), depthTest: false }));
      // The pick window is a few pixels wide: a point whose centre is just outside it still covers part of it.
      grip.frustumCulled = false;
      // Over the curves that pass through it, whichever was built last.
      grip.renderOrder = 1;
      this.pickPoints.add(grip);
    }
    this.rebuildHighlights();
  }

  /**
   * The raster images of the part, in the scene only, never in the pick scene: nothing snaps to them.
   * Drawn first among opaque objects with blending and without writing depth, they stay under the
   * model and every curve, a sketch on their plane included, whatever their translucency; the price
   * is that a body behind an image is drawn over it too.
   */
  setRasterImages(images: readonly ShownRasterImage[]): void {
    const round = ++this.rasterRound;
    void Promise.all(
      images.map(async (image) => {
        let source = this.rasterSources.get(image.key);
        if (!source) {
          source = new Promise<HTMLImageElement>((resolve, reject) => {
            const element = new Image();
            element.onload = () => resolve(element);
            element.onerror = () => reject(new Error("undecodable"));
            element.src = image.url;
          });
          this.rasterSources.set(image.key, source);
        }
        return { image, element: await source.catch(() => null) };
      }),
    ).then((decoded) => {
      if (round !== this.rasterRound) return;
      disposeChildren(this.rasterImages);
      for (const { image, element } of decoded) {
        if (!element) continue;
        const canvas = document.createElement("canvas");
        canvas.width = element.naturalWidth;
        canvas.height = element.naturalHeight;
        const context = canvas.getContext("2d");
        if (!context) continue;
        context.drawImage(element, 0, 0);
        const data = context.getImageData(0, 0, canvas.width, canvas.height);
        processPixels(data.data, image.pixels);
        context.putImageData(data, 0, 0);
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        const [a, b, c, d] = image.corners;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute([...a, ...b, ...c, ...d], 3));
        geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
        geometry.setIndex([0, 1, 2, 0, 2, 3]);
        const material = new THREE.MeshBasicMaterial({
          map: texture,
          side: THREE.DoubleSide,
          opacity: image.opacity,
          transparent: false,
          blending: THREE.CustomBlending,
          blendSrc: THREE.SrcAlphaFactor,
          blendDst: THREE.OneMinusSrcAlphaFactor,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.renderOrder = -10;
        mesh.userData.rasterImage = image.id;
        this.rasterImages.add(mesh);
      }
      this.host.dataset.rasterImages = JSON.stringify(decoded.flatMap(({ image, element }) => (element ? [{ id: image.id, corners: image.corners, opacity: image.opacity }] : [])));
      this.dirty = true;
    });
  }

  /** The datum planes, axes and coordinate systems of the part, besides the absolute datum coordinate system, and how that one is drawn. */
  setDatumObjects(objects: DatumObject[], hidden: ReadonlySet<string> = this.hiddenDatums, systems: DatumSystem[] = [], absolute: CsysDisplay | null = ABSOLUTE_CSYS_DISPLAY): void {
    this.datumObjects = objects;
    this.datumSystems = systems;
    this.absoluteDisplay = absolute;
    this.hiddenDatums = hidden;
    this.host.dataset.datums = String(objects.filter((object) => !object.preview).length + systems.filter((system) => !system.preview).length);
    // Fit frames the datums of the part with the rest: where each stands, and what the engine says it spans.
    this.datumBounds.makeEmpty();
    this.datumAnchors.makeEmpty();
    for (const object of objects) {
      if (object.preview) continue;
      this.datumAnchors.expandByPoint(vec(object.kind === "axis" ? object.point : object.frame.origin));
      if (object.kind === "axis") for (const along of object.extent ?? [0]) this.datumBounds.expandByPoint(vec(object.point).addScaledVector(vec(object.direction).normalize(), along));
      else if (object.extent) for (const corner of this.planeCorners(object)) this.datumBounds.expandByPoint(corner);
      else this.datumBounds.expandByPoint(vec(object.frame.origin));
    }
    for (const system of systems) if (!system.preview) this.datumBounds.expandByPoint(vec(system.origin));
    for (const system of systems) if (!system.preview) this.datumAnchors.expandByPoint(vec(system.origin));
    this.publishDatumPlaces();
    this.rebuildDatums(true);
    this.rebuildHighlights();
  }

  /** Where each datum plane and coordinate system is drawn, of the part and of the components, for automation. */
  private publishDatumPlaces(): void {
    const round = (point: Vec3) => point.map((value) => Math.round(value * 1000) / 1000 + 0);
    const planes = this.allDatumObjects().flatMap((object) => (object.preview || object.kind !== "plane" ? [] : [{ id: object.id, origin: round(object.frame.origin), normal: round(object.frame.normal) }]));
    const systems = this.allDatumSystems().flatMap((system) => (system.preview ? [] : [{ id: system.planes[0], origin: round(system.origin), planes: (["XY", "XZ", "YZ"] as const).filter((_, index) => system.shownPlanes?.[index] !== false), axes: (["X", "Y", "Z"] as const).filter((_, index) => system.shownAxes?.[index] !== false) }]));
    // The absolute system of the displayed part, at the origin: the planes it draws, and whether datums are drawn at all.
    const absolute = DATUM_NAMES.filter((name) => !this.hiddenDatums.has(name));
    const absoluteAxes = (["X", "Y", "Z"] as const).filter((letter) => !this.hiddenDatums.has(`axis:${letter}`));
    this.host.dataset.datumPlaces = JSON.stringify({ planes, systems, absolute, absoluteAxes, shown: this.datumsShown });
  }

  private componentDatumObjects: DatumObject[] = [];
  private componentDatumSystems: DatumSystem[] = [];
  private componentDatumBounds = new THREE.Box3();
  private allDatumObjects = (): DatumObject[] => (this.componentDatumObjects.length > 0 ? [...this.datumObjects, ...this.componentDatumObjects] : this.datumObjects);
  private allDatumSystems = (): DatumSystem[] => (this.componentDatumSystems.length > 0 ? [...this.datumSystems, ...this.componentDatumSystems] : this.datumSystems);

  /**
   * The datums of the components, already placed in the assembly, drawn and designated as those of
   * the part are; their ids start at `FIRST_COMPONENT_DATUM`.
   */
  setComponentDatums(objects: DatumObject[], systems: DatumSystem[]): void {
    const key = (value: unknown) => JSON.stringify(value);
    if (key(objects) === key(this.componentDatumObjects) && key(systems) === key(this.componentDatumSystems)) return;
    this.componentDatumObjects = objects;
    this.componentDatumSystems = systems;
    this.componentDatumBounds.makeEmpty();
    for (const object of objects) {
      if (object.kind === "axis") for (const along of object.extent ?? [0]) this.componentDatumBounds.expandByPoint(vec(object.point).addScaledVector(vec(object.direction).normalize(), along));
      else if (object.extent) for (const corner of this.planeCorners(object)) this.componentDatumBounds.expandByPoint(corner);
    }
    for (const system of systems) this.componentDatumBounds.expandByPoint(vec(system.origin));
    this.publishDatumPlaces();
    this.rebuildDatums(true);
  }

  /** The letters of the axes of the datum coordinate system, which a sketch has no use for. */
  setDatumLabels(visible: boolean): void {
    this.datumLabels = visible;
    for (const sprite of this.sprites) sprite.visible = visible;
    this.dirty = true;
  }

  /** Lines and points drawn over the model: what a measurement was taken between. */
  setAnnotation(shape: { lines: Float32Array; points: Float32Array } | null): void {
    disposeChildren(this.annotation);
    if (shape) {
      const colour = hex(theme().graphics.handleActive);
      if (shape.lines.length >= 6) {
        const lines = fatLines(shape.lines, this.lineMaterial({ color: colour, linewidth: 2, depthTest: false }));
        lines.renderOrder = 4;
        this.annotation.add(lines);
      }
      if (shape.points.length >= 3) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(shape.points, 3));
        const points = new THREE.Points(geometry, new THREE.PointsMaterial({ color: colour, size: 8, sizeAttenuation: false, depthTest: false }));
        points.renderOrder = 4;
        this.annotation.add(points);
      }
    }
    this.dirty = true;
  }

  /**
   * PMI on their annotation planes, hidden by the shaded model in front of them as edges are (the
   * faces are pushed back by `BEHIND`, so a PMI lying on a face wins); a kept PMI whose plane is
   * seen edge-on is not drawn, and texts read from wherever the view is (`orientPmi`). A note
   * Parallel to Screen is drawn over the model: its plane, turned about a point of the model, would
   * otherwise cut through it from most views.
   */
  setPmi(shown: readonly ShownPmi[]): void {
    disposeChildren(this.pmi);
    const colours = { normal: theme().graphics.dimension, retained: theme().graphics.retainedPmi, preselected: theme().graphics.preselection, selected: theme().graphics.selection };
    for (const each of shown) {
      const group = new THREE.Group();
      const colour = colours[each.look];
      const depthTest = each.screen === undefined;
      const order = depthTest ? 4 : 5;
      const { lines, triangles, texts } = each.drawing;
      if (lines.length >= 6) {
        const fat = fatLines(new Float32Array(lines), this.lineMaterial({ color: hex(colour), linewidth: each.look === "normal" || each.look === "retained" ? 1.2 : 1.8, depthTest }));
        fat.renderOrder = order;
        group.add(fat);
      }
      if (triangles.length >= 9) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(triangles), 3));
        const arrows = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: hex(colour), side: THREE.DoubleSide, depthTest }));
        arrows.renderOrder = order;
        group.add(arrows);
      }
      const quads: Vec3[][] = [];
      for (const text of texts) {
        const mesh = pmiText(text, css(colour));
        (mesh.material as THREE.MeshBasicMaterial).depthTest = depthTest;
        mesh.renderOrder = order;
        quads.push((mesh.userData.text as PmiTextFrame).corners);
        group.add(mesh);
      }
      group.userData.pmi = { name: each.name, normal: each.normal, lines: triples(lines), triangles: triples(triangles), quads, ...(each.screen ? { screen: each.screen } : {}) } satisfies PmiShape;
      group.matrixAutoUpdate = false;
      this.pmi.add(group);
    }
    this.host.dataset.pmiHover = shown.find((each) => each.look === "preselected")?.name ?? "";
    this.host.dataset.pmiRetained = shown.flatMap((each) => (each.look === "retained" && each.name !== null ? [each.name] : [])).join(",");
    this.orientPmi();
    this.dirty = true;
  }

  /**
   * The planes of the PMI being placed: the active one solid in the selection colour, the other
   * candidates dashed. Drawn over the model, as a plane being chosen must be seen whatever is in front.
   * Published for automation: `data-pmi-planes`, how many are drawn.
   */
  setPmiPlanes(outlines: readonly PlaneOutline[]): void {
    disposeChildren(this.pmiPlanes);
    this.pmiPlaneOutlines = outlines;
    for (const outline of outlines) {
      const positions = new Float32Array(outline.corners.flatMap((corner, k) => [...corner, ...outline.corners[(k + 1) % 4]!]));
      const colour = outline.active ? theme().graphics.selection : theme().graphics.helper;
      const material = this.lineMaterial({ color: hex(colour), linewidth: outline.active ? 1.5 : 1, depthTest: false, dashed: !outline.active, dashSize: 7 * this.unitsPerPixel(), gapSize: 4 * this.unitsPerPixel() });
      const lines = fatLines(positions, material);
      lines.renderOrder = 6;
      this.pmiPlanes.add(lines);
    }
    this.host.dataset.pmiPlanes = String(outlines.length);
    this.dirty = true;
  }

  /** The candidate plane whose dashed outline is under a viewport position, by its index among the candidates. */
  pmiPlaneAt(x: number, y: number): number | null {
    for (const outline of this.pmiPlaneOutlines) {
      if (outline.active || outline.index < 0) continue;
      const corners = outline.corners.map((corner) => this.project(corner));
      if (hitsPmi([x, y], { lines: corners.flatMap((corner, k) => [corner, corners[(k + 1) % 4]!]), triangles: [], quads: [] }, 6)) return outline.index;
    }
    return null;
  }

  /** Show PMI Perpendicular to View Plane: kept PMI seen edge-on are drawn too. */
  setPmiEdgeOn(on: boolean): void {
    if (on === this.pmiEdgeOn) return;
    this.pmiEdgeOn = on;
    this.orientPmi();
    this.dirty = true;
  }

  /** The PMI drawn under a viewport position, by name; those being made are not picked. */
  pmiAt(x: number, y: number): string | null {
    for (const group of [...this.pmi.children].reverse()) {
      const shape = group.userData.pmi as PmiShape | undefined;
      if (!shape || shape.name === null || !group.visible) continue;
      const project = (points: readonly Vec3[]) => points.map((point) => this.project(vec(point).applyMatrix4(group.matrix).toArray()));
      if (hitsPmi([x, y], { lines: project(shape.lines), triangles: project(shape.triangles), quads: shape.quads.map(project) })) return shape.name;
    }
    return null;
  }

  /** Where the sight line through a viewport position meets a plane; null when it is seen edge-on. */
  planePoint(x: number, y: number, origin: Vec3, normal: Vec3): Vec3 | null {
    return this.onPlane(x, y, origin, normal)?.toArray() ?? null;
  }

  /**
   * Hides the kept PMI seen edge-on, the one being made staying in sight, and turns each text to read from the view. Published for automation:
   * `data-pmi-at`, where on screen each PMI shown has its first text, by name, and `data-pmi-tip` the
   * first corner of its first arrowhead or triangle, the tip of an arrow.
   */
  private orientPmi(): void {
    const along = (x: number, y: number, z: number): Vec3 => new THREE.Vector3(x, y, z).applyQuaternion(this.orientation).toArray();
    const [right, up, toward] = [along(1, 0, 0), along(0, 1, 0), along(0, 0, 1)];
    const at: Record<string, Vec2> = {};
    const tips: Record<string, Vec2> = {};
    for (const group of this.pmi.children) {
      const shape = group.userData.pmi as PmiShape | undefined;
      if (!shape) continue;
      const screen = shape.screen;
      group.visible = shape.name === null || screen !== undefined || this.pmiEdgeOn || !edgeOn(shape.normal, toward);
      if (screen) {
        // The rotation taking the plane's axes to the view's, about the pivot; the texts already read along the plane's.
        const plane = new THREE.Matrix4().makeBasis(vec(screen.x), vec(screen.y), vec(screen.x).cross(vec(screen.y)));
        const view = new THREE.Matrix4().makeBasis(vec(right), vec(up), vec(toward));
        const pivot = vec(screen.pivot);
        group.matrix
          .makeTranslation(pivot.x, pivot.y, pivot.z)
          .multiply(view.multiply(plane.transpose()))
          .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
      } else {
        group.matrix.identity();
      }
      group.matrixWorldNeedsUpdate = true;
      for (const child of group.children) {
        const frame = child.userData.text as PmiTextFrame | undefined;
        if (!frame) continue;
        const { x, y } = screen ? frame : readableAxes(frame.x, frame.y, right, up, toward);
        child.matrix.makeBasis(vec(x), vec(y), vec(x).cross(vec(y))).setPosition(frame.centre);
        child.matrixWorldNeedsUpdate = true;
      }
      const first = shape.quads[0];
      if (group.visible && shape.name !== null && first) {
        const [a, b] = [this.project(vec(first[0]!).applyMatrix4(group.matrix).toArray()), this.project(vec(first[2]!).applyMatrix4(group.matrix).toArray())];
        at[shape.name] = [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)];
      }
      const tip = shape.triangles[0];
      if (group.visible && shape.name !== null && tip) {
        const drawn = this.project(vec(tip).applyMatrix4(group.matrix).toArray());
        tips[shape.name] = [Math.round(drawn[0]), Math.round(drawn[1])];
      }
    }
    this.host.dataset.pmiAt = JSON.stringify(at);
    this.host.dataset.pmiTip = JSON.stringify(tips);
  }

  /** Curvature analyses: combs as pairs of points, their extremes as dots, faces coloured node by node over the shaded ones. */
  setCurvature(drawing: CurvatureDrawing | null): void {
    disposeChildren(this.curvature);
    if (drawing) {
      const colour = hex(theme().graphics.handleActive);
      if (drawing.lines.length >= 6) this.curvature.add(fatLines(new Float32Array(drawing.lines), this.lineMaterial({ color: colour, linewidth: 1.4 })));
      for (const set of drawing.coloured ?? []) {
        if (set.lines.length >= 6) this.curvature.add(fatLines(new Float32Array(set.lines), this.lineMaterial({ color: new THREE.Color(...set.colour).getHex(), linewidth: 1.8 })));
      }
      for (const [at, dots] of [
        [drawing.points, colour],
        [drawing.inflections, hex(theme().graphics.axisX)],
      ] as const) {
        if (at.length < 3) continue;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(at), 3));
        const points = new THREE.Points(geometry, new THREE.PointsMaterial({ color: dots, size: 9, sizeAttenuation: false, depthTest: false }));
        points.renderOrder = 4;
        this.curvature.add(points);
      }
      for (const face of drawing.reflections) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(face.positions, 3));
        geometry.setIndex(new THREE.BufferAttribute(face.indices, 1));
        geometry.computeVertexNormals();
        const uniforms = {
          lines: { value: face.settings.lines },
          thickness: { value: face.settings.image === "black" ? face.settings.thickness : 0.5 },
          colored: { value: face.settings.image === "colored" ? 1 : 0 },
          vertical: { value: face.settings.direction === "vertical" ? 1 : 0 },
          perspective: { value: this.camera instanceof THREE.PerspectiveCamera ? 1 : 0 },
        };
        const material = new THREE.ShaderMaterial({ ...reflectionShader, uniforms, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.onBeforeRender = (_renderer, _scene, camera) => {
          uniforms.perspective.value = camera instanceof THREE.PerspectiveCamera ? 1 : 0;
        };
        this.curvature.add(mesh);
      }
      for (const face of drawing.meshes) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(face.positions, 3));
        geometry.setAttribute("color", new THREE.BufferAttribute(face.colours, 3));
        geometry.setIndex(new THREE.BufferAttribute(face.indices, 1));
        // Drawn a hair in front of the shaded face it lies on, unlit so that a band keeps its colour.
        const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        this.curvature.add(new THREE.Mesh(geometry, material));
      }
    }
    this.dirty = true;
  }

  setSimulation(drawing: SimulationDrawing | null): void {
    disposeChildren(this.simulation);
    this.simulationHides = drawing?.surface !== null && drawing?.surface !== undefined;
    this.body.visible = !this.simulationHides && (!this.previewMesh || this.previewTool);
    // The contour of an assembly study covers its components, which would hide it.
    this.components.visible = !this.simulationHides;
    const colourOf = (rgb: Rgb) => new THREE.Color(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
    if (drawing?.surface) {
      const { positions, indices, values, colours, smooth } = drawing.surface;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      geometry.computeVertexNormals();
      let material: THREE.Material;
      if (values) {
        const uv = new Float32Array(values.length * 2);
        // Texel centres: a value of 0 or 1 reads the first or the last band, never the edge of the texture.
        const n = colours.length;
        for (let k = 0; k < values.length; ++k) [uv[2 * k], uv[2 * k + 1]] = [(0.5 + values[k]! * (n - 1)) / n, 0.5];
        geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        const texels = new Uint8Array(n * 4);
        colours.forEach((rgb, k) => texels.set([rgb[0], rgb[1], rgb[2], 255], 4 * k));
        const ramp = new THREE.DataTexture(texels, n, 1, THREE.RGBAFormat);
        ramp.colorSpace = THREE.SRGBColorSpace;
        ramp.magFilter = smooth ? THREE.LinearFilter : THREE.NearestFilter;
        ramp.minFilter = smooth ? THREE.LinearFilter : THREE.NearestFilter;
        ramp.needsUpdate = true;
        material = new THREE.MeshLambertMaterial({ map: ramp, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      } else material = new THREE.MeshLambertMaterial({ color: hex(theme().graphics.body), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      this.simulation.add(new THREE.Mesh(geometry, material));
    }
    if (drawing?.edges && drawing.edges.length >= 6) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(drawing.edges, 3));
      // A hair in front of the faces it lies on, so that the shaded part does not hide half of each line.
      const material = new THREE.LineBasicMaterial({ color: hex(theme().graphics.edge), transparent: true, opacity: drawing.surface?.values ? 0.35 : 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      this.simulation.add(new THREE.LineSegments(geometry, material));
    }
    if (drawing?.outline && drawing.outline.length >= 6) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(drawing.outline, 3));
      this.simulation.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: hex(theme().graphics.edge), transparent: true, opacity: 0.55, depthTest: false })));
    }
    // Symbols of constraints and loads are drawn over the part: inside a hole they would be hidden by it.
    for (const glyph of drawing?.glyphs ?? []) {
      if (glyph.lines.length < 6) continue;
      const lines = fatLines(glyph.lines, this.lineMaterial({ color: colourOf(glyph.colour).getHex(), linewidth: 2, depthTest: false }));
      lines.renderOrder = 6;
      this.simulation.add(lines);
    }
    if (drawing?.isolines && drawing.isolines.length >= 6) {
      const lines = fatLines(drawing.isolines, this.lineMaterial({ color: 0x202020, linewidth: 1.2 }));
      lines.renderOrder = 2;
      this.simulation.add(lines);
    }
    if (drawing?.cones && drawing.cones.indices.length > 0) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(drawing.cones.positions, 3));
      geometry.setAttribute("color", new THREE.BufferAttribute(drawing.cones.colours, 3));
      geometry.setIndex(new THREE.BufferAttribute(drawing.cones.indices, 1));
      geometry.computeVertexNormals();
      this.simulation.add(new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    }
    for (const dot of drawing?.dots ?? []) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(dot.at), 3));
      const points = new THREE.Points(geometry, new THREE.PointsMaterial({ color: colourOf(dot.colour), size: 10, sizeAttenuation: false, depthTest: false }));
      points.renderOrder = 4;
      this.simulation.add(points);
    }
    // Published for automation: what the Simulation application draws is not readable from the image alone.
    if (drawing) this.host.dataset.simulation = drawing.surface?.values ? "contour" : drawing.edges ? "mesh" : "glyphs";
    else delete this.host.dataset.simulation;
    this.dirty = true;
  }

  /** The sight line through a viewport position, in model space: for probing what is drawn. */
  sight(x: number, y: number): { origin: Vec3; direction: Vec3 } {
    const { point, direction } = this.sightLine(x, y);
    return { origin: point.toArray(), direction: direction.toArray() };
  }

  /** The axis an object offers while measuring, dashed; `taken` when a click would take it. A centre is a dot. */
  setAxisCue(cue: { span: [Vec3, Vec3] | null; centre: Vec3; taken: boolean } | null): void {
    disposeChildren(this.axisCue);
    if (cue) {
      const colour = hex(cue.taken ? theme().graphics.handleActive : theme().graphics.edge);
      if (cue.span) {
        const positions = new Float32Array([...cue.span[0], ...cue.span[1]]);
        const material = this.lineMaterial({ color: colour, linewidth: cue.taken ? 2.5 : 1.5, depthTest: false, dashed: true, dashSize: 7 * this.unitsPerPixel(), gapSize: 4 * this.unitsPerPixel() });
        const line = fatLines(positions, material);
        line.renderOrder = 4;
        this.axisCue.add(line);
      } else {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(cue.centre), 3));
        const dot = new THREE.Points(geometry, new THREE.PointsMaterial({ color: colour, size: cue.taken ? 9 : 6, sizeAttenuation: false, depthTest: false }));
        dot.renderOrder = 4;
        this.axisCue.add(dot);
      }
    }
    this.dirty = true;
  }

  /** The width, from the left of the window, that a dialog covers. */
  setInset(pixels: number): void {
    this.inset = Math.max(0, Math.min(pixels, this.host.clientWidth * 0.6));
  }

  /** Makes fitting the view frame these world positions instead of the whole part. */
  setFocus(positions: Float32Array | null): void {
    this.focus = positions && positions.length > 0 ? positions : null;
  }

  /** What is drawn in the selection colour and in the preselection colour, and the two sides of joins in red and blue. */
  /** `problems`: faces a refusal names, drawn through the part so that a face hidden behind others still shows. */
  setHighlights(selected: Pick[], preselected: Pick[], sides?: { source: Pick[]; target: Pick[] } | null, problems: Pick[] = []): void {
    const role = (name: Highlight["role"]) => (pick: Pick): Highlight => ({ pick, role: name });
    this.highlighted = [...(sides?.target.map(role("target")) ?? []), ...(sides?.source.map(role("source")) ?? []), ...problems.map(role("problem")), ...selected.map(role("selection")), ...preselected.map(role("preselection"))];
    this.host.dataset.joinSides = sides ? `${sides.source.length}:${sides.target.length}` : "";
    this.host.dataset.problemFaces = String(problems.length);
    this.rebuildHighlights();
  }

  /** The windows showing each side of a contact region alone, null for none. */
  setBodyViews(views: readonly BodyViewInput[] | null): void {
    this.bodyViews.set(views);
    this.dirty = true;
  }

  /** Restricts what the cursor can designate; undefined lifts the restriction. */
  setPickFilter(kinds: ReadonlySet<PickKind> | undefined, curvesFirst = false): void {
    this.filter = kinds;
    this.curvesFirst = curvesFirst;
  }

  /** In "sketch" mode the left button is reported raw instead of selecting. */
  setPointerMode(mode: "model" | "sketch"): void {
    this.pointerMode = mode;
  }

  /** Rotate, Pan, Zoom In/Out and Zoom commands: the left button drives the view until the mode is left. */
  setViewMode(mode: ViewMode | null): void {
    this.viewMode = mode;
    this.host.dataset.viewMode = mode ?? "";
    this.renderer.domElement.style.cursor = mode === "rotate" || mode === "pan" ? "grab" : mode === "zoom" ? "ns-resize" : mode === "zoomRectangle" ? "crosshair" : "";
  }

  /** Zoom In and Zoom Out: the view scaled about its centre; a factor above 1 shows more. */
  zoomBy(factor: number): void {
    this.goTo({ half: Math.min(Math.max((this.animation?.to.half ?? this.half) * factor, 0.01), 1e6) });
  }

  /** Zoom (F6): the rectangle between two viewport positions becomes the view. */
  zoomToRectangle(x0: number, y0: number, x1: number, y1: number): boolean {
    const zoom = rectangleZoom(x0, y0, x1, y1, this.host.clientWidth, this.host.clientHeight);
    if (!zoom) return false;
    this.goTo({ centre: this.screenToWorld(zoom.x, zoom.y), half: Math.min(Math.max(this.half * zoom.factor, 0.01), 1e6) });
    return true;
  }

  /** Face Analysis: the faces coloured by their draft against `direction`; null for the plain colours. */
  setFaceAnalysis(analysis: { direction: Vec3; limit: number } | null): void {
    this.analysis = analysis;
    this.host.dataset.faceAnalysis = analysis ? "draft" : "";
    this.rebuildBody();
  }

  /** The box of the solid and the components, in absolute coordinates; null when there is none. */
  modelBounds(): { min: Vec3; max: Vec3 } | null {
    const box = this.bounds.clone().union(this.componentBounds);
    return box.isEmpty() ? null : { min: box.min.toArray() as Vec3, max: box.max.toArray() as Vec3 };
  }

  /**
   * Clip Section: what lies outside the planes of the section is neither drawn nor picked, the cut
   * shows the inside of each solid in the cap colour, and the section curves outline it. Moving the
   * planes changes them in place: nothing is built again but the curves, at most once a frame.
   */
  setClipSection(section: ViewSection | null): void {
    const before = this.clipping;
    this.clipping = section;
    const round = (value: number) => Math.round(value * 1000) / 1000 + 0;
    const frame = section ? sectionFrame(section) : null;
    this.host.dataset.clipSection = section && frame ? `${section.type}:${frame.z.map(round).join(",")}:${frame.at.map(round).join(",")}` : "";
    this.renderer.localClippingEnabled = section !== null;
    const planes = section ? sectionPlanes(section) : [];
    const reshaped = !before || !section || before.type !== section.type || this.clipPlaneObjects.length !== planes.length;
    if (reshaped) this.clipPlaneObjects = planes.map(() => new THREE.Plane());
    planes.forEach(({ normal, constant }, k) => this.clipPlaneObjects[k]!.set(new THREE.Vector3(...normal), constant));
    const capsChanged = reshaped || before!.cap.show !== section!.cap.show || JSON.stringify(before!.cap.colour) !== JSON.stringify(section!.cap.colour);
    if (capsChanged) {
      this.rebuildCaps("body");
      this.rebuildCaps("components");
    } else this.placeFills();
    this.rebuildHandle();
    this.scheduleCurves();
    this.dirty = true;
  }

  /** Whether a point lies in what the section keeps. */
  private kept(point: THREE.Vector3): boolean {
    return this.clipPlaneObjects.every((plane) => plane.distanceToPoint(point) >= -1e-6);
  }

  private sectionColour(chosen: SectionColour, body: Rgb): Rgb {
    return chosen === "body" ? body : (chosen.map((channel) => Math.round(channel * 255)) as unknown as Rgb);
  }

  /** The solids of a part mesh, one geometry each: a sheet has no inside to cap. */
  private solidsOf(mesh: Mesh, faces: THREE.BufferGeometry): THREE.BufferGeometry[] {
    let found = this.solidGeometry.get(mesh);
    if (!found) {
      found = closedBodyRanges(mesh).map((range) => shareAttributes(faces, range));
      this.solidGeometry.set(mesh, found);
    }
    return found;
  }

  /** A sphere around the model with room for gliding components: the cap fills cover it. */
  private sectionSphere(): THREE.Sphere {
    const box = this.bounds.clone().union(this.componentBounds);
    const sphere = box.isEmpty() ? new THREE.Sphere(new THREE.Vector3(), 100) : box.getBoundingSphere(new THREE.Sphere());
    sphere.radius = sphere.radius * 1.5 + 1;
    return sphere;
  }

  /**
   * The caps of the closed solids, one per plane, by the stencil: the back faces beyond the plane add
   * one, the front faces take one away, so the fill shows where the plane lies inside the solid; the
   * other planes clip the fill, and a quad after it sets the stencil back to zero for the next turn.
   */
  private rebuildCaps(which: "body" | "components"): void {
    const group = which === "body" ? this.bodyCaps : this.componentCaps;
    this.movingObjects = this.movingObjects.filter(({ object }) => object.parent !== group);
    this.fills = this.fills.filter(({ mesh }) => mesh.parent !== group);
    for (const child of [...group.children]) {
      child.removeFromParent();
      for (const material of [(child as THREE.Mesh).material].flat()) material?.dispose();
    }
    const section = this.clipping;
    this.dirty = true;
    if (!section || !section.cap.show || !styleTraits(this.style).shaded) return;
    const now = performance.now();
    const sources = which === "body" ? this.bodyCapSources.map((source) => ({ ...source, key: null, matrix: null })) : this.componentCapSources;
    let turn = 0;
    for (const source of sources) {
      const colour = hex(this.sectionColour(section.cap.colour, source.colour));
      const place = (mesh: THREE.Mesh) => {
        if (source.key === null || source.matrix === null) return mesh;
        mesh.matrixAutoUpdate = false;
        const run = this.motionRuns.get(source.key);
        mesh.matrix.fromArray(run ? (this.shownMatrix(source.key, now) ?? source.matrix) : source.matrix);
        if (run) this.movingObjects.push({ object: mesh, run });
        return mesh;
      };
      this.clipPlaneObjects.forEach((plane, index) => {
        const order = (which === "body" ? 10 : 500000) + 4 * turn++;
        for (const [side, op] of [[THREE.BackSide, THREE.IncrementWrapStencilOp], [THREE.FrontSide, THREE.DecrementWrapStencilOp]] as const) {
          const counting = new THREE.Mesh(source.geometry, new THREE.MeshBasicMaterial({ side, colorWrite: false, depthWrite: false, depthTest: false, clippingPlanes: [plane], stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op }));
          counting.renderOrder = order;
          group.add(place(counting));
        }
        const others = this.clipPlaneObjects.filter((_, other) => other !== index);
        const fill = new THREE.Mesh(this.unitQuad, new THREE.MeshBasicMaterial({ color: colour, side: THREE.DoubleSide, clippingPlanes: others, stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc }));
        fill.renderOrder = order + 1;
        const zero = THREE.ZeroStencilOp;
        const reset = new THREE.Mesh(this.unitQuad, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false, depthWrite: false, depthTest: false, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: zero, stencilZFail: zero, stencilZPass: zero }));
        reset.renderOrder = order + 2;
        this.fills.push({ mesh: fill, plane: index }, { mesh: reset, plane: index });
        group.add(fill, reset);
      });
    }
    this.placeFills();
  }

  /** Each cap fill on its plane, across the model. */
  private placeFills(): void {
    const sphere = this.sectionSphere();
    const up = new THREE.Vector3(0, 0, 1);
    for (const { mesh, plane } of this.fills) {
      const on = this.clipPlaneObjects[plane];
      if (!on) continue;
      on.projectPoint(sphere.center, mesh.position);
      mesh.quaternion.setFromUnitVectors(up, on.normal);
      mesh.scale.setScalar(2 * sphere.radius);
    }
    this.dirty = true;
  }

  private scheduleCurves(): void {
    if (this.curvesPending) return;
    this.curvesPending = true;
    this.view.requestAnimationFrame(() => {
      this.curvesPending = false;
      if (!this.disposed) this.rebuildCurves();
    });
  }

  /** The section curves of the bodies and of the components where they are drawn. */
  private rebuildCurves(): void {
    disposeChildren(this.sectionCurves);
    this.dirty = true;
    const section = this.clipping;
    this.host.dataset.sectionCurves = section ? "0" : "";
    if (!section || !section.curves.show) return;
    const planes = sectionPlanes(section);
    const groups = new Map<number, number[]>();
    const add = (colour: Rgb, found: number[]) => {
      const key = hex(this.sectionColour(section.curves.colour, colour));
      let list = groups.get(key);
      if (!list) groups.set(key, (list = []));
      for (const value of found) list.push(value);
    };
    if (this.mesh) for (const body of this.bodyTriangles) add(body.colour, sectionSegments(this.mesh.positions, this.mesh.indices, body.first, body.count, planes));
    const now = performance.now();
    for (const instance of this.componentInput?.instances ?? []) {
      const mesh = this.componentInput!.parts.get(instance.doc);
      if (!mesh || instance.translucent || instance.interference) continue;
      const matrix = this.shownMatrix(motionKey(instance), now) ?? instance.matrix;
      add(instance.colour ?? theme().graphics.body, sectionSegments(mesh.positions, mesh.indices, 0, mesh.indices.length, planes, matrix));
    }
    let segments = 0;
    for (const [colour, found] of groups) {
      if (found.length === 0) continue;
      segments += found.length / 6;
      const lines = fatLines(new Float32Array(found), this.lineMaterial({ color: colour, linewidth: section.curves.width }));
      lines.renderOrder = 1000000;
      this.sectionCurves.add(lines);
    }
    this.host.dataset.sectionCurves = String(segments);
  }

  /** The plane of the section, or its box face, with its normal: Show Manipulator. */
  private rebuildHandle(): void {
    disposeChildren(this.sectionDecor);
    const section = this.clipping;
    this.dirty = true;
    if (!section?.manipulator) return;
    const { x, y, z, at } = sectionFrame(section);
    const box = this.bounds.clone().union(this.componentBounds);
    const reach = box.isEmpty() ? 50 : box.getSize(new THREE.Vector3()).length() / 2;
    const [hx, hy] = section.type === "box" ? [section.size[0] / 2, section.size[1] / 2] : [reach, reach];
    const centre = new THREE.Vector3(...at);
    if (section.type === "box") centre.add(new THREE.Vector3(...section.origin).sub(centre).projectOnPlane(new THREE.Vector3(...z)));
    const corner = (u: number, v: number) => centre.clone().addScaledVector(new THREE.Vector3(...x), u * hx).addScaledVector(new THREE.Vector3(...y), v * hy);
    const ring = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    const handle = theme().graphics.handle;
    const outline: number[] = [];
    ring.forEach((point, k) => outline.push(...point.toArray(), ...ring[(k + 1) % 4]!.toArray()));
    this.sectionDecor.add(fatLines(new Float32Array(outline), this.lineMaterial({ color: hex(handle), linewidth: 1.5, transparent: true, opacity: 0.8 })));
    const fill = new THREE.BufferGeometry().setFromPoints([ring[0]!, ring[1]!, ring[2]!, ring[0]!, ring[2]!, ring[3]!]);
    const pane = new THREE.Mesh(fill, new THREE.MeshBasicMaterial({ color: hex(handle), transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false }));
    pane.renderOrder = 3;
    this.sectionDecor.add(pane);
    const length = Math.max(reach * 0.25, 1);
    const tip = centre.clone().addScaledVector(new THREE.Vector3(...z), length);
    this.sectionDecor.add(fatLines(new Float32Array([...centre.toArray(), ...tip.toArray()]), this.lineMaterial({ color: hex(handle), linewidth: 2.5, depthTest: false })));
    const cone = new THREE.Mesh(new THREE.ConeGeometry(length * 0.08, length * 0.25, 16), new THREE.MeshBasicMaterial({ color: hex(handle), depthTest: false }));
    cone.position.copy(tip);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...z));
    cone.renderOrder = 4;
    this.sectionDecor.add(cone);
  }

  setCursor(cursor: string): void {
    if (!this.rotateMode) this.renderer.domElement.style.cursor = cursor;
  }

  setDatumsVisible(visible: boolean): void {
    this.datums.visible = visible;
    this.datumsShown = visible;
    this.pickDatums.visible = visible;
    this.publishDatumPlaces();
    this.dirty = true;
  }

  get renderStyle(): RenderStyle {
    return this.style;
  }

  /** Publishes the persistent name of what is under the cursor, for automation: it is not shown. */
  /** The sketch object under the cursor while a sketch is edited, for automation: it is not shown. */
  setSketchProbe(name: string): void {
    this.host.dataset.sketchHover = name;
  }

  setProbe(name: string, component = ""): void {
    this.host.dataset.hover = name;
    this.host.dataset.hoverComponent = component;
  }

  /** Graduated background for the model, a plain one while sketching. */
  setBackground(kind: "graduated" | "plain" = this.backgroundKind): void {
    this.backgroundKind = kind;
    const colours = theme().graphics;
    this.host.style.background = kind === "plain" ? css(colours.sketchBackground) : backgroundCss(this.backgroundSettings, { top: colours.backgroundTop, bottom: colours.backgroundBottom });
    this.dirty = true;
  }

  /** Edit Background for the model; the sketch keeps its own plain grey. */
  setBackgroundSettings(settings: BackgroundSettings): void {
    this.backgroundSettings = settings;
    this.setBackground();
  }

  /** Switches between parallel and perspective projection, keeping what the view shows on the plane through its centre. */
  setPerspective(on: boolean): void {
    this.camera = on ? this.perspectiveCamera : this.parallelCamera;
    this.host.dataset.projection = on ? "perspective" : "parallel";
    this.applyCamera();
  }

  /** The eye's distance from the view centre in perspective; null in parallel projection. */
  private eye(): number | null {
    return this.camera === this.perspectiveCamera ? eyeDistance(this.half) : null;
  }

  /** The sight line through a viewport position: its point on the plane through the view centre, and its direction. */
  private sightLine(x: number, y: number): { point: THREE.Vector3; direction: THREE.Vector3 } {
    const point = this.screenToWorld(x, y);
    const distance = this.eye();
    const backward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.orientation);
    if (distance === null) return { point, direction: backward.negate() };
    return { point, direction: point.clone().sub(this.centre.clone().addScaledVector(backward, distance)).normalize() };
  }

  /** Which way the wheel zooms: 1 when turning it away from oneself zooms in. */
  setWheelDirection(direction: 1 | -1): void {
    this.wheelDirection = direction;
  }

  /** The colours changed: what is drawn once and kept is drawn again. */
  refreshTheme(): void {
    this.setBackground();
    this.rotationMarker.style.borderColor = css(theme().graphics.selection);
    this.referenceMarker.style.borderColor = css(theme().graphics.selection);
    this.spaceMarker.style.background = css(theme().graphics.selection);
    this.datumSize = 0;
    this.rebuildDatums();
    this.rebuildBody();
    this.rebuildArrow();
    this.rebuildHighlights();
  }

  onViewChange(listener: () => void): () => void {
    this.viewListeners.add(listener);
    return () => this.viewListeners.delete(listener);
  }

  private readonly navigateListeners = new Set<(move: ViewMove) => void>();
  private rotationLocked = false;
  /** The next move begins an operation Restore undoes as one: set where this view remembers itself before a drag or a wheel turn. */
  private moveStarts = false;

  /** Called after a move the user made (drag, wheel, space mouse), not after a view set by a command or by another view. */
  onNavigate(listener: (move: ViewMove) => void): () => void {
    this.navigateListeners.add(listener);
    return () => this.navigateListeners.delete(listener);
  }

  /** Lock Rotations: the user can no longer turn this view; pan and zoom stay. */
  lockRotation(locked: boolean): void {
    this.rotationLocked = locked;
  }

  private navigated(before: SavedView, turned: boolean): void {
    const start = this.moveStarts;
    this.moveStarts = false;
    if (this.navigateListeners.size === 0) return;
    const move: ViewMove = { before, after: this.saveView(), turned, start };
    for (const listener of this.navigateListeners) listener(move);
  }

  /** A move made in another view carried into this one, from where this view is going if it is animating; Restore keeps it only when `remember`. */
  follow(change: (view: SavedView) => SavedView, remember: boolean): void {
    const animation = this.animation;
    this.goTo(change(animation ? { orientation: animation.to.orientation.clone(), centre: animation.to.centre.clone(), half: animation.to.half } : this.saveView()), false, remember);
  }

  // --- view ------------------------------------------------------------------------

  /** Frames everything displayed without changing the orientation. */
  fit(animated = true): void {
    this.goTo(this.framing(this.animation?.to.orientation ?? this.orientation), animated);
  }

  /** Where to look from so that everything displayed fits in the part of the window no dialog covers. */
  private framing(orientation: THREE.Quaternion): { centre: THREE.Vector3; half: number } {
    const sphere = this.contentSphere();
    const { clientWidth: width, clientHeight: height } = this.host;
    const free = Math.max(width - this.inset, 1);
    const half = sphere.radius * 1.2 * Math.max(1, height / free);
    const shift = (this.inset / 2) * ((2 * half) / Math.max(height, 1));
    return { centre: sphere.center.clone().add(new THREE.Vector3(-shift, 0, 0).applyQuaternion(orientation)), half };
  }

  setStandardView(view: StandardView, animated = true): void {
    this.goTo({ orientation: orientationOf(VIEW_ORIENTATIONS[view]) }, animated);
  }

  /** Looks straight at a plane, its x axis to the right and its y axis up, framing what is shown. */
  lookAt(frame: Frame, fit = true): void {
    const orientation = orientationOf({ right: frame.x, up: frame.y });
    if (!fit) return this.goTo({ orientation });
    this.goTo({ orientation, ...this.framing(orientation) });
  }

  /** F8: turns to the nearest orthographic view; again, a quarter turn counter-clockwise. */
  snapView(): void {
    const from = this.animation?.to.orientation ?? this.orientation;
    const nearest = nearestOrthographic(from);
    this.goTo({ orientation: nearest.angleTo(from) < 1e-3 ? quarterTurn(nearest) : nearest });
  }

  /**
   * A step of a 3D mouse at time `now` in milliseconds: the model turns and moves in the view plane.
   * It turns about the rotation reference when one is set, otherwise about the point of a shaded face
   * at the centre of the window, or the centre of what is shown, chosen as the motion starts and kept
   * within the sphere around what is shown.
   */
  navigate(motion: SpaceMotion, now: number, showCenter = true): void {
    this.animation = null;
    delete this.host.dataset.animating;
    if (this.reference) this.spacePivot.touch(now);
    const pivot =
      this.reference ??
      this.spacePivot.at(now, () => {
        if (this.nothingShown()) return this.centre.clone();
        const sphere = this.contentSphere();
        const surface = this.surfaceAt(this.host.clientWidth / 2, this.host.clientHeight / 2);
        if (surface) return clampToSphere(surface, sphere.center, sphere.radius);
        const [x, y] = this.project(sphere.center.toArray() as Vec3);
        if (x >= 0 && y >= 0 && x <= this.host.clientWidth && y <= this.host.clientHeight) return sphere.center;
        return nearestOnSight(sphere.center, sphere.radius, this.centre, new THREE.Vector3(0, 0, -1).applyQuaternion(this.orientation));
      });
    if (!this.rotationLocked && motion.rotation.some((angle) => angle !== 0)) {
      const before = this.saveView();
      const turned = orbitAbout(this.centre, this.orientation, cameraTurn(motion.rotation).invert(), pivot);
      this.centre.copy(turned.centre);
      this.orientation.copy(turned.orientation);
      // The orbit about the pivot moves the centre too; reported as a turn, it carries no pan.
      this.navigated(before, true);
    }
    this.host.dataset.spacePivot = JSON.stringify(pivot.toArray());
    const before = this.saveView();
    this.centre.add(new THREE.Vector3(-motion.pan[0] * this.half, -motion.pan[1] * this.half, 0).applyQuaternion(this.orientation));
    this.half = Math.min(Math.max(this.half * motion.zoom, 0.01), 1e6);
    this.applyCamera();
    if (motion.pan.some((step) => step !== 0) || motion.zoom !== 1) this.navigated(before, false);
    this.showSpaceMarker(pivot, now, showCenter);
  }

  /** Draws the rotation centre at its place on screen while the device moves the view; it goes out `PIVOT_LINGER_MS` after the last step. */
  private showSpaceMarker(pivot: THREE.Vector3, now: number, enabled: boolean): void {
    clearTimeout(this.spaceMarkerTimer);
    if (!enabled || !this.spacePivot.markerShown(now)) return this.hideSpaceMarker();
    const [x, y] = this.project(pivot.toArray() as Vec3);
    // The marker is a sibling of the menus and dialogs: past the window's edge it would be drawn over them.
    const inside = markerInside(x, y, this.host.clientWidth, this.host.clientHeight, SPACE_MARKER_RADIUS);
    Object.assign(this.spaceMarker.style, { left: `${x}px`, top: `${y}px`, display: inside ? "block" : "none" });
    this.host.dataset.spaceMarker = JSON.stringify({ at: pivot.toArray(), screen: [x, y], inside });
    this.spaceMarkerTimer = setTimeout(() => this.hideSpaceMarker(), PIVOT_LINGER_MS);
  }

  private hideSpaceMarker(): void {
    this.spaceMarker.style.display = "none";
    delete this.host.dataset.spaceMarker;
  }

  saveView(): SavedView {
    return { orientation: this.orientation.clone(), centre: this.centre.clone(), half: this.half };
  }

  restoreView(view: SavedView, animated = true): void {
    this.goTo(view, animated);
  }

  /** The view of a frame of an animation: at once, and not kept for Restore. */
  showView(view: SavedView): void {
    this.goTo(view, false, false);
  }

  /** Restore: back to the view before the last view operation; false when there is none. */
  restorePrevious(): boolean {
    const view = this.previousViews.pop();
    if (!view) return false;
    this.goTo(view, true, false);
    return true;
  }

  private rememberView(): void {
    this.previousViews.push(this.animation ? { orientation: this.animation.to.orientation.clone(), centre: this.animation.to.centre.clone(), half: this.animation.to.half } : this.saveView());
    if (this.previousViews.length > 20) this.previousViews.shift();
  }

  /** Whether a change of view is still being animated. */
  get animating(): boolean {
    return this.animation !== null;
  }

  /** A button is held in the graphics window: the view, a handle or a rectangle may be dragged. */
  get pointerHeld(): boolean {
    return this.pointerDown !== null || this.drag !== null;
  }

  private goTo(target: Partial<SavedView>, animated = true, remember = true): void {
    if (remember) this.rememberView();
    const to: SavedView = {
      orientation: (target.orientation ?? this.animation?.to.orientation ?? this.orientation).clone(),
      centre: (target.centre ?? this.animation?.to.centre ?? this.centre).clone(),
      half: target.half ?? this.animation?.to.half ?? this.half,
    };
    if (!animated || viewAnimation.milliseconds <= 0) {
      this.animation = null;
      delete this.host.dataset.animating;
      this.orientation.copy(to.orientation);
      this.centre.copy(to.centre);
      this.half = to.half;
      return this.applyCamera();
    }
    this.animation = { from: this.saveView(), to, start: performance.now(), duration: viewAnimation.milliseconds };
    this.host.dataset.animating = "true";
  }

  private stepAnimation(): void {
    const animation = this.animation;
    if (!animation) return;
    const t = Math.min(1, (performance.now() - animation.start) / animation.duration);
    const eased = t * t * (3 - 2 * t);
    this.orientation.slerpQuaternions(animation.from.orientation, animation.to.orientation, eased);
    this.centre.lerpVectors(animation.from.centre, animation.to.centre, eased);
    this.half = animation.from.half * Math.pow(animation.to.half / animation.from.half, eased);
    if (t >= 1) {
      this.animation = null;
      delete this.host.dataset.animating;
    }
    this.applyCamera();
  }

  /** The world axes as seen on screen: x to the right, y up, z towards the viewer. */
  axes(): { label: string; x: number; y: number; z: number }[] {
    const toView = this.orientation.clone().invert();
    return (["X", "Y", "Z"] as const).map((name, index) => {
      const direction = new THREE.Vector3().setComponent(index, 1).applyQuaternion(toView);
      return { label: name, x: direction.x, y: direction.y, z: direction.z };
    });
  }

  /** Where a position of the viewport, in CSS pixels, falls on a plane, in its coordinates. */
  screenToPlane(frame: Frame, x: number, y: number): Vec2 | null {
    const { point: origin, direction } = this.sightLine(x, y);
    const normal = vec(frame.normal);
    const denominator = normal.dot(direction);
    if (Math.abs(denominator) < 1e-9) return null;
    const t = normal.dot(vec(frame.origin).sub(origin)) / denominator;
    const hit = origin.addScaledVector(direction, t).sub(vec(frame.origin));
    return [hit.dot(vec(frame.x)), hit.dot(vec(frame.y))];
  }

  /** Where a position of a plane appears in the viewport, in CSS pixels. */
  planeToScreen(frame: Frame, [u, v]: Vec2): Vec2 {
    return this.project(vec(frame.origin).addScaledVector(vec(frame.x), u).addScaledVector(vec(frame.y), v).toArray());
  }

  /** Where a world position appears in the viewport, in CSS pixels. */
  project(world: Vec3): Vec2 {
    const local = vec(world).sub(this.centre).applyQuaternion(this.orientation.clone().invert());
    return projectView(local, this.unitsPerPixel(), this.host.clientWidth, this.host.clientHeight, this.eye());
  }

  /**
   * Where the sight line through a viewport position meets the plane through `origin` normal to
   * `normal`; null when the plane is seen edge-on.
   */
  private onPlane(x: number, y: number, origin: Vec3, normal: Vec3): THREE.Vector3 | null {
    const { point: start, direction: sight } = this.sightLine(x, y);
    const n = vec(normal).normalize();
    const facing = sight.dot(n);
    if (Math.abs(facing) < 0.05) return null;
    return start.addScaledVector(sight, vec(origin).sub(start).dot(n) / facing);
  }

  /** Where the tip of a handle is: the end of the arrow, or the sphere on the arc. */
  private handleTip(shown: DirectionArrow): THREE.Vector3 {
    if (!shown.radial) return vec(shown.origin).addScaledVector(vec(shown.direction).normalize(), shown.length);
    return vec(shown.radial).applyAxisAngle(vec(shown.direction).normalize(), (shown.length * Math.PI) / 180).add(vec(shown.origin));
  }

  private placeHandleLabels(): void {
    const labelled = this.arrows.filter((shown) => shown.label);
    while (this.handleLabels.length > labelled.length) this.handleLabels.pop()!.remove();
    const items = labelled.map((shown, k) => {
      let label = this.handleLabels[k];
      if (!label) {
        label = document.createElement("div");
        label.dataset.testid = "handle-label";
        this.host.appendChild(label);
        this.handleLabels.push(label);
      }
      const colours = theme().graphics;
      const editing = shown.id === this.editedHandle;
      const active = shown.id === this.hoveredHandle || shown.id === this.drag?.handle || editing;
      // The box lets the pointer through to the canvas, which opens it on a left click (`labelAt`), so that
      // the wheel, the middle and right buttons and the highlight of the handle keep working over it.
      Object.assign(label.style, { position: "absolute", pointerEvents: editing ? "auto" : "none", font: "12px var(--font-ui)", lineHeight: "16px", padding: "2px 6px", borderRadius: "var(--radius-field)", whiteSpace: "nowrap", color: "var(--text)", background: "var(--dialog)", border: `1px solid ${css(active ? colours.handleActive : colours.handle)}`, boxShadow: "var(--dialog-shadow)" });
      label.dataset.handle = String(shown.id);
      // The box being typed in keeps its text.
      if (!(editing && label.querySelector("input"))) this.writeHandleLabel(label, shown);
      const tip = this.project(this.handleTip(shown).toArray());
      const foot = this.project(shown.origin);
      const dir: Vec2 = shown.radial ? [0, 0] : [tip[0] - foot[0], tip[1] - foot[1]];
      return { label, tip, dir, size: [label.offsetWidth, label.offsetHeight] as Vec2 };
    });
    placeValueBoxes(items).forEach(([x, y], k) => {
      items[k]!.label.style.left = `${x}px`;
      items[k]!.label.style.top = `${y}px`;
    });
  }

  /** The name of the value in `dim`, then the value and its unit. */
  private writeHandleLabel(label: HTMLDivElement, shown: DirectionArrow): void {
    const text = `${shown.label!}${shown.unit ? ` ${shown.unit}` : ""}`;
    if (label.dataset.text === text && !label.querySelector("input")) return;
    label.dataset.text = text;
    const space = shown.label!.lastIndexOf(" ");
    if (space < 0) {
      label.textContent = text;
      return;
    }
    const part =(content: string, dim = false) => {
      const span = document.createElement("span");
      span.textContent = content;
      if (dim) span.style.color = "var(--dim)";
      return span;
    };
    label.replaceChildren(part(shown.label!.slice(0, space), true), " ", part(shown.label!.slice(space + 1)), ...(shown.unit ? [part(` ${shown.unit}`, true)] : []));
  }

  /** The handle whose value box lies under a point of the canvas. */
  private labelAt(x: number, y: number): number | null {
    const found = this.handleLabels.find((label) => x >= label.offsetLeft && x <= label.offsetLeft + label.offsetWidth && y >= label.offsetTop && y <= label.offsetTop + label.offsetHeight);
    return found ? Number(found.dataset.handle) : null;
  }

  /** The value box of a handle becomes a field: Enter gives its text to the dialog, Escape or leaving it gives up. */
  private editHandleValue(id: number): void {
    const shown = this.arrows.find((arrow) => arrow.id === id);
    const label = this.handleLabels.find((each) => each.dataset.handle === String(id));
    if (!shown?.label || !label || label.querySelector("input")) return;
    const space = shown.label.lastIndexOf(" ");
    const input = document.createElement("input");
    input.setAttribute("aria-label", `${shown.label.slice(0, space)} handle value`);
    // The field's own text, so that an expression stays one when nothing is typed.
    const initial = shown.text ?? shown.label.slice(space + 1);
    input.value = initial;
    Object.assign(input.style, { width: "5em", font: "inherit", color: "inherit", background: "transparent", border: "none", outline: "none", padding: "0", textAlign: "right" });
    let done = false;
    const close = (commit: boolean): void => {
      if (done) return;
      done = true;
      this.editedHandle = null;
      const text = input.value.trim();
      this.writeHandleLabel(label, shown);
      this.rebuildArrow();
      if (commit && text !== "" && text !== initial.trim()) this.callbacks.onHandleValue(id, text);
    };
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") close(true);
      else if (event.key === "Escape") close(false);
    });
    input.addEventListener("blur", () => close(false));
    this.editedHandle = id;
    label.textContent = `${shown.label.slice(0, space)} `;
    label.appendChild(input);
    this.rebuildArrow();
    input.focus();
    input.select();
  }

  /** World units covered by one CSS pixel at a point: that of the plane through the view centre in parallel projection, growing with the distance from the eye in perspective. */
  private unitsPerPixelAt(point: THREE.Vector3): number {
    const eye = this.eye();
    if (eye === null) return this.unitsPerPixel();
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.orientation);
    return unitsPerPixelAtDepth(this.unitsPerPixel(), eye, point.clone().sub(this.camera.position).dot(forward));
  }

  /** World units covered by one CSS pixel. */
  unitsPerPixel(): number {
    return (2 * this.half) / Math.max(this.host.clientHeight, 1);
  }

  /** Everything the cursor could designate at a position, nearest first: for QuickPick. */
  candidatesAt(x: number, y: number): Pick[] {
    this.pickWindow(x, y);
    const found = pickCandidates(this.pickPixels, PICK_WINDOW, this.internalFilter());
    const kept = this.hoverWindow;
    const grips = kept?.grips ?? [...this.axisGripsAt(x, y), ...this.systemOutlinesAt(x, y)];
    if (kept) kept.grips = grips;
    for (const axis of grips) if (!found.some((other) => other.kind === axis.kind && other.id === axis.id)) found.push(axis);
    return found.map((pick) => this.external(pick));
  }

  /**
   * The planes of coordinate systems whose outline passes within the pick window. Measured on screen and not
   * drawn: a plane seen edge-on lies on the side of another plane of its system, and drawing would keep one.
   * Coordinate systems are drawn in front of everything, so nothing hides them.
   */
  private systemOutlinesAt(x: number, y: number): Pick[] {
    if (!this.datumsShown || (this.filter && !this.filter.has("datum"))) return [];
    const reach = (PICK_WINDOW - 1) / 2 + 0.5;
    const found: Pick[] = [];
    const point = new THREE.Vector3();
    for (const group of this.screenSized) {
      if (group.parent !== this.pickDatums || !group.visible) continue;
      group.updateMatrixWorld();
      for (const child of group.children) {
        if (!child.visible || !child.userData.planeOutline || !(child instanceof THREE.LineLoop)) continue;
        const positions = (child.geometry as THREE.BufferGeometry).getAttribute("position");
        const corners = Array.from({ length: positions.count }, (_, k) => this.project(point.fromBufferAttribute(positions, k).applyMatrix4(child.matrixWorld).toArray() as Vec3));
        const near = corners.some((from, k) => distanceToSegment([x, y], from, corners[(k + 1) % corners.length]!) <= reach);
        const code = codeAt((child.geometry as THREE.BufferGeometry).getAttribute("pickColour").array as Uint8Array, 0);
        const pick = near ? decodePick(code) : null;
        if (pick && !found.some((other) => samePick(other, pick))) found.push(pick);
      }
    }
    return found;
  }

  /**
   * The axes of coordinate systems in the pick window, drawn alone: their planes' borders lie on them from
   * the origin and win those pixels, so at an origin the window would offer the planes without the axes.
   */
  private axisGripsAt(x: number, y: number): Pick[] {
    if (!this.datumsShown || (this.filter && !this.filter.has("axis"))) return [];
    const mark = "axisGrip";
    const { clientWidth: width, clientHeight: height } = this.host;
    const half = (PICK_WINDOW - 1) / 2;
    this.camera.setViewOffset(width, height, x - half, y - half, PICK_WINDOW, PICK_WINDOW);
    this.renderer.setRenderTarget(this.pickTarget);
    const hidden: THREE.Object3D[] = [];
    this.pickScene.traverse((object) => {
      if (object.visible && !object.userData[mark] && (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) {
        object.visible = false;
        hidden.push(object);
      }
    });
    const shown = this.pickDatums.visible;
    this.pickDatums.visible = true;
    this.renderer.render(this.pickScene, this.camera);
    const pixels = new Uint8Array(PICK_WINDOW * PICK_WINDOW * 4);
    this.renderer.readRenderTargetPixels(this.pickTarget, 0, 0, PICK_WINDOW, PICK_WINDOW, pixels);
    this.pickDatums.visible = shown;
    for (const object of hidden) object.visible = true;
    this.renderer.setRenderTarget(null);
    this.camera.clearViewOffset();
    return pickCandidates(pixels, PICK_WINDOW, this.internalFilter()).filter((pick) => pick.kind === "axis");
  }

  /** A curve of a sketch stands for its sketch unless curves themselves are asked for. */
  private external(pick: Pick): Pick {
    if (pick.kind !== "curve" || this.filter?.has("curve")) return pick;
    return { kind: "sketch", id: this.curveSegments.get(pick.id)?.sketch ?? 0 };
  }

  private internalFilter(): ReadonlySet<PickKind> | undefined {
    return this.filter?.has("sketch") && !this.filter.has("curve") ? new Set([...this.filter, "curve"]) : this.filter;
  }

  /** The faces, edges, curves in space, curves of sketches and designable points that lie wholly inside a rectangle of the window. */
  entitiesInRectangle(x0: number, y0: number, x1: number, y1: number): RectangleContents {
    const mesh = this.mesh;
    const [left, right, top, bottom] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)];
    const inside = (positions: Float32Array, vertex: number) => {
      const [x, y] = this.project([positions[vertex * 3]!, positions[vertex * 3 + 1]!, positions[vertex * 3 + 2]!]);
      return x >= left && x <= right && y >= top && y <= bottom;
    };
    const wholly = (positions: Float32Array) => {
      for (let k = 0; k < positions.length / 3; k++) if (!inside(positions, k)) return false;
      return positions.length > 0;
    };
    const faces: number[] = [];
    const edges: number[] = [];
    if (mesh) {
      for (const [id, range] of this.faceRanges) {
        let all = true;
        for (let k = range.first; all && k < range.first + range.count; k++) all = inside(mesh.positions, mesh.indices[k]!);
        if (all) faces.push(id);
      }
      for (let i = 0; i < mesh.edgeRanges.length; i += 3) {
        let all = true;
        for (let k = mesh.edgeRanges[i + 1]!; all && k < mesh.edgeRanges[i + 1]! + mesh.edgeRanges[i + 2]!; k++) all = inside(mesh.edgePositions, k);
        if (all) edges.push(mesh.edgeRanges[i]!);
      }
    }
    for (const [id, polyline] of this.wirePolylines) if (wholly(polyline)) edges.push(id);
    const curves = [...this.curveSegments].flatMap(([id, curve]) => (wholly(curve.segments) ? [id] : []));
    const points = [...this.points].flatMap(([id, at]) => (wholly(new Float32Array(at)) ? [id] : []));
    const now = performance.now();
    const seen = (point: Vec3) => {
      const [x, y] = this.project(point);
      return x >= left && x <= right && y >= top && y <= bottom;
    };
    const components = (this.componentInput?.instances ?? []).flatMap((instance) => {
      const drawn = this.componentInput!.parts.get(instance.doc);
      if (!drawn || instance.translucent || instance.interference || instance.unpickable || instance.body !== undefined) return [];
      return placedMeshWithin(drawn.positions, this.shownMatrix(motionKey(instance), now) ?? instance.matrix, seen) ? [instance.faceBase] : [];
    });
    return { faces, edges, curves, points, components };
  }

  dispose(): void {
    disposeChildren(this.traceCaps);
    this.bodyViews.clear();
    for (const label of this.handleLabels.splice(0)) label.remove();
    this.disposed = true;
    clearTimeout(this.holdTimer);
    this.view.cancelAnimationFrame(this.loop);
    this.resizeObserver.disconnect();
    this.stopRedraw();
    for (const group of [this.body, this.preview, this.datums, this.wire, this.pickWire, this.sketches, this.activeSketch, this.highlights, this.arrow, this.annotation, this.axisCue, this.pickPoints, this.pickBody, this.pickDatums, this.pickSketches, this.pickSketchPoints, this.pickArrow]) {
      disposeChildren(group);
    }
    this.dropBatches();
    this.setRayTraced(false);
    this.leaveStudio();
    for (const held of this.partGeometry.values()) for (const geometry of [held.faces, held.edges, held.pickFaces, held.pickEdges]) geometry.dispose();
    this.partGeometry.clear();
    this.pickTarget.dispose();
    this.renderer.dispose();
    // The browser keeps a few WebGL contexts alive and takes the oldest away when one more is made: a context left to the
    // garbage collector after a change of layout cost a view that stays, which then drew nothing.
    this.renderer.forceContextLoss();
    this.host.removeChild(this.renderer.domElement);
    this.host.removeChild(this.rotationMarker);
    clearTimeout(this.spaceMarkerTimer);
    this.host.removeChild(this.referenceMarker);
    this.host.removeChild(this.spaceMarker);
    this.host.removeChild(this.rubberBand);
  }

  // --- building what is drawn ------------------------------------------------------

  private buildSolid(mesh: Mesh): { faces: THREE.BufferGeometry; edges: THREE.BufferGeometry } {
    const faces = new THREE.BufferGeometry();
    faces.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
    faces.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
    faces.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    const edges = new THREE.BufferGeometry();
    edges.setAttribute("position", new THREE.BufferAttribute(mesh.edgePositions, 3));
    const segments: number[] = [];
    for (let i = 0; i < mesh.edgeRanges.length; i += 3) {
      const [first, count] = [mesh.edgeRanges[i + 1]!, mesh.edgeRanges[i + 2]!];
      for (let k = first; k + 1 < first + count; k++) segments.push(k, k + 1);
    }
    edges.setIndex(segments);
    return { faces, edges };
  }

  private lineMaterial(parameters: ConstructorParameters<typeof LineMaterial>[0]): LineMaterial {
    const material = new LineMaterial(parameters);
    material.resolution.set(this.host.clientWidth, this.host.clientHeight);
    this.lineMaterials.add(material);
    material.addEventListener("dispose", () => this.lineMaterials.delete(material));
    return material;
  }

  private datumCorners(frame: Frame, s = this.datumSize): THREE.Vector3[] {
    return ([[-s, -s], [s, -s], [s, s], [-s, s]] as const).map(([u, v]) => vec(frame.origin).addScaledVector(vec(frame.x), u).addScaledVector(vec(frame.y), v));
  }

  /** A drawn group and its pick group at `origin`, whose unit length is `pixels` on screen. */
  private screenGroups(origin: THREE.Vector3, pixels: number): [THREE.Group, THREE.Group] {
    const groups: [THREE.Group, THREE.Group] = [new THREE.Group(), new THREE.Group()];
    for (const group of groups) {
      group.position.copy(origin);
      group.userData.pixels = pixels;
      this.screenSized.push(group);
    }
    this.datums.add(groups[0]);
    this.pickDatums.add(groups[1]);
    return groups;
  }

  /** Scales what keeps its size on screen to the current zoom; returns the world units of a pixel. */
  private scaleToScreen(): number {
    const pixel = this.unitsPerPixel();
    for (const group of this.screenSized) group.scale.setScalar((group.userData.pixels as number) * this.unitsPerPixelAt(group.position));
    // A letter inside a group drawn at a constant size is scaled by it already.
    for (const sprite of this.sprites) sprite.scale.setScalar(((sprite.userData.pixels as number) * pixel) / (sprite.parent?.scale.x || 1));
    return pixel;
  }

  /** An axis from the origin of a group of unit length: a line `width` pixels wide, an arrowhead, and its grip in the pick group. */
  private unitAxis(drawn: THREE.Group, pick: THREE.Group | null, direction: THREE.Vector3, colour: number, width: number, id: number, head = [0.035, 0.14], font?: LineFont): void {
    const line = new Float32Array([0, 0, 0, ...direction.toArray()]);
    drawn.add(fatLines(font ? fontSegments(line, font) : line, this.lineMaterial({ color: colour, linewidth: width })));
    const cone = new THREE.Mesh(new THREE.ConeGeometry(head[0], head[1], 12), new THREE.MeshBasicMaterial({ color: colour }));
    cone.position.copy(direction);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    drawn.add(cone);
    if (!pick || id === 0) return;
    const grip = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), direction]);
    grip.setAttribute("pickColour", pickColours(2, { kind: "axis", id }));
    const picked = new THREE.Line(grip, new THREE.ShaderMaterial(pickShader));
    picked.userData.axisGrip = true;
    pick.add(picked);
  }

  private unitPlane(drawn: THREE.Group, pick: THREE.Group, corners: THREE.Vector3[], colour: number, id: number, look?: DatumLook): void {
    const quad = new THREE.BufferGeometry().setFromPoints(corners);
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    const shade = look?.colour ? hex(look.colour) : colour;
    const clear = 1 - Math.min(Math.max(look?.translucency ?? 0, 0), 95) / 100;
    const ring = new Float32Array(corners.flatMap((corner, k) => [...corner.toArray(), ...corners[(k + 1) % 4]!.toArray()]));
    drawn.add(
      new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ color: shade, transparent: true, opacity: 0.1 * clear, side: THREE.DoubleSide, depthWrite: false })),
      look?.font || look?.width !== undefined
        ? fatLines(fontSegments(ring, look?.font), this.lineMaterial({ color: shade, linewidth: widthPixels(look?.width, 1), transparent: clear < 1, opacity: clear }))
        : new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(corners), new THREE.LineBasicMaterial({ color: shade, transparent: clear < 1, opacity: clear })),
    );
    if (id === 0) return;
    const pickQuad = shareAttributes(quad, { first: 0, count: Infinity });
    pickQuad.setAttribute("pickColour", pickColours(4, { kind: "datum", id }));
    const fill = new THREE.Mesh(pickQuad, new THREE.ShaderMaterial({ ...pickShader, side: THREE.DoubleSide }));
    this.planeFills.push(fill);
    const border = new THREE.BufferGeometry().setFromPoints(corners);
    border.setAttribute("pickColour", pickColours(4, { kind: "datum", id }, true));
    const outline = new THREE.LineLoop(border, new THREE.ShaderMaterial(pickShader));
    outline.userData.planeOutline = true;
    pick.add(fill, outline);
  }

  private unitLabel(group: THREE.Group, text: string, colour: Rgb, at: THREE.Vector3): void {
    const sprite = label(text, css(colour));
    sprite.position.copy(at);
    sprite.visible = this.datumLabels;
    this.sprites.push(sprite);
    group.add(sprite);
  }

  /**
   * The datums of the part. Coordinate systems (the absolute one, those of the part, the WCS) keep
   * their size on screen whatever the zoom; datum planes and axes are sized to the part.
   */
  private rebuildDatums(force = false): void {
    const around = this.bounds.clone().union(this.wireBounds);
    const size = around.isEmpty() ? 20 : Math.max(4, around.getBoundingSphere(new THREE.Sphere()).radius * 0.3);
    if (size === this.datumSize && !force) return;
    this.datumSize = size;
    disposeChildren(this.datums);
    disposeChildren(this.pickDatums);
    this.sprites.length = 0;
    this.screenSized.length = 0;
    this.planeFills.length = 0;
    const colours = theme().graphics;
    const colour = hex(colours.datum);
    if (this.absoluteDisplay) {
      const display = this.absoluteDisplay;
      const shade = display.color ?? colours.datum;
      const [drawn, pick] = this.screenGroups(new THREE.Vector3(), display.size);
      DATUM_NAMES.forEach((name, index) => {
        if (this.hiddenDatums.has(name)) return;
        this.unitPlane(drawn, pick, systemPlaneCorners(ABSOLUTE_SYSTEM, index, CSYS_PLANE_SIDE, [0, 0, 0]), hex(shade), index + 1);
      });
      (["X", "Y", "Z"] as const).forEach((letter, index) => {
        if (this.hiddenDatums.has(`axis:${letter}`)) return;
        const direction = vec(DATUM_AXES[index]!);
        this.unitAxis(drawn, pick, direction, hex(shade), display.width, index + 1);
      });
      this.datums.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]), new THREE.PointsMaterial({ color: hex(shade), size: 6, sizeAttenuation: false })));
    }
    for (const object of this.allDatumObjects()) {
      const look = object.preview ? undefined : object.look;
      const shade = object.preview ? hex(colours.handle) : look?.colour ? hex(look.colour) : colour;
      const outline = (points: THREE.Vector3[], closed: boolean, opacity = 1): THREE.Object3D => {
        if (!look?.font && look?.width === undefined) {
          const geometry = new THREE.BufferGeometry().setFromPoints(points);
          const material = new THREE.LineBasicMaterial({ color: shade, transparent: opacity < 1, opacity });
          return closed ? new THREE.LineLoop(geometry, material) : new THREE.Line(geometry, material);
        }
        const ring = closed ? [...points, points[0]!] : points;
        const segments = new Float32Array((ring.length - 1) * 6);
        for (let k = 0; k + 1 < ring.length; k++) segments.set([...ring[k]!.toArray(), ...ring[k + 1]!.toArray()], k * 6);
        return fatLines(fontSegments(segments, look?.font), this.lineMaterial({ color: shade, linewidth: widthPixels(look?.width, 1), transparent: opacity < 1, opacity }));
      };
      if (object.kind === "plane") {
        const corners = this.planeCorners(object);
        const quad = new THREE.BufferGeometry().setFromPoints(corners);
        quad.setIndex([0, 1, 2, 0, 2, 3]);
        const clear = 1 - Math.min(Math.max(look?.translucency ?? 0, 0), 95) / 100;
        this.datums.add(
          new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ color: shade, transparent: true, opacity: object.preview ? 0.25 : 0.1 * clear, side: THREE.DoubleSide, depthWrite: false })),
          outline(corners, true, clear),
        );
        if (object.preview) continue;
        const pickQuad = shareAttributes(quad, { first: 0, count: Infinity });
        pickQuad.setAttribute("pickColour", pickColours(4, { kind: "datum", id: object.id }));
        const border = new THREE.BufferGeometry().setFromPoints(corners);
        border.setAttribute("pickColour", pickColours(4, { kind: "datum", id: object.id }, true));
        const rim = new THREE.LineLoop(border, new THREE.ShaderMaterial(pickShader));
        rim.userData.planeOutline = true;
        this.pickDatums.add(new THREE.Mesh(pickQuad, new THREE.ShaderMaterial({ ...pickShader, side: THREE.DoubleSide })), rim);
      } else {
        const ends = this.axisEnds(object);
        this.datums.add(outline(ends, false));
        const head = new THREE.Mesh(new THREE.ConeGeometry(size * 0.035, size * 0.14, 12), new THREE.MeshBasicMaterial({ color: shade }));
        head.position.copy(ends[1]!);
        head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vec(object.direction).normalize());
        this.datums.add(head);
        if (object.preview) continue;
        const grip = new THREE.BufferGeometry().setFromPoints(ends);
        grip.setAttribute("pickColour", pickColours(2, { kind: "axis", id: object.id }));
        const picked = new THREE.Line(grip, new THREE.ShaderMaterial(pickShader));
        picked.userData.axisGrip = true;
        this.pickDatums.add(picked);
      }
    }
    for (const system of this.allDatumSystems()) {
      const { display } = system;
      const shade = hex(system.preview ? colours.handle : (display.color ?? colours.datum));
      const [drawn, pick] = this.screenGroups(vec(system.origin), display.size);
      [system.x, system.y, system.z].forEach((axis, index) => {
        if (system.shownAxes?.[index] === false) return;
        const look = system.preview ? undefined : system.axisLooks?.[index];
        this.unitAxis(drawn, system.preview ? null : pick, vec(axis).normalize(), look?.colour ? hex(look.colour) : shade, look?.width !== undefined ? widthPixels(look.width, display.width) : display.width, system.axes[index]!, undefined, look?.font);
      });
      if (system.preview) continue;
      system.planes.forEach((id, index) => system.shownPlanes?.[index] !== false && this.unitPlane(drawn, pick, systemPlaneCorners(system, index, CSYS_PLANE_SIDE, [0, 0, 0]), shade, id, system.planeLooks?.[index]));
      this.datums.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints([vec(system.origin)]), new THREE.PointsMaterial({ color: shade, size: 6, sizeAttenuation: false })));
    }
    if (this.wcs) {
      const { frame, pickable } = this.wcs;
      const [drawn, pick] = this.screenGroups(vec(frame.origin), WCS_PIXELS);
      ([["XC", frame.x, colours.axisX], ["YC", frame.y, colours.axisY], ["ZC", frame.normal, colours.axisZ]] as const).forEach(([letters, along, shade], index) => {
        const direction = vec(along).normalize();
        this.unitAxis(drawn, pickable ? pick : null, direction, hex(shade), 2, FIRST_WCS_AXIS + index, [0.0375, 0.15]);
        this.unitLabel(drawn, letters, shade, direction.clone().multiplyScalar(1.25));
      });
    }
    // Coordinate systems are drawn in front of the geometry. Their pick groups keep the depth test:
    // without it the last of three overlapping planes drawn would win the designation everywhere.
    for (const group of this.screenSized) {
      if (group.parent !== this.datums) continue;
      group.traverse((object) => {
        if (!(object instanceof THREE.Mesh || object instanceof THREE.Line)) return;
        object.renderOrder = 5;
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) (material as THREE.Material).depthTest = false;
      });
    }
    this.scaleToScreen();
    this.dirty = true;
  }

  /** A datum plane is drawn where the part is: its frame moved, in its plane, under the middle of the part. */
  private placed(frame: Frame): Frame {
    const middle = this.bounds.isEmpty() ? new THREE.Vector3() : this.bounds.getCenter(new THREE.Vector3());
    const normal = vec(frame.normal);
    const origin = middle.sub(normal.clone().multiplyScalar(middle.clone().sub(vec(frame.origin)).dot(normal)));
    return { ...frame, origin: origin.toArray() };
  }

  /** Half the side of a datum plane of the part: it reaches past the part, so that it shows around it. */
  private planeReach(): number {
    return this.bounds.isEmpty() ? this.datumSize : this.bounds.getBoundingSphere(new THREE.Sphere()).radius * 1.1;
  }

  /** The corners of a datum plane of the part: its extent as the engine gives it, or a square around the part. */
  private planeCorners(object: Extract<DatumObject, { kind: "plane" }>): THREE.Vector3[] {
    const at = (u: number, v: number) => vec(object.frame.origin).addScaledVector(vec(object.frame.x), u).addScaledVector(vec(object.frame.y), v);
    if (!object.extent) return this.datumCorners(this.placed(object.frame), this.planeReach());
    const { min, max } = object.extent;
    return [at(min[0], min[1]), at(max[0], min[1]), at(max[0], max[1]), at(min[0], max[1])];
  }

  private axisEnds(object: Extract<DatumObject, { kind: "axis" }>): THREE.Vector3[] {
    const direction = vec(object.direction).normalize();
    if (object.extent) {
      // An axis built on what has no length, such as a point and a normal, is still drawn long enough to be seen and designated.
      const least = this.datumSize * 1.6;
      const [from, to] = object.extent;
      const [low, high] = to - from >= least ? [from, to] : [(from + to - least) / 2, (from + to + least) / 2];
      return [vec(object.point).addScaledVector(direction, low), vec(object.point).addScaledVector(direction, high)];
    }
    const middle = this.bounds.isEmpty() ? vec(object.point) : this.bounds.getCenter(new THREE.Vector3());
    const foot = vec(object.point).addScaledVector(direction, middle.sub(vec(object.point)).dot(direction));
    const reach = this.datumSize * 1.6;
    return [foot.clone().addScaledVector(direction, -reach), foot.addScaledVector(direction, reach)];
  }

  private rebuildArrow(): void {
    disposeChildren(this.arrow);
    disposeChildren(this.pickArrow);
    const px = this.unitsPerPixel();
    for (const marker of this.markers) {
      const colours = theme().graphics;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(marker.at), 3));
      const drawn = new THREE.Points(geometry, new THREE.PointsMaterial({ color: hex(marker.off ? colours.referenceCurve : colours.handle), size: marker.off ? 7 : 10, sizeAttenuation: false, depthTest: false }));
      drawn.renderOrder = 3;
      this.arrow.add(drawn);
      const grip = new THREE.BufferGeometry();
      grip.setAttribute("position", new THREE.BufferAttribute(new Float32Array(marker.at), 3));
      grip.setAttribute("pickColour", pickColours(1, { kind: "handle", id: marker.id }));
      this.pickArrow.add(new THREE.Points(grip, new THREE.ShaderMaterial({ ...pickShader, vertexShader: pickShader.vertexShader!.replace("gl_Position =", "gl_PointSize = 13.0; gl_Position ="), depthTest: false })));
    }
    const shafts: { id: number; tail: number[]; tip: number[] }[] = [];
    const manipulators: { id: number; at: number[]; direction: number[] }[] = [];
    const rounded = (value: number): number => Number(value.toFixed(3)) + 0;
    // Handles are transparent, so that they are drawn after the opaque model and, by their render order, after a tool preview.
    for (const shown of this.arrows) {
      const colours = theme().graphics;
      // Handle colours: gold at rest, blue under the pointer, while dragged or while its value is typed.
      const active = shown.id === this.hoveredHandle || shown.id === this.drag?.handle || shown.id === this.editedHandle;
      const colour = hex(active ? colours.handleActive : colours.handle);
      const grow = active ? 1.2 : 1;
      // Lit, so that the cone and the sphere stay readable over a preview drawn in the handle colour.
      const solid = () => new THREE.MeshLambertMaterial({ color: colour, emissive: colour, emissiveIntensity: 0.35, depthTest: false, transparent: true });
      const tip = this.handleTip(shown);
      if (shown.radial) {
        // Angular handle: a sphere at the end of the swept arc.
        const axis = vec(shown.direction).normalize();
        const steps = Math.max(2, Math.ceil(Math.abs(shown.length) / 5));
        const arc: number[] = [];
        for (let k = 0; k < steps; k++) {
          for (const end of [k, k + 1]) arc.push(...vec(shown.radial).applyAxisAngle(axis, (((shown.length * end) / steps) * Math.PI) / 180).add(vec(shown.origin)).toArray());
        }
        const line = fatLines(new Float32Array(arc), this.lineMaterial({ color: hex(colours.handle), linewidth: 1.5, depthTest: false, transparent: true }));
        line.renderOrder = 3;
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(6 * grow * px, 20, 14), solid());
        sphere.position.copy(tip);
        sphere.renderOrder = 4;
        this.arrow.add(line, sphere);
        const grip = new THREE.Mesh(new THREE.SphereGeometry(11 * px, 8, 6), new THREE.ShaderMaterial({ ...pickShader, depthTest: false }));
        grip.position.copy(tip);
        grip.geometry.setAttribute("pickColour", pickColours(grip.geometry.getAttribute("position").count, { kind: "handle", id: shown.id }));
        grip.renderOrder = 5;
        this.pickArrow.add(grip);
        continue;
      }
      const direction = vec(shown.direction).normalize();
      const up = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
      if (!shown.occluded) {
        // A manipulator: a stem and a cone of constant size on screen standing on the point the value reaches, over everything.
        const [stemLength, coneLength] = [HANDLE_STEM_PX * px, HANDLE_HEAD_PX * grow * px];
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(1.1 * grow * px, 1.1 * grow * px, stemLength, 8), solid());
        stem.position.copy(tip).addScaledVector(direction, stemLength / 2);
        const head = new THREE.Mesh(new THREE.ConeGeometry(5 * grow * px, coneLength, 20), solid());
        head.position.copy(tip).addScaledVector(direction, stemLength + coneLength / 2);
        const foot = new THREE.Mesh(new THREE.SphereGeometry(2.5 * grow * px, 12, 8), solid());
        foot.position.copy(tip);
        for (const part of [stem, head]) part.quaternion.copy(up);
        for (const part of [stem, head, foot]) part.renderOrder = 4;
        this.arrow.add(stem, head, foot);
        manipulators.push({ id: shown.id, at: tip.toArray().map(rounded), direction: direction.toArray().map(rounded) });
        const reach = stemLength + coneLength;
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(8 * px, 8 * px, reach, 8), new THREE.ShaderMaterial({ ...pickShader, depthTest: false }));
        grip.position.copy(tip).addScaledVector(direction, reach / 2);
        grip.quaternion.copy(up);
        grip.geometry.setAttribute("pickColour", pickColours(grip.geometry.getAttribute("position").count, { kind: "handle", id: shown.id }));
        grip.renderOrder = 5;
        this.pickArrow.add(grip);
        continue;
      }
      // A distance handle: its tail stays on the origin, its shaft stretches to the value reached and its head stands beyond.
      const tail = vec(shown.origin);
      const along = shown.length < 0 ? direction.clone().negate() : direction;
      const turned = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along);
      const shaft = Math.abs(shown.length);
      const headLength = HANDLE_HEAD_PX * grow * px;
      const parts = (material: () => THREE.Material, order: number): void => {
        const pieces: THREE.Mesh[] = [];
        if (shaft > 1e-9) {
          const stem = new THREE.Mesh(new THREE.CylinderGeometry(1.25 * grow * px, 1.25 * grow * px, shaft, 10), material());
          stem.position.copy(tail).addScaledVector(along, shaft / 2);
          pieces.push(stem);
        }
        const head = new THREE.Mesh(new THREE.ConeGeometry(5 * grow * px, headLength, 24), material());
        head.position.copy(tip).addScaledVector(along, headLength / 2);
        const anchor = new THREE.Mesh(new THREE.SphereGeometry(2.6 * px, 12, 8), material());
        anchor.position.copy(tail);
        pieces.push(head, anchor);
        for (const piece of pieces) {
          piece.quaternion.copy(turned);
          piece.renderOrder = order;
        }
        this.arrow.add(...pieces);
      };
      // Depth-tested so that the model in front hides it, over a copy drawn over everything for the part hidden. That
      // copy stays strong enough to read inside a result preview, which writes depth all along the shaft.
      parts(() => new THREE.MeshLambertMaterial({ color: colour, emissive: colour, emissiveIntensity: 0.35, depthTest: false, depthWrite: false, transparent: true, opacity: 0.6 }), 4);
      // Pulled towards the eye so that the tail on a face is not lost in it.
      parts(() => new THREE.MeshLambertMaterial({ color: colour, emissive: colour, emissiveIntensity: 0.35, transparent: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }), 5);
      shafts.push({ id: shown.id, tail: tail.toArray().map(rounded), tip: tip.toArray().map(rounded) });

      // Only the head and the end of the shaft take the pointer, so that the face under the tail stays pickable.
      const from = Math.max(0, shaft - HANDLE_GRIP_PX * px);
      const reach = shaft - from + headLength;
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(8 * px, 8 * px, reach, 8), new THREE.ShaderMaterial({ ...pickShader, depthTest: false }));
      grip.position.copy(tail).addScaledVector(along, from + reach / 2);
      grip.quaternion.copy(turned);
      grip.geometry.setAttribute("pickColour", pickColours(grip.geometry.getAttribute("position").count, { kind: "handle", id: shown.id }));
      grip.renderOrder = 5;
      this.pickArrow.add(grip);
    }
    // For automation: where each linear handle starts and where its shaft ends, in model units.
    this.host.dataset.handleShafts = JSON.stringify(shafts);
    // And where each manipulator arrow stands and which way it points.
    this.host.dataset.handleArrows = JSON.stringify(manipulators);
    this.dirty = true;
  }

  private rebuildHighlights(): void {
    disposeChildren(this.highlights);
    const colours = theme().graphics;
    const movedGroups = new Map<number, THREE.Group>();
    const movedGroup = (body: number) => {
      let group = movedGroups.get(body);
      if (!group) movedGroups.set(body, (group = this.movedBodyGroup(body, this.highlights)));
      return group;
    };
    // Faces and edges are drawn as one object per group and role: a body of a facet file has hundreds of thousands of them.
    const batches = new Map<THREE.Object3D, Map<Highlight["role"], { faces: Range[]; edges: Float32Array[] }>>();
    const batch = (into: THREE.Object3D, role: Highlight["role"]) => {
      let roles = batches.get(into);
      if (!roles) batches.set(into, (roles = new Map()));
      let found = roles.get(role);
      if (!found) roles.set(role, (found = { faces: [], edges: [] }));
      return found;
    };
    // The sides of a join take the hues of the X and Z axes, red and blue in every theme.
    const look = (role: Highlight["role"]) => ({ colour: hex(role === "selection" ? colours.selection : role === "preselection" ? colours.preselection : role === "source" || role === "problem" ? colours.axisX : colours.axisZ), opacity: role === "preselection" ? 0.4 : 0.85 });
    for (const { pick, role } of this.highlighted) {
      const { colour, opacity } = look(role);
      const body = pick.kind === "face" ? this.movedIds.faces.get(pick.id) : pick.kind === "edge" ? this.movedIds.edges.get(pick.id) : undefined;
      const into = body === undefined ? this.highlights : movedGroup(body);
      const lines = (positions: Float32Array) => {
        const object = fatLines(positions, this.lineMaterial({ color: colour, linewidth: 3, depthTest: false }));
        object.renderOrder = 1;
        into.add(object);
      };
      if (pick.kind === "face") {
        const range = this.faceRanges.get(pick.id);
        if (range && this.faceGeometry) batch(into, role).faces.push(range);
      } else if (pick.kind === "edge") {
        const polyline = this.edgePolylines.get(pick.id) ?? this.wirePolylines.get(pick.id);
        if (polyline && polyline.length >= 6) batch(into, role).edges.push(polyline);
      } else if (pick.kind === "sketch") {
        const segments = this.sketchSegments.get(pick.id);
        if (segments) lines(segments);
        const points = this.sketchPoints.get(pick.id);
        if (points) this.highlights.add(plusPoints(points, colour, 3));
      } else if (pick.kind === "curve") {
        const curve = this.curveSegments.get(pick.id);
        if (curve) lines(curve.segments);
      } else if (pick.kind === "vertex") {
        const at = this.points.get(pick.id);
        if (!at) continue;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(at), 3));
        const point = new THREE.Points(geometry, new THREE.PointsMaterial({ color: colour, size: 9, sizeAttenuation: false, depthTest: false }));
        point.renderOrder = 2;
        this.highlights.add(point);
      } else if (pick.kind === "axis") {
        const object = this.allDatumObjects().find((candidate) => candidate.kind === "axis" && candidate.id === pick.id);
        const system = this.allDatumSystems().find((candidate) => candidate.axes.includes(pick.id));
        const wcsAxis = this.wcs && pick.id >= FIRST_WCS_AXIS && pick.id < FIRST_WCS_AXIS + 3 ? [this.wcs.frame.x, this.wcs.frame.y, this.wcs.frame.normal][pick.id - FIRST_WCS_AXIS]! : null;
        const from = (origin: Vec3, along: Vec3, pixels: number) => [vec(origin), vec(origin).addScaledVector(vec(along).normalize(), pixels * this.unitsPerPixelAt(vec(origin)))];
        const ends =
          object?.kind === "axis" ? this.axisEnds(object)
          : system ? from(system.origin, [system.x, system.y, system.z][system.axes.indexOf(pick.id)]!, system.display.size)
          : pick.id <= 3 ? from([0, 0, 0], DATUM_AXES[pick.id - 1]!, (this.absoluteDisplay ?? CSYS_DISPLAY).size)
          : wcsAxis ? from(this.wcs!.frame.origin, wcsAxis, WCS_PIXELS)
          : null;
        if (ends) lines(new Float32Array([...ends[0]!.toArray(), ...ends[1]!.toArray()]));
      } else if (pick.kind === "datum") {
        const name = DATUM_NAMES[pick.id - 1];
        const object = this.allDatumObjects().find((candidate) => candidate.kind === "plane" && candidate.id === pick.id);
        const system = this.allDatumSystems().find((candidate) => candidate.planes.includes(pick.id));
        const corners =
          name ? systemPlaneCorners(ABSOLUTE_SYSTEM, pick.id - 1, CSYS_PLANE_SIDE * (this.absoluteDisplay ?? CSYS_DISPLAY).size * this.unitsPerPixelAt(new THREE.Vector3()))
          : system ? systemPlaneCorners(system, system.planes.indexOf(pick.id), CSYS_PLANE_SIDE * system.display.size * this.unitsPerPixelAt(vec(system.origin)))
          : object?.kind === "plane" ? this.planeCorners(object)
          : null;
        if (!corners) continue;
        const quad = new THREE.BufferGeometry().setFromPoints(corners);
        quad.setIndex([0, 1, 2, 0, 2, 3]);
        this.highlights.add(new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: opacity * 0.5, side: THREE.DoubleSide, depthWrite: false })));
        const outline = new Float32Array(corners.flatMap((corner, k) => [...corner.toArray(), ...corners[(k + 1) % 4]!.toArray()]));
        lines(outline);
      }
    }
    for (const [into, roles] of batches) {
      for (const [role, { faces, edges }] of roles) {
        const { colour, opacity } = look(role);
        const side = role === "source" || role === "target" || role === "problem";
        if (faces.length > 0 && this.faceGeometry) {
          const geometry = faces.length === 1 ? borrows(shareAttributes(this.faceGeometry, faces[0]!), ["position", "index"]) : this.mergedFaces(faces);
          // The sides of a join lie between two bodies, hidden by both: they show through, the source over the target.
          const highlight = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false, depthTest: !side }));
          // After a translucent preview drawn as a tool, which would otherwise wash the colour out.
          highlight.renderOrder = role === "source" || role === "problem" ? 5 : side ? 4 : 3;
          into.add(highlight);
        }
        if (edges.length > 0) {
          const segments = new Float32Array(edges.reduce((sum, polyline) => sum + (polyline.length / 3 - 1) * 6, 0));
          let at = 0;
          for (const polyline of edges) {
            for (let i = 0; i + 5 < polyline.length; i += 3, at += 6) segments.set(polyline.subarray(i, i + 6), at);
          }
          const object = fatLines(segments, this.lineMaterial({ color: colour, linewidth: 3, depthTest: false }));
          object.renderOrder = 1;
          into.add(object);
        }
      }
    }
    // For automation: where the highlights of faces and edges are drawn, in model units.
    const drawn = new THREE.Box3();
    this.highlights.updateMatrixWorld(true);
    const point = new THREE.Vector3();
    this.highlights.traverse((object) => {
      const geometry = (object as Partial<THREE.Mesh>).geometry;
      if (!geometry || object.children.length > 0) return;
      const index = geometry.getIndex();
      // A highlighted face shares the vertices of the whole mesh and draws a range of its indices.
      if (!index || geometry instanceof THREE.InstancedBufferGeometry) return void drawn.union(new THREE.Box3().setFromObject(object));
      const position = geometry.getAttribute("position");
      const end = Math.min(index.count, geometry.drawRange.start + geometry.drawRange.count);
      for (let k = geometry.drawRange.start; k < end; k++) drawn.expandByPoint(point.fromBufferAttribute(position, index.getX(k)).applyMatrix4(object.matrixWorld));
    });
    this.host.dataset.highlightBounds = drawn.isEmpty() ? "" : [...drawn.min.toArray(), ...drawn.max.toArray()].map((value) => Math.round(value * 1000) / 1000 + 0).join(",");
    this.dirty = true;
  }

  /** The index ranges of several faces drawn as one geometry, on the vertices of the whole mesh. */
  private mergedFaces(faces: Range[]): THREE.BufferGeometry {
    const source = this.faceGeometry!;
    const from = source.getIndex()!;
    const index = new Uint32Array(faces.reduce((sum, range) => sum + range.count, 0));
    let at = 0;
    for (const range of faces) {
      index.set((from.array as Uint32Array | Uint16Array).subarray(range.first, range.first + range.count), at);
      at += range.count;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", source.getAttribute("position"));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    return borrows(geometry, ["position"]);
  }

  private nothingShown(): boolean {
    return !this.focus && this.bounds.isEmpty() && this.componentBounds.isEmpty() && this.wireBounds.isEmpty() && this.sketchSegments.size === 0;
  }

  private contentSphere(): THREE.Sphere {
    const box = this.focus ? new THREE.Box3() : this.bounds.clone().union(this.componentBounds).union(this.wireBounds);
    for (const segments of this.focus ? [this.focus] : this.sketchSegments.values()) {
      for (let i = 0; i < segments.length; i += 3) box.expandByPoint(new THREE.Vector3(segments[i], segments[i + 1], segments[i + 2]));
    }
    // The extent of datums is framed only when nothing else is shown: it follows the zoom of each view, so with it Fit lands differently in every view of a layout. Where each datum of the part stands is framed always, so that one placed beside the part is not left at the edge.
    const datumsOnly = box.isEmpty() && !this.focus;
    if (datumsOnly) box.union(this.datumBounds).union(this.componentDatumBounds);
    else if (!this.focus) box.union(this.datumAnchors);
    if (box.isEmpty()) return new THREE.Sphere(new THREE.Vector3(), MIN_SCENE_RADIUS);
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    // Datums alone, a fresh part's DCS (0) a mere point among them, are framed as an empty part: on the scale a part is sketched at.
    sphere.radius = Math.max(sphere.radius, datumsOnly ? MIN_SCENE_RADIUS : 5);
    return sphere;
  }

  // --- camera ----------------------------------------------------------------------

  /** The shape of a frame drawn off screen in another shape than the window, for the length of the drawing. */
  private aspect: number | null = null;

  private applyCamera(): void {
    const aspect = this.aspect ?? this.host.clientWidth / Math.max(this.host.clientHeight, 1);
    const reach = Math.max(this.contentSphere().radius * 4, this.half * 4, this.centre.length() * 2, MIN_SCENE_RADIUS * 10);
    const distance = this.eye();
    if (this.camera instanceof THREE.PerspectiveCamera) {
      // The near plane is a fraction of the eye distance: a fixed one would cut a part seen close up or waste depth on a far one.
      this.camera.aspect = aspect;
      this.camera.near = distance! / 100;
      this.camera.far = distance! + 2 * reach;
    } else {
      this.camera.left = -this.half * aspect;
      this.camera.right = this.half * aspect;
      this.camera.top = this.half;
      this.camera.bottom = -this.half;
      this.camera.near = 0;
      this.camera.far = 2 * reach;
    }
    this.camera.quaternion.copy(this.orientation);
    this.camera.position.copy(this.centre).add(new THREE.Vector3(0, 0, distance ?? reach).applyQuaternion(this.orientation));
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
    this.placeReference();
    const pixel = this.scaleToScreen();
    // Highlights of datum axes and planes are drawn in the model at the size the datums have on screen.
    if ((pixel !== this.lastPixel || this.eye() !== null) && this.highlighted.some(({ pick }) => pick.kind === "axis" || pick.kind === "datum")) this.rebuildHighlights();
    this.lastPixel = pixel;
    if (this.arrows.length > 0 || this.markers.length > 0) this.rebuildArrow();
    this.dirty = true;
    for (const listener of this.viewListeners) listener();
  }

  /** The point of the plane through the view centre, facing the viewer, under a pixel. */
  private screenToWorld(x: number, y: number): THREE.Vector3 {
    const unitsPerPixel = this.unitsPerPixel();
    const local = new THREE.Vector3((x - this.host.clientWidth / 2) * unitsPerPixel, (this.host.clientHeight / 2 - y) * unitsPerPixel, 0);
    return local.applyQuaternion(this.orientation).add(this.centre);
  }

  /** The point of a face of the part under a pixel, or of a component; null where none is. */
  modelPointAt(x: number, y: number): Vec3 | null {
    const { point: origin, direction } = this.sightLine(x, y);
    const back = this.eye() ?? this.camera.far;
    const raycaster = new THREE.Raycaster(origin.clone().addScaledVector(direction, -back), direction, 0, back + this.camera.far);
    const hit = raycaster.intersectObjects(this.faceMeshes).find((each) => this.kept(each.point))?.point;
    return hit ? (hit.toArray() as Vec3) : this.componentPointAt(x, y);
  }

  /** The id of the face of the part under a pixel, whatever the selection filter lets be picked; null where none is. */
  modelFaceAt(x: number, y: number): number | null {
    const { point: origin, direction } = this.sightLine(x, y);
    const back = this.eye() ?? this.camera.far;
    const raycaster = new THREE.Raycaster(origin.clone().addScaledVector(direction, -back), direction, 0, back + this.camera.far);
    const hit = raycaster.intersectObjects(this.faceMeshes).find((each) => this.kept(each.point));
    if (hit?.faceIndex === undefined || hit.faceIndex === null) return null;
    // The meshes share the index of the whole part, so a triangle's place in it tells its face.
    const at = hit.faceIndex * 3;
    for (const [id, run] of this.faceRanges) if (at >= run.first && at < run.first + run.count) return id;
    return null;
  }

  /** The frontmost point of a face under a pixel, of the part or of a component, with the normal of the face there facing the viewer. */
  surfacePointAt(x: number, y: number): { at: Vec3; normal: Vec3 } | null {
    const { point: origin, direction } = this.sightLine(x, y);
    const back = this.eye() ?? this.camera.far;
    this.pickComponents.updateMatrixWorld(true);
    const solids = [...this.faceMeshes, ...this.pickComponents.children.filter((object) => (object as THREE.Mesh).isMesh)];
    const raycaster = new THREE.Raycaster(origin.clone().addScaledVector(direction, -back), direction, 0, back + this.camera.far);
    const hit = raycaster.intersectObjects(solids, false).find((each) => this.kept(each.point));
    if (!hit?.face) return null;
    const normal = hit.face.normal.clone().transformDirection(hitMatrix(hit));
    if (normal.dot(direction) > 0) normal.negate();
    return { at: hit.point.toArray() as Vec3, normal: normal.toArray() as Vec3 };
  }

  /**
   * The point of a component under a pixel, in the coordinates of the assembly; null where none is.
   * With `on` a face, the point where the line of sight crosses that face, even behind others; any
   * other entity takes the frontmost point.
   */
  componentPointAt(x: number, y: number, on?: Pick): Vec3 | null {
    const { point: origin, direction } = this.sightLine(x, y);
    const back = this.eye() ?? this.camera.far;
    this.pickComponents.updateMatrixWorld(true);
    const solids = this.pickComponents.children.filter((object) => (object as THREE.Mesh).isMesh);
    const raycaster = new THREE.Raycaster(origin.clone().addScaledVector(direction, -back), direction, 0, back + this.camera.far);
    const hits = raycaster.intersectObjects(solids, false).filter((each) => this.kept(each.point));
    const onFace = (hit: THREE.Intersection) => {
      const drawn = hit.object as THREE.Mesh;
      const local = drawn.geometry.getAttribute("pickLocal")?.array;
      const base = hitValue(this.batches.values(), hit);
      const vertex = hit.face?.a;
      if (!local || base === undefined || vertex === undefined) return false;
      return samePick(decodePick(base + local[vertex]!), on!);
    };
    const hit = on?.kind === "face" ? (hits.find(onFace) ?? hits[0]) : hits[0];
    return hit?.point.toArray() ?? null;
  }

  /** The first point of a shaded face, of the part or of a component, under a pixel; null where none is. */
  private surfaceAt(x: number, y: number): THREE.Vector3 | null {
    const { point: origin, direction } = this.sightLine(x, y);
    const reach = this.camera.far;
    // In perspective the sight line starts at the eye: what lies behind it is not seen.
    const back = this.eye() ?? reach;
    return surfacePivot([...this.faceMeshes, ...this.components.children], origin.clone().addScaledVector(direction, -back), direction, back + reach, this.clipPlaneObjects, Boolean(this.clipping?.cap.show) && styleTraits(this.style).shaded);
  }

  /** Set Rotation Reference, or clear it with null; it lasts as long as this view. */
  setRotationReference(point: Vec3 | null): void {
    this.reference = point ? new THREE.Vector3(...point) : null;
    this.placeReference();
    this.dirty = true;
  }

  get rotationReference(): Vec3 | null {
    return (this.reference?.toArray() as Vec3 | undefined) ?? null;
  }

  private placeReference(): void {
    if (!this.reference) {
      this.referenceMarker.style.display = "none";
      delete this.host.dataset.rotationReference;
      return;
    }
    const screen = this.project(this.reference.toArray() as Vec3);
    Object.assign(this.referenceMarker.style, { left: `${screen[0]}px`, top: `${screen[1]}px`, display: "block" });
    this.host.dataset.rotationReference = JSON.stringify({ at: this.reference.toArray(), screen });
  }

  /** Publishes the rotation point and where it is on screen, for automation. */
  private publishPivot(pivot: THREE.Vector3 | null): void {
    if (!pivot) {
      delete this.host.dataset.rotationPivot;
      return;
    }
    this.host.dataset.rotationPivot = JSON.stringify({ at: pivot.toArray(), screen: this.project(pivot.toArray() as Vec3) });
  }

  private lockedAxis: THREE.Vector3 | null = null;

  /** Rotation turns about this axis of the absolute system alone, whatever way the pointer goes; null frees it. */
  lockRotationAbout(axis: Vec3 | null): void {
    this.lockedAxis = axis ? new THREE.Vector3(...axis).normalize() : null;
    if (axis) this.host.dataset.rotationLock = axis.join(",");
    else delete this.host.dataset.rotationLock;
  }

  private rotate(drag: ViewDrag, dx: number, dy: number): void {
    const speed = 0.008;
    const turn = new THREE.Quaternion();
    if (this.lockedAxis) turn.setFromAxisAngle(this.lockedAxis.clone().applyQuaternion(this.orientation.clone().invert()), (Math.abs(dx) >= Math.abs(dy) ? dx : dy) * speed);
    else if (drag.axis === "x") turn.setFromAxisAngle(new THREE.Vector3(1, 0, 0), dy * speed);
    else if (drag.axis === "y") turn.setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx * speed);
    else if (drag.axis === "z") turn.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -dx * speed);
    else turn.setFromEuler(new THREE.Euler(dy * speed, dx * speed, 0, "XYZ"));
    const turned = orbitAbout(this.centre, this.orientation, turn, drag.pivot);
    this.centre.copy(turned.centre);
    this.orientation.copy(turned.orientation);
    if (this.host.dataset.rotationPivot) this.publishPivot(drag.pivot);
  }

  private zoomAbout(x: number, y: number, factor: number): void {
    const before = this.screenToWorld(x, y);
    this.half = Math.min(Math.max(this.half * factor, 0.01), 1e6);
    this.centre.add(before.sub(this.screenToWorld(x, y)));
  }

  private renderPickWindow(x: number, y: number): void {
    const { clientWidth: width, clientHeight: height } = this.host;
    const half = (PICK_WINDOW - 1) / 2;
    // Only the few pixels around the cursor are rendered, into an off-screen
    // target the size of the pick window.
    this.camera.setViewOffset(width, height, x - half, y - half, PICK_WINDOW, PICK_WINDOW);
    this.renderer.setRenderTarget(this.pickTarget);
    this.renderer.clippingPlanes = this.clipPlaneObjects;
    // A datum plane is designated only where nothing else is, whether it lies in front or behind:
    // the datums are drawn first, among themselves, then everything else over them from a fresh depth.
    const others = [this.pickBody, this.pickWire, this.pickSketches, this.pickSketchPoints, this.pickPoints, this.pickArrow];
    const datums = this.datumsShown;
    // A filter that takes datums alone, as the Type Filter Datum does, lets them be designated behind a solid too.
    const datumsOnly = this.filter !== undefined && [...this.filter].every((kind) => kind === "datum" || kind === "axis" || kind === "handle");
    // An axis the filter refuses would hide the outline of a plane lying along it, as a plane seen edge-on does.
    const refusedGrips: THREE.Object3D[] = [];
    if (datums && this.filter && !this.filter.has("axis"))
      this.pickDatums.traverse((object) => {
        if (object.userData.axisGrip && object.visible) refusedGrips.push(object);
      });
    for (const grip of refusedGrips) grip.visible = false;
    for (const group of others) group.visible = false;
    this.pickComponents.visible = !datumsOnly;
    this.pickDatums.visible = datums;
    this.renderer.render(this.pickScene, this.camera);
    this.renderer.autoClear = false;
    this.renderer.clearDepth();
    for (const group of others) group.visible = !datumsOnly || group === this.pickArrow;
    // A grip the filter refuses would otherwise hide the face behind it.
    this.pickSketchPoints.visible &&= !this.filter || this.filter.has("sketch");
    this.pickComponents.visible = !datumsOnly;
    this.pickDatums.visible = false;
    this.renderer.render(this.pickScene, this.camera);
    // Coordinate systems are drawn in front of the geometry, so their axes and the outlines of their planes
    // are designated in front of it, unless the filter takes neither planes nor axes, when they would hide
    // what it takes. The inside of a plane comes first only when the filter takes planes and no faces:
    // otherwise the three squares at an origin lying on a corner of the part would hide its faces there.
    const fronts = new Set<THREE.Object3D>(this.screenSized.filter((group) => group.parent === this.pickDatums));
    if (datums && fronts.size > 0 && (!this.filter || this.filter.has("datum") || this.filter.has("axis"))) {
      for (const group of others) group.visible = false;
      this.pickComponents.visible = false;
      this.pickDatums.visible = true;
      const shown = this.pickDatums.children.map((child) => child.visible);
      for (const child of this.pickDatums.children) child.visible &&= fronts.has(child);
      const filled = this.filter !== undefined && this.filter.has("datum") && !this.filter.has("face");
      if (!filled) for (const fill of this.planeFills) fill.visible = false;
      this.renderer.clearDepth();
      this.renderer.render(this.pickScene, this.camera);
      for (const fill of this.planeFills) fill.visible = true;
      this.pickDatums.children.forEach((child, k) => (child.visible = shown[k]!));
      this.pickDatums.visible = false;
    }
    this.pickComponents.visible = true;
    for (const group of others) group.visible = true;
    this.renderer.autoClear = true;
    this.pickDatums.visible = datums;
    this.renderer.readRenderTargetPixels(this.pickTarget, 0, 0, PICK_WINDOW, PICK_WINDOW, this.pickPixels);
    for (const grip of refusedGrips) grip.visible = true;
    this.renderer.setRenderTarget(null);
    this.camera.clearViewOffset();
  }

  /**
   * The hover's handlers ask for the candidates at the pixel just picked (snap points, QuickPick):
   * while one hover is dispatched, the pick window drawn for it is read again instead of drawn again.
   */
  private hovering = false;
  private hoverWindow: { x: number; y: number; filter: ReadonlySet<PickKind> | undefined; grips: Pick[] | null } | null = null;

  private pickWindow(x: number, y: number): void {
    const kept = this.hoverWindow;
    if (this.hovering && kept && kept.x === x && kept.y === y && kept.filter === this.filter) return;
    this.renderPickWindow(x, y);
    this.hoverWindow = this.hovering ? { x, y, filter: this.filter, grips: null } : null;
  }

  private dispatchHover(pointer: PointerInfo): { pickMs: number } {
    const start = performance.now();
    this.hovering = true;
    try {
      const under = this.pickAt(pointer.x, pointer.y);
      const pickMs = performance.now() - start;
      const hovered = this.labelAt(pointer.x, pointer.y) ?? (under?.kind === "handle" && under.id < FIRST_MARKER ? under.id : null);
      if (hovered !== this.hoveredHandle) {
        this.hoveredHandle = hovered;
        this.host.dataset.hoveredHandle = hovered === null ? "" : String(hovered);
        this.rebuildArrow();
      }
      this.callbacks.onHover(under, pointer);
      return { pickMs };
    } finally {
      this.hovering = false;
      this.hoverWindow = null;
    }
  }

  /** For the bench: `count` hovers on a 5 by 5 pixel square about a point (the window's centre by default), dispatched as a frame does, timed in JS with the share of the pick window. */
  probeHover(count: number, x = Math.round(this.host.clientWidth / 2), y = Math.round(this.host.clientHeight / 2)): { moves: number; meanMs: number; maxMs: number; pickMs: number } {
    let total = 0;
    let pick = 0;
    let max = 0;
    for (let k = 0; k < count; k++) {
      const start = performance.now();
      const { pickMs } = this.dispatchHover({ x: x + (k % 5) - 2, y: y + (Math.floor(k / 5) % 5) - 2, button: 0, shift: false, ctrl: false, alt: false });
      const spent = performance.now() - start;
      total += spent;
      pick += pickMs;
      max = Math.max(max, spent);
    }
    const moves = Math.max(count, 1);
    return { moves: count, meanMs: total / moves, maxMs: max, pickMs: pick / moves };
  }

  private pickAt(x: number, y: number): Pick | null {
    this.pickWindow(x, y);
    const arrow = resolvePick(this.pickPixels, PICK_WINDOW, new Set<PickKind>(["handle"]));
    if (arrow) return arrow;
    const pick = resolvePick(this.pickPixels, PICK_WINDOW, this.internalFilter(), this.curvesFirst);
    return pick && this.external(pick);
  }

  private readonly frame = (): void => {
    if (this.disposed || this.tracingImage) return;
    this.stepAnimation();
    this.stepMotion();
    // Preselection would start the samples again at every move of the mouse over a component.
    if (this.rayTrace) this.pendingPointer = null;
    if (this.pendingPointer) {
      const pointer = this.pendingPointer;
      this.pendingPointer = null;
      this.dispatchHover(pointer);
    }
    if (this.rayTrace) return this.stepRayTrace(this.rayTrace);
    if (!this.dirty) return;
    this.dirty = false;
    this.draw();
  };

  /** Draws the scene; returns the ms spent preparing it (labels, annotations, studio) and in `render`. */
  private draw(): { prepareMs: number; renderMs: number } {
    const start = performance.now();
    this.placeHandleLabels();
    this.orientPmi();
    this.prepareStudio();
    const prepared = performance.now();
    this.renderer.clippingPlanes = this.clipPlaneObjects;
    this.renderer.render(this.scene, this.camera);
    this.drawCalls = this.renderer.info.render.calls;
    this.triangles = this.renderer.info.render.triangles;
    if (this.clipping) {
      this.renderer.clippingPlanes = [];
      this.renderer.autoClear = false;
      this.renderer.render(this.capScene, this.camera);
      this.renderer.autoClear = true;
      this.drawCalls += this.renderer.info.render.calls;
      this.triangles += this.renderer.info.render.triangles;
    }
    this.bodyViews.render(this.renderer, this.camera);
    return { prepareMs: prepared - start, renderMs: performance.now() - prepared };
  }

  /** For the bench: draws `count` frames back to back and times them in JS; software rendering gives counts, not the frame rate of a GPU. */
  probeFrames(count: number): { frames: number; meanMs: number; maxMs: number; prepareMs: number; renderMs: number; drawCalls: number; triangles: number } {
    let prepare = 0;
    let render = 0;
    let max = 0;
    for (let k = 0; k < count; k++) {
      const { prepareMs, renderMs } = this.draw();
      prepare += prepareMs;
      render += renderMs;
      max = Math.max(max, prepareMs + renderMs);
    }
    const frames = Math.max(count, 1);
    return { frames: count, meanMs: (prepare + render) / frames, maxMs: max, prepareMs: prepare / frames, renderMs: render / frames, drawCalls: this.drawCalls, triangles: this.triangles };
  }

  private drawCalls = 0;
  private triangles = 0;
  private componentsTime = 0;
  private batchesMade = 0;

  /** For the bench: objects under the drawn and pick scenes, draw calls of the last frame and of the components in view, the time of the last `setComponents` in ms and the batches it made, and the triangles of the part's own solid. */
  stats(): { objects: number; drawCalls: number; componentDrawCalls: number; componentsMs: number; batchesMade: number; bodyTriangles: number } {
    let objects = 0;
    for (const scene of [this.scene, this.pickScene, this.capScene]) scene.traverse(() => objects++);
    return { objects, drawCalls: this.drawCalls, componentDrawCalls: drawCallsUnder(this.components, this.camera), componentsMs: this.componentsTime, batchesMade: this.batchesMade, bodyTriangles: (this.mesh?.indices.length ?? 0) / 3 };
  }

  /** The graphics window drawn at another size, off screen: the view is put back before the browser paints. */
  captureImage(options: ImageOptions, progress?: (samples: number) => boolean): Promise<Blob> {
    const window = this.windowSize();
    if (!window) return Promise.reject(new Error("The graphics window is not shown"));
    const limit = Math.min(IMAGE_LIMIT, this.renderer.capabilities.maxTextureSize);
    const size = imageSize(window, options, limit);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    if (options.samples !== undefined) return this.rayTraceImage(canvas, options, { ...options, samples: options.samples }, progress);
    // A frame of its own shape: the camera takes it for the drawing, so the view is framed, not stretched.
    if (options.size === "frame") this.aspect = size.width / size.height;
    try {
      this.drawOffscreen(canvas.getContext("2d")!, size, supersample(size, options.smooth, limit), options);
    } finally {
      this.aspect = null;
      this.applyCamera();
    }
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The image could not be encoded"))), IMAGE_TYPES[options.format].mime, 0.92));
  }

  /** The ray traced image of the window as gathered so far, nothing traced again; null before a first image. */
  rayTracedImage(): Promise<Blob> | null {
    const tracer = this.rayTrace;
    if (!tracer?.shown) return null;
    const source = this.renderer.domElement;
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [source.width, source.height];
    // Copied in the task that drew it: the drawing buffer is not kept past the frame.
    tracer.present();
    canvas.getContext("2d")!.drawImage(source, 0, 0);
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The image could not be encoded"))), "image/png"));
  }

  /**
   * What is shown as a square PNG of `side` pixels for the thumbnail of a file: isometric whatever the
   * window's view, framed on everything displayed, on white, without datums or highlights. The window
   * is left as it was; null when nothing is shown.
   */
  async captureThumbnail(side: number): Promise<Uint8Array | null> {
    if (!this.windowSize() || this.nothingShown()) return null;
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const kept = this.saveView();
    const keptHighlights = this.highlights.visible;
    const sphere = this.contentSphere();
    this.centre.copy(sphere.center);
    this.half = sphere.radius * 1.2;
    this.orientation.copy(orientationOf(VIEW_ORIENTATIONS.isometric));
    this.aspect = 1;
    this.highlights.visible = false;
    try {
      this.drawOffscreen(canvas.getContext("2d")!, { width: side, height: side }, 2, { background: "white", datums: false });
    } finally {
      this.highlights.visible = keptHighlights;
      this.aspect = null;
      this.centre.copy(kept.centre);
      this.orientation.copy(kept.orientation);
      this.half = kept.half;
      this.applyCamera();
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  }

  /**
   * The image ray traced off screen to `traced`, `progress` told after each sample and stopping
   * the rendering when it returns false.
   */
  private async rayTraceImage(canvas: HTMLCanvasElement, options: ImageOptions, samples: Traced, progress?: (samples: number) => boolean): Promise<Blob> {
    const context = canvas.getContext("2d")!;
    const aspect = options.size === "frame" ? canvas.width / canvas.height : null;
    const done = await this.traceOffscreen(context, options.background, 1, samples, () => this.tracedView(aspect), (_, count) => !progress || progress(count), async () => true);
    if (!done) throw new Error("The image was cancelled");
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The image could not be encoded"))), IMAGE_TYPES[options.format].mime, 0.92));
  }

  /** The camera and the scene around it for the view as it is now, framed to `aspect` when given. */
  private tracedView(aspect: number | null): { camera: THREE.Camera; around: TraceScene } {
    this.aspect = aspect;
    try {
      this.applyCamera();
      // The tracer keeps the camera it is given: the window's own may move under the mouse meanwhile.
      return { camera: this.camera.clone(), around: { ...this.traceScene(), frame: { centre: this.centre.clone(), orientation: this.orientation.clone() } } };
    } finally {
      this.aspect = null;
    }
  }

  /**
   * Frames ray traced off screen at the size of `context` to `traced` each: `view` places frame
   * `index` and gives its camera, `progress` hears the samples of each and `frame` takes it drawn,
   * either returning false to stop. The window is put back afterwards, its samples starting again.
   * True when every frame was handed on.
   */
  private async traceOffscreen(context: CanvasRenderingContext2D, background: ImageOptions["background"], frames: number, traced: Traced, view: (index: number) => { camera: THREE.Camera; around: TraceScene }, progress: (index: number, samples: number) => boolean, frame: (index: number) => Promise<boolean>): Promise<boolean> {
    if (this.style !== "studio") throw new Error("Ray tracing renders the Studio style only");
    const problem = this.rayTraceProblem();
    if (problem) throw new Error(problem);
    const tracer = this.rayTrace ?? (await this.loadRayTracer());
    const own = tracer !== this.rayTrace;
    const size = { width: context.canvas.width, height: context.canvas.height };
    const window = this.windowSize();
    const keptRatio = this.renderer.getPixelRatio();
    this.tracingImage = true;
    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(size.width, size.height, false);
      this.backdropShown = background === "current";
      // The frames are traced at their own size and quality: the window's render scale is for the speed of the live view.
      const finish = traceFinish(traced.quality, traced, this.rayTraceSettings);
      tracer.configure(finish);
      const steps: FrameTracer = {
        start: (index) => {
          const { camera, around } = view(index);
          this.prepareStudio(this.backdropShown);
          this.scene.updateMatrixWorld();
          tracer.forget();
          tracer.follow(this.traceContent(), camera, around);
        },
        get samples() {
          return tracer.samples;
        },
        sample: () => {
          if (this.renderer.getContext().isContextLost()) throw new Error("Graphics context lost");
          tracer.sample(false);
        },
        finish: (index) => {
          this.paintBackground(context, size, background);
          tracer.present();
          context.drawImage(this.renderer.domElement, 0, 0, size.width, size.height);
          return frame(index);
        },
        converged: (noise, ratio) => tracer.converged(noise, ratio),
      };
      return await traceFrames(frames, finish, steps, progress);
    } finally {
      this.backdropShown = true;
      this.aspect = null;
      this.renderer.setPixelRatio(keptRatio);
      if (window) this.renderer.setSize(window.width, window.height, false);
      this.applyCamera();
      this.tracingImage = false;
      if (own) tracer.dispose();
      else {
        tracer.configure(this.rayTraceSettings);
        tracer.forget();
      }
    }
  }

  /**
   * Turntable: frame after frame of the view turning a whole turn about the screen's vertical, a
   * principal axis of the part or a specified vector, through the centre of what is shown, each drawn off screen at `size` and handed to `frame`
   * once the window has its own view back, so nothing moves on screen. `frame` returns false to stop.
   * With `samples`, each frame is ray traced to them, `sampled` hearing each and stopping on false.
   */
  async renderTurntable(options: MovieFrames & { axis: TurntableAxis; vector: Vec3 | null; direction: TurntableDirection }, frame: (canvas: HTMLCanvasElement, index: number) => Promise<boolean>, sampled: (samples: number) => boolean = () => true): Promise<void> {
    if (!this.windowSize()) throw new Error("The graphics window is not shown");
    const { size } = options;
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d")!;
    const start = this.saveView();
    const pivot = this.contentSphere().center.clone();
    const fixed = turntableAxisVector(options.axis, options.vector);
    if (options.axis !== "screen" && !fixed) throw new Error("Specify a vector");
    const axis = fixed ? new THREE.Vector3(...fixed).applyQuaternion(start.orientation.clone().invert()) : new THREE.Vector3(0, 1, 0);
    const turn = (index: number) => {
      const turned = orbitAbout(start.centre, start.orientation, new THREE.Quaternion().setFromAxisAngle(axis, turntableAngle(index, options.frames, options.direction)), pivot);
      this.centre.copy(turned.centre);
      this.orientation.copy(turned.orientation);
    };
    const back = () => {
      this.aspect = null;
      this.centre.copy(start.centre);
      this.orientation.copy(start.orientation);
      this.applyCamera();
    };
    if (options.samples !== undefined) {
      const view = (index: number) => {
        turn(index);
        try {
          return this.tracedView(size.width / size.height);
        } finally {
          back();
        }
      };
      await this.traceOffscreen(context, options.background, options.frames, { ...options, samples: options.samples }, view, (_, done) => sampled(done), (index) => frame(canvas, index));
      return;
    }
    const factor = supersample(size, true, Math.min(IMAGE_LIMIT, this.renderer.capabilities.maxTextureSize));
    for (let index = 0; index < options.frames; index++) {
      turn(index);
      this.aspect = size.width / size.height;
      try {
        this.drawOffscreen(context, size, factor, { background: options.background, datums: options.datums });
      } finally {
        back();
      }
      if (!(await frame(canvas, index))) return;
    }
  }

  /**
   * The frames of a movie of what changes in the scene, the view held: `show` puts frame `index` in the
   * scene, which is drawn off screen at `size` and handed to `frame`; `frame` returns false to stop.
   * With `samples`, each frame is ray traced to them, `sampled` hearing each and stopping on false.
   */
  async renderFrames(options: MovieFrames, show: (index: number) => void, frame: (canvas: HTMLCanvasElement, index: number) => Promise<boolean>, sampled: (samples: number) => boolean = () => true): Promise<void> {
    if (!this.windowSize()) throw new Error("The graphics window is not shown");
    const { size } = options;
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d")!;
    if (options.samples !== undefined) {
      const view = (index: number) => {
        show(index);
        return this.tracedView(size.width / size.height);
      };
      await this.traceOffscreen(context, options.background, options.frames, { ...options, samples: options.samples }, view, (_, done) => sampled(done), (index) => frame(canvas, index));
      return;
    }
    const factor = supersample(size, true, Math.min(IMAGE_LIMIT, this.renderer.capabilities.maxTextureSize));
    for (let index = 0; index < options.frames; index++) {
      show(index);
      this.aspect = size.width / size.height;
      try {
        this.drawOffscreen(context, size, factor, { background: options.background, datums: options.datums });
      } finally {
        this.aspect = null;
        this.applyCamera();
      }
      if (!(await frame(canvas, index))) return;
    }
  }

  /** The view as it is on screen, on its background, drawn into `context` at its size: one frame of a recording. */
  drawLive(context: CanvasRenderingContext2D): void {
    const size = { width: context.canvas.width, height: context.canvas.height };
    this.paintBackground(context, size, "current");
    this.renderScene();
    context.drawImage(this.renderer.domElement, 0, 0, size.width, size.height);
    const window = this.windowSize();
    if (window) this.overlayPainter?.(context, size, window);
  }

  /** What frames drawn off screen and recordings carry over the scene, as the window shows it over its canvas. */
  setOverlayPainter(painter: OverlayPainter | null): void {
    this.overlayPainter = painter;
  }

  private overlayPainter: OverlayPainter | null = null;

  windowSize(): { width: number; height: number } | null {
    const window = { width: this.host.clientWidth, height: this.host.clientHeight };
    return window.width === 0 || window.height === 0 ? null : window;
  }

  private renderScene(): void {
    this.prepareStudio(this.backdropShown);
    this.renderer.clippingPlanes = this.clipPlaneObjects;
    this.renderer.render(this.scene, this.camera);
    if (this.clipping) {
      this.renderer.clippingPlanes = [];
      this.renderer.autoClear = false;
      this.renderer.render(this.capScene, this.camera);
      this.renderer.autoClear = true;
    }
  }

  private backdropShown = true;

  /** The colours of the window's background, top and bottom: the same twice when plain. */
  private windowColours(): { top: Rgb; bottom: Rgb } {
    const colours = theme().graphics;
    const plain = this.backgroundKind === "plain" || this.backgroundSettings.kind === "plain";
    const top = plain ? (this.backgroundKind === "plain" ? colours.sketchBackground : (this.backgroundSettings.plain ?? colours.backgroundBottom)) : (this.backgroundSettings.top ?? colours.backgroundTop);
    return { top, bottom: plain ? top : (this.backgroundSettings.bottom ?? colours.backgroundBottom) };
  }

  private paintBackground(context: CanvasRenderingContext2D, size: { width: number; height: number }, background: ImageOptions["background"]): void {
    context.clearRect(0, 0, size.width, size.height);
    if (background === "transparent") return;
    if (background === "white") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, size.width, size.height);
      return;
    }
    const { top, bottom } = this.windowColours();
    const fill = context.createLinearGradient(0, 0, 0, size.height);
    fill.addColorStop(0, `rgb(${top[0]}, ${top[1]}, ${top[2]})`);
    fill.addColorStop(1, `rgb(${bottom[0]}, ${bottom[1]}, ${bottom[2]})`);
    context.fillStyle = fill;
    context.fillRect(0, 0, size.width, size.height);
  }

  /** The scene rendered at `factor` times `size` and drawn into `context`; the canvas is back at the window's size on return. */
  private drawOffscreen(context: CanvasRenderingContext2D, size: { width: number; height: number }, factor: number, options: { background: ImageOptions["background"]; datums: boolean }): void {
    const window = this.windowSize()!;
    this.paintBackground(context, size, options.background);
    const keptRatio = this.renderer.getPixelRatio();
    const datums = this.datums.visible;
    // A white or transparent image asked for gets it, over the backdrop Studio draws behind the part.
    this.backdropShown = options.background === "current";
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(size.width * factor, size.height * factor, false);
    this.datums.visible = datums && options.datums;
    try {
      this.applyCamera();
      this.renderScene();
      context.imageSmoothingQuality = "high";
      context.drawImage(this.renderer.domElement, 0, 0, size.width, size.height);
      this.overlayPainter?.(context, size, window);
    } finally {
      this.datums.visible = datums;
      this.backdropShown = true;
      this.renderer.setPixelRatio(keptRatio);
      this.renderer.setSize(window.width, window.height, false);
      this.applyCamera();
    }
  }

  private readonly resize = (): void => {
    const { clientWidth, clientHeight } = this.host;
    if (clientWidth === 0 || clientHeight === 0) return;
    this.renderer.setSize(clientWidth, clientHeight);
    for (const material of this.lineMaterials) material.resolution.set(clientWidth, clientHeight);
    this.applyCamera();
  };

  // --- mouse -----------------------------------------------------------------------

  private pointer(event: MouseEvent): PointerInfo {
    return { x: event.offsetX, y: event.offsetY, button: event.button, shift: event.shiftKey, ctrl: event.ctrlKey || event.metaKey, alt: event.altKey };
  }

  private startViewDrag(kind: ViewDrag["kind"], event: PointerEvent): void {
    const { clientWidth, clientHeight } = this.host;
    const [u, v] = [event.offsetX / clientWidth, event.offsetY / clientHeight];
    let axis: ViewDrag["axis"] = "free";
    if (kind === "rotate" && !this.rotateMode) {
      if (v < EDGE_BAND) axis = "z";
      else if (v > 1 - EDGE_BAND) axis = "y";
      else if (u < EDGE_BAND || u > 1 - EDGE_BAND) axis = "x";
    }
    if (kind === "pan" || kind === "zoom" || (kind === "rotate" && !this.rotationLocked)) {
      this.rememberView();
      this.moveStarts = true;
    }
    this.animation = null;
    delete this.host.dataset.animating;
    this.drag = { kind, axis, pivot: (this.reference ?? this.centre).clone(), moved: false, x: event.offsetX, y: event.offsetY, startX: event.offsetX, startY: event.offsetY };
    clearTimeout(this.holdTimer);
    if (kind === "rotate" && axis === "free") {
      const [x, y] = [event.offsetX, event.offsetY];
      const showPivot = (pivot: THREE.Vector3) => {
        this.drag!.pivot = pivot;
        Object.assign(this.rotationMarker.style, { left: `${x}px`, top: `${y}px`, display: "block" });
        this.publishPivot(pivot);
      };
      // Over a face the point is taken at the press, as with a rotation point delay of zero; over the
      // background only a hold sets one, so that a quick drag there keeps turning about the view centre.
      const onFace = this.surfaceAt(x, y);
      if (onFace) showPivot(onFace);
      else {
        this.holdTimer = setTimeout(() => {
          if (!this.drag || this.drag.moved) return;
          showPivot(this.sightLine(x, y).point);
        }, ROTATION_POINT_DELAY_MS);
      }
    }
  }

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    // One turn of the wheel is many events: a pause of half a second ends the operation Restore undoes.
    if (event.timeStamp - this.lastWheelSaved > 500) {
      this.rememberView();
      this.moveStarts = true;
    }
    this.lastWheelSaved = event.timeStamp;
    this.animation = null;
    delete this.host.dataset.animating;
    const before = this.saveView();
    this.zoomAbout(event.offsetX, event.offsetY, Math.exp(this.wheelDirection * event.deltaY * 0.0015));
    this.applyCamera();
    this.navigated(before, false);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const radial = this.radial;
    if (radial) {
      const [dx, dy] = [event.offsetX - radial.x, event.offsetY - radial.y];
      if (radial.open) this.callbacks.onRadial({ phase: "move", dx, dy }, this.pointer(event));
      // Moving before the menu shows is the blind gesture: the menu is not waited for.
      else if (Math.hypot(dx, dy) > CLICK_TOLERANCE_PX) clearTimeout(radial.timer);
      return;
    }
    const drag = this.drag;
    if (drag) {
      // A button joining the middle one arrives as a move: the right one pans, the left one zooms.
      if (drag.kind !== "arrow" && drag.kind !== "rectangle" && drag.kind !== "zoomRectangle" && drag.kind !== "pmi" && drag.kind !== "component" && !this.rotateMode && (event.buttons & 4) !== 0 && (event.buttons & 3) !== 0) {
        drag.kind = (event.buttons & 2) !== 0 ? "pan" : "zoom";
        this.rotationMarker.style.display = "none";
        this.publishPivot(null);
      }
      const [dx, dy] = [event.offsetX - drag.x, event.offsetY - drag.y];
      if (!drag.moved && Math.hypot(event.offsetX - drag.startX, event.offsetY - drag.startY) <= CLICK_TOLERANCE_PX) return;
      drag.moved = true;
      [drag.x, drag.y] = [event.offsetX, event.offsetY];
      if (drag.kind === "pmi") {
        this.callbacks.onPmiDrag?.("move", drag.pmi ?? "", this.pointer(event));
        return;
      }
      if (drag.kind === "component") {
        this.callbacks.onComponentDrag?.("move", null, this.pointer(event));
        return;
      }
      if (drag.kind === "rectangle" || drag.kind === "zoomRectangle") {
        Object.assign(this.rubberBand.style, { display: "block", left: `${Math.min(drag.startX, drag.x)}px`, top: `${Math.min(drag.startY, drag.y)}px`, width: `${Math.abs(drag.x - drag.startX)}px`, height: `${Math.abs(drag.y - drag.startY)}px` });
        return;
      }
      if (drag.kind === "arrow") {
        const shown = this.arrows.find((arrow) => arrow.id === drag.handle);
        if (!shown) return;
        if (shown.radial) {
          const [pressed, now] = [this.onPlane(drag.startX, drag.startY, shown.origin, shown.direction), this.onPlane(event.offsetX, event.offsetY, shown.origin, shown.direction)];
          const turned = pressed && now ? angleAbout(shown.direction, pressed.sub(vec(shown.origin)).toArray(), now.sub(vec(shown.origin)).toArray()) : undefined;
          return turned === undefined ? undefined : this.callbacks.onArrowDrag("move", turned, shown.id);
        }
        const { origin, direction } = drag.pressed ?? shown;
        const along = dragAlong(this.project(origin), this.project(vec(origin).add(vec(direction)).toArray()), event.offsetX - drag.startX, event.offsetY - drag.startY);
        return this.callbacks.onArrowDrag("move", along, shown.id);
      }
      if (drag.kind === "rotate" && this.rotationLocked) return;
      const before = this.saveView();
      if (drag.kind === "rotate") this.rotate(drag, dx, dy);
      else if (drag.kind === "pan") {
        const unitsPerPixel = this.unitsPerPixel();
        this.centre.add(new THREE.Vector3(-dx * unitsPerPixel, dy * unitsPerPixel, 0).applyQuaternion(this.orientation));
      } else this.zoomAbout(drag.startX, drag.startY, Math.exp(-dy * 0.006));
      this.applyCamera();
      return this.navigated(before, drag.kind === "rotate");
    }
    if (this.pointerMode === "sketch") {
      if ((event.buttons & ~1) === 0) this.callbacks.onSketchPointer("move", this.pointer(event));
      return;
    }
    if (event.buttons !== 0) return;
    this.pendingPointer = this.pointer(event);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    // A press in the graphics window ends any text entry, and must not take the
    // focus afterwards: the press itself may open a field that needs to keep it.
    for (const shown of new Set([document, this.host.ownerDocument])) (shown.activeElement as HTMLElement | null)?.blur?.();
    event.preventDefault();
    const canvas = this.renderer.domElement;
    canvas.setPointerCapture(event.pointerId);
    if (event.button === 1) {
      this.pointerDown = { x: event.offsetX, y: event.offsetY, button: 1 };
      return this.startViewDrag(event.shiftKey ? "pan" : event.ctrlKey ? "zoom" : "rotate", event);
    }
    this.pointerDown = { x: event.offsetX, y: event.offsetY, button: event.button };
    // Only the right button alone: with Ctrl or Shift it opens no radial menu.
    if (event.button === 2 && !event.ctrlKey && !event.shiftKey && !event.metaKey) {
      const pointer = this.pointer(event);
      const held = { open: false, x: pointer.x, y: pointer.y, time: performance.now(), timer: undefined as ReturnType<typeof setTimeout> | undefined };
      held.timer = setTimeout(() => {
        if (this.radial !== held) return;
        held.open = true;
        this.callbacks.onRadial({ phase: "open", pick: this.pointerMode === "model" ? this.pickAt(pointer.x, pointer.y) : null }, pointer);
      }, RADIAL_DELAY_MS);
      this.radial = held;
      return;
    }
    if (event.button !== 0) return;
    if (this.viewMode) return this.startViewDrag(this.viewMode, event);
    const boxed = this.labelAt(event.offsetX, event.offsetY);
    if (boxed !== null) {
      // Taken by the box alone: no click, drag or rectangle follows on release.
      this.pointerDown = null;
      return this.editHandleValue(boxed);
    }
    const under = this.arrows.length > 0 ? this.pickAt(event.offsetX, event.offsetY) : null;
    if (under?.kind === "handle" && under.id < FIRST_MARKER) {
      this.startViewDrag("arrow", event);
      this.drag!.handle = under.id;
      const taken = this.arrows.find((arrow) => arrow.id === under.id);
      if (taken) this.drag!.pressed = { origin: [...taken.origin], direction: [...taken.direction] };
      this.rebuildArrow();
      return this.callbacks.onArrowDrag("start", 0, under.id);
    }
    if (this.pointerMode === "sketch") return this.callbacks.onSketchPointer("down", this.pointer(event));
    const pmi = this.callbacks.onPmiDrag && !this.rotateMode ? this.pmiAt(event.offsetX, event.offsetY) : null;
    if (pmi !== null && this.callbacks.onPmiDrag?.("start", pmi, this.pointer(event))) {
      this.startViewDrag("pmi", event);
      this.drag!.pmi = pmi;
      return;
    }
    if (this.callbacks.onComponentDrag && !this.rotateMode && this.callbacks.onComponentDrag("start", this.pickAt(event.offsetX, event.offsetY), this.pointer(event))) return this.startViewDrag("component", event);
    this.startViewDrag("rectangle", event);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const down = this.pointerDown;
    const drag = this.drag;
    const still = down !== null && Math.hypot(event.offsetX - down.x, event.offsetY - down.y) <= CLICK_TOLERANCE_PX && !drag?.moved;
    if (drag && (event.button === 1 || drag.kind === "arrow" || drag.kind === "rectangle" || drag.kind === "pmi" || drag.kind === "component" || this.rotateMode || (event.buttons & 4) === 0)) {
      clearTimeout(this.holdTimer);
      this.rotationMarker.style.display = "none";
      this.publishPivot(null);
      this.rubberBand.style.display = "none";
      this.drag = null;
      if (drag.kind === "arrow") {
        this.pointerDown = null;
        this.rebuildArrow();
        return this.callbacks.onArrowDrag("end", 0, drag.handle ?? 0);
      }
      if (drag.kind === "pmi") {
        this.callbacks.onPmiDrag?.(drag.moved ? "end" : "cancel", drag.pmi ?? "", this.pointer(event));
        if (drag.moved) {
          this.pointerDown = null;
          return;
        }
      }
      if (drag.kind === "component") {
        this.callbacks.onComponentDrag?.(drag.moved ? "end" : "cancel", null, this.pointer(event));
        if (drag.moved) {
          this.pointerDown = null;
          return;
        }
      }
      if (drag.kind === "zoomRectangle" && drag.moved && event.button === 0) {
        this.pointerDown = null;
        this.zoomToRectangle(drag.startX, drag.startY, event.offsetX, event.offsetY);
        return;
      }
      if (drag.kind === "rectangle" && drag.moved && event.button === 0) {
        this.pointerDown = null;
        return this.callbacks.onRectangle(this.entitiesInRectangle(drag.startX, drag.startY, event.offsetX, event.offsetY), this.pointer(event));
      }
    }
    if (down?.button !== event.button) return;
    this.pointerDown = null;
    if (event.button === 1) {
      if (still) this.callbacks.onMiddleClick();
      return;
    }
    if (event.button === 2) {
      const radial = this.radial;
      this.radial = null;
      clearTimeout(radial?.timer);
      if (radial) {
        const [dx, dy] = [event.offsetX - radial.x, event.offsetY - radial.y];
        if (radial.open) return this.callbacks.onRadial({ phase: "release", dx, dy }, this.pointer(event));
        if (!still) {
          if (Math.hypot(dx, dy) >= FLICK_MIN_PX && performance.now() - radial.time < FLICK_MAX_MS) this.callbacks.onRadial({ phase: "flick", pick: this.pointerMode === "model" ? this.pickAt(radial.x, radial.y) : null, dx, dy }, { ...this.pointer(event), x: radial.x, y: radial.y });
          return;
        }
      }
      if (still) this.callbacks.onContextMenu(this.pointerMode === "model" ? this.pickAt(event.offsetX, event.offsetY) : null, this.pointer(event));
      return;
    }
    if (event.button !== 0 || this.rotateMode) return;
    if (this.pointerMode === "sketch") return this.callbacks.onSketchPointer("up", this.pointer(event));
    if (still) this.callbacks.onClick(this.pickAt(event.offsetX, event.offsetY), this.pointer(event));
  };

  private readonly onDoubleClick = (event: MouseEvent): void => {
    if (this.rotateMode) return;
    if (this.pointerMode === "sketch") this.callbacks.onSketchPointer("double", this.pointer(event));
    else this.callbacks.onDoubleClick(this.pickAt(event.offsetX, event.offsetY), this.pointer(event));
  };

  private readonly onPointerLeave = (event: PointerEvent): void => {
    if (this.radial) {
      clearTimeout(this.radial.timer);
      if (this.radial.open) this.callbacks.onRadial({ phase: "cancel" }, this.pointer(event));
      this.radial = null;
    }
    this.pendingPointer = null;
    if (this.pointerMode === "model") this.callbacks.onHover(null, { ...this.pointer(event), left: true });
  };
}

/** The draft analysis colour of every vertex, from its normal. */
function draftColours(normals: THREE.BufferAttribute, direction: Vec3, limit: number): THREE.BufferAttribute {
  const colours = new Float32Array(normals.count * 3);
  for (let i = 0; i < normals.count; i++) colours.set(DRAFT_COLOURS[draftClass([normals.getX(i), normals.getY(i), normals.getZ(i)], direction, limit)], i * 3);
  return new THREE.BufferAttribute(colours, 3);
}
