// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import * as THREE from "three";
import type { Rgb } from "../theme";
import type { PlaneRef } from "../engine/types";
import { disposeScene, environmentScene } from "./environments";
import { HDRIS, hdriUrl, type HdriId } from "./hdri";

/** Rendering styles, the reference modeler's help; Face Analysis and Partially Shaded are absent. */
export type RenderStyle = "shadedEdges" | "shaded" | "wireframe" | "hiddenWireframe" | "staticWireframe" | "studio";

export const RENDER_STYLES: { style: RenderStyle; label: string; title: string }[] = [
  { style: "shadedEdges", label: "Shaded with Edges", title: "Shaded with Edges: shaded faces and their visible edges" },
  { style: "shaded", label: "Shaded", title: "Shaded: shaded faces, no edges" },
  { style: "wireframe", label: "Wireframe with Dim Edges", title: "Wireframe with Dim Edges: edges, the hidden ones thin and grey" },
  { style: "hiddenWireframe", label: "Wireframe with Hidden Edges", title: "Wireframe with Hidden Edges: only the edges that are seen" },
  { style: "staticWireframe", label: "Static Wireframe", title: "Static Wireframe: every edge, hidden or not" },
  { style: "studio", label: "Studio", title: "Studio: the visual materials lit by an environment, with reflections and a shadow on the ground" },
];

export const isRenderStyle = (value: unknown): value is RenderStyle => RENDER_STYLES.some(({ style }) => style === value);

export interface StyleTraits {
  /** The faces are painted. */
  shaded: boolean;
  /** The faces hide what is behind them, painted or not. */
  occluding: boolean;
  /** The edges seen are drawn. */
  edges: boolean;
  /** The hidden edges are drawn through, dimmed. */
  dimHidden: boolean;
}

export function styleTraits(style: RenderStyle): StyleTraits {
  switch (style) {
    case "shadedEdges":
      return { shaded: true, occluding: true, edges: true, dimHidden: false };
    case "shaded":
    case "studio":
      return { shaded: true, occluding: true, edges: false, dimHidden: false };
    case "wireframe":
      return { shaded: false, occluding: true, edges: true, dimHidden: true };
    case "hiddenWireframe":
      return { shaded: false, occluding: true, edges: true, dimHidden: false };
    case "staticWireframe":
      return { shaded: false, occluding: false, edges: true, dimHidden: false };
  }
}

/** The finish of a shaded face: matte in the modelling styles, glossy and reflecting in Studio. */
export function surfaceFinish(style: RenderStyle): { roughness: number; metalness: number; envMapIntensity: number } {
  return style === "studio" ? { roughness: 0.28, metalness: 0.4, envMapIntensity: 0.7 } : { roughness: 0.6, metalness: 0.05, envMapIntensity: 1 };
}

// --- background ---------------------------------------------------------------------

/** Edit Background, section 4.4: a colour left null follows the theme. */
export interface BackgroundSettings {
  kind: "graduated" | "plain";
  top: Rgb | null;
  bottom: Rgb | null;
  plain: Rgb | null;
}

export const DEFAULT_BACKGROUND: BackgroundSettings = { kind: "graduated", top: null, bottom: null, plain: null };

/** The CSS background of the graphics window, `theme` giving the colours left to it. */
export function backgroundCss(settings: BackgroundSettings, theme: { top: Rgb; bottom: Rgb }): string {
  const rgb = (c: Rgb) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  if (settings.kind === "plain") return rgb(settings.plain ?? theme.bottom);
  return `linear-gradient(to bottom, ${rgb(settings.top ?? theme.top)}, ${rgb(settings.bottom ?? theme.bottom)})`;
}

export const rgbToHex = (c: Rgb): string => `#${c.map((k) => Math.round(k).toString(16).padStart(2, "0")).join("")}`;

export function hexToRgb(text: string): Rgb | null {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text.trim());
  return match ? [parseInt(match[1]!, 16), parseInt(match[2]!, 16), parseInt(match[3]!, 16)] : null;
}

// --- studio scene -------------------------------------------------------------------

/** The generated environments; none is a file. */
export type GeneratedMap = "room" | "softbox" | "sky" | "cyclorama" | "warehouse" | "sunset";

/** What lights the part: a generated environment or one of the photographs shipped with the program. */
export type EnvironmentMap = GeneratedMap | HdriId;

export const ENVIRONMENT_MAPS: [EnvironmentMap, string][] = [
  ["room", "Room"],
  ["softbox", "Softbox"],
  ["sky", "Sky"],
  ["cyclorama", "Cyclorama"],
  ["warehouse", "Warehouse"],
  ["sunset", "Sunset"],
  ...HDRIS.map(({ id, name }): [EnvironmentMap, string] => [id, name]),
];

/** The plane the floor lies in: by the reference's names (XC-YC is normal to ZC), or normal to a picked face, plane or vector. */
export type GroundPlane = "xy" | "xz" | "yz" | "face" | "vector";

export const GROUND_PLANES: [GroundPlane, string][] = [
  ["xy", "XC-YC"],
  ["xz", "XC-ZC"],
  ["yz", "YC-ZC"],
  ["face", "Face or Plane"],
  ["vector", "Vector"],
];

export type FloorMaterial = "shadowCatcher" | "matte" | "glossy" | "mirror";

export const FLOOR_MATERIALS: [FloorMaterial, string][] = [
  ["shadowCatcher", "Shadow Catcher"],
  ["matte", "Matte"],
  ["glossy", "Glossy"],
  ["mirror", "Mirror"],
];

/**
 * The floor of Studio and Ray Traced Studio, kept with the part (`floor.set`). `normal` is the
 * floor's up for a face, a plane or a vector; `offset` along it, null to lay the floor under the
 * lowest point of what is shown. A shadow catcher is Studio's contact shadow; the other materials
 * are a plane the path tracer traces, with `roughness` for Glossy and Mirror.
 */
export interface FloorSettings {
  on: boolean;
  plane: GroundPlane;
  normal: [number, number, number] | null;
  offset: number | null;
  material: FloorMaterial;
  roughness: number;
  color: Rgb;
  /** The face or datum plane the floor was laid on, resolved again at each change of the part; `normal` and `offset` stay as the fallback. */
  ref: PlaneRef | null;
}

export const DEFAULT_FLOOR: FloorSettings = { on: true, plane: "xy", normal: null, offset: null, material: "shadowCatcher", roughness: 0.2, color: [190, 190, 190], ref: null };

const finiteTriple = (value: unknown): value is [number, number, number] => Array.isArray(value) && value.length === 3 && value.every((k) => typeof k === "number" && Number.isFinite(k));

/** The floor of a part as `doc.state` gives it, each field checked on its own; a part without one has the default floor. */
export function readFloor(value: unknown): FloorSettings {
  const saved = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const normal = finiteTriple(saved.normal) && Math.hypot(...saved.normal) > 1e-9 ? saved.normal : null;
  const plane = GROUND_PLANES.find(([each]) => each === saved.plane)?.[0] ?? DEFAULT_FLOOR.plane;
  const custom = plane === "face" || plane === "vector";
  return {
    on: typeof saved.on === "boolean" ? saved.on : DEFAULT_FLOOR.on,
    plane: custom && !normal ? DEFAULT_FLOOR.plane : plane,
    normal: custom ? normal : null,
    offset: typeof saved.offset === "number" && Number.isFinite(saved.offset) ? saved.offset : null,
    material: FLOOR_MATERIALS.find(([each]) => each === saved.material)?.[0] ?? DEFAULT_FLOOR.material,
    roughness: typeof saved.roughness === "number" && saved.roughness >= 0 && saved.roughness <= 1 ? saved.roughness : DEFAULT_FLOOR.roughness,
    color: readRgb(saved.color) ?? DEFAULT_FLOOR.color,
    ref: plane === "face" && normal && saved.ref && typeof saved.ref === "object" ? (saved.ref as PlaneRef) : null,
  };
}

/** A change of the floor applied to `base`; null when a face or vector floor would have no normal. */
export function patchFloor(base: FloorSettings, patch: Partial<FloorSettings>): FloorSettings | null {
  const floor = { ...base, ...patch };
  // An offset or a normal given by hand stands on its own: the face no longer places the floor.
  if (floor.plane !== "face" || (!("ref" in patch) && ("offset" in patch || "normal" in patch))) floor.ref = null;
  if (floor.plane !== "face" && floor.plane !== "vector") floor.normal = null;
  else if (!floor.normal) return null;
  return floor;
}

/** The floor's up, a unit vector. */
export function floorNormal(floor: Pick<FloorSettings, "plane" | "normal">): [number, number, number] {
  if (floor.normal && (floor.plane === "face" || floor.plane === "vector")) {
    const length = Math.hypot(...floor.normal);
    return floor.normal.map((k) => k / length + 0) as [number, number, number];
  }
  const axis = floor.plane === "xz" ? 1 : floor.plane === "yz" ? 0 : 2;
  return [0, 1, 2].map((k) => (k === axis ? 1 : 0)) as [number, number, number];
}

/**
 * The floor in the plane of a picked face or datum plane, `frame` its frame as `doc.plane` gives it:
 * a face's normal points out of the material, so the floor's up is its opposite and the part stands
 * on the face; a datum plane gives its own normal. The offset is fixed where the plane passes.
 */
export function floorOnPlane(frame: { origin: readonly number[]; normal: readonly number[] }, face: boolean): Pick<FloorSettings, "plane" | "normal" | "offset"> {
  const length = Math.hypot(...frame.normal) || 1;
  const normal = frame.normal.map((k) => (face ? -k : k) / length + 0) as [number, number, number];
  const offset = normal.reduce((sum, k, i) => sum + k * frame.origin[i]!, 0);
  return { plane: "face", normal, offset: Math.round(offset * 1e9) / 1e9 + 0 };
}

/** The scene of the Studio style: what of it a viewer may change. */
export interface StudioScene {
  /** Scales the light and reflections of the environment. */
  environment: number;
  /** Studio's soft contact shadow on the floor, when the floor is on. */
  groundShadow: boolean;
  /** "window": the background of Edit Background; "environment": the environment itself around the part. */
  background: "window" | "environment";
  map: EnvironmentMap;
  /** The environment turned about the floor's up, in degrees. */
  rotation: number;
}

export const ENVIRONMENT_INTENSITIES = [0.5, 0.75, 1, 1.5, 2];

export const DEFAULT_STUDIO_SCENE: StudioScene = { environment: 1, groundShadow: true, background: "window", map: "room", rotation: 0 };

/** Each field checked on its own, as `parseViewSettings` does; an intensity off the list falls back to the default. */
export function readStudioScene(value: unknown): StudioScene {
  const saved = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    environment: typeof saved.environment === "number" && ENVIRONMENT_INTENSITIES.includes(saved.environment) ? saved.environment : DEFAULT_STUDIO_SCENE.environment,
    groundShadow: typeof saved.groundShadow === "boolean" ? saved.groundShadow : DEFAULT_STUDIO_SCENE.groundShadow,
    background: saved.background === "environment" ? "environment" : "window",
    map: ENVIRONMENT_MAPS.find(([map]) => map === saved.map)?.[0] ?? DEFAULT_STUDIO_SCENE.map,
    rotation: typeof saved.rotation === "number" && saved.rotation >= 0 && saved.rotation < 360 ? saved.rotation : DEFAULT_STUDIO_SCENE.rotation,
  };
}

export interface ScenePreset {
  name: string;
  category: "Studio" | "Indoor" | "Outdoor";
  /** A preset keeps the rotation, and the floor belongs to the part. */
  scene: Omit<StudioScene, "rotation">;
  /** The picture shown in the Scenes palette, for a photographed environment. */
  thumbnail?: string;
  /** For a generated environment, a CSS picture of its look in place of a photograph. */
  swatch?: string;
}

/** The scene palette, by the reference's categories: applying one replaces environment, background, intensity and shadow. */
export const SCENES: ScenePreset[] = [
  { name: "Grey Studio", category: "Studio", scene: { environment: 1, groundShadow: true, background: "window", map: "room" }, swatch: "linear-gradient(#5d6066, #2b2d31 70%, #8a8c90)" },
  { name: "Softbox", category: "Studio", scene: { environment: 1, groundShadow: true, background: "environment", map: "softbox" }, swatch: "linear-gradient(90deg, #ddd 0 8%, transparent 8% 92%, #ddd 92%), linear-gradient(#fff 0 18%, #1a1a1c 18%)" },
  { name: "Dark Softbox", category: "Studio", scene: { environment: 1.5, groundShadow: true, background: "window", map: "softbox" }, swatch: "linear-gradient(90deg, #888 0 8%, transparent 8% 92%, #888 92%), linear-gradient(#bbb 0 18%, #0c0c0d 18%)" },
  { name: "Cyclorama", category: "Studio", scene: { environment: 1, groundShadow: true, background: "environment", map: "cyclorama" }, swatch: "linear-gradient(#ffffff, #eeeeee 60%, #d6d6d6)" },
  { name: "Shadow Catcher", category: "Studio", scene: { environment: 1, groundShadow: true, background: "window", map: "cyclorama" }, swatch: "radial-gradient(ellipse 40% 12% at 50% 78%, #9a9a9a, transparent), linear-gradient(#f4f4f4, #e2e2e2)" },
  { name: "Room", category: "Indoor", scene: { environment: 1, groundShadow: true, background: "environment", map: "room" }, swatch: "linear-gradient(90deg, transparent 20%, #f2f2f2 20% 34%, transparent 34% 66%, #f2f2f2 66% 80%, transparent 80%) 0 0 / 100% 30% no-repeat, linear-gradient(#b9b6b0, #8d8a85 65%, #6f6c68)" },
  { name: "Warehouse", category: "Indoor", scene: { environment: 1, groundShadow: true, background: "environment", map: "warehouse" }, swatch: "repeating-linear-gradient(90deg, #3a3833 0 14%, #e8e2cf 14% 17%) 0 0 / 100% 22% no-repeat, linear-gradient(90deg, transparent 70%, #f5f1e4 70% 85%, transparent 85%) 0 40% / 100% 35% no-repeat, linear-gradient(#2e2c28, #4a463f)" },
  { name: "Daylight", category: "Outdoor", scene: { environment: 1, groundShadow: true, background: "environment", map: "sky" }, swatch: "radial-gradient(circle at 75% 22%, #fffbe8 0 6%, transparent 9%), linear-gradient(#3f7fc8, #a9cdee 58%, #7d7465 58%, #5d564b)" },
  { name: "Overcast", category: "Outdoor", scene: { environment: 0.75, groundShadow: true, background: "window", map: "sky" }, swatch: "linear-gradient(#9aa6b2, #c9d0d6 58%, #6d6a63 58%, #55524c)" },
  { name: "Sunset", category: "Outdoor", scene: { environment: 1, groundShadow: true, background: "environment", map: "sunset" }, swatch: "radial-gradient(circle at 30% 56%, #fff1c2 0 5%, transparent 9%), linear-gradient(#2c3557, #d9774a 52%, #f0b36a 58%, #3b2c24 58%)" },
  ...HDRIS.map(({ id, name, category, thumbnail }): ScenePreset => ({ name, category, scene: { environment: 1, groundShadow: true, background: "environment", map: id }, thumbnail: hdriUrl(thumbnail) })),
];

/** The preset the scene is, or null when it matches none. */
export function scenePreset(scene: StudioScene): ScenePreset | null {
  return SCENES.find((preset) => (Object.keys(preset.scene) as (keyof ScenePreset["scene"])[]).every((key) => preset.scene[key] === scene[key])) ?? null;
}

type Point = { x: number; y: number; z: number };

/**
 * Where the ground lies under a box along the floor's up: a square on its plane, just under the
 * lowest point or at the fixed offset, wide enough for the blurred shadow around the footprint, and
 * how far up the shadow looks for casters.
 */
export function groundPlacement(min: Point, max: Point, floor: Pick<FloorSettings, "plane" | "normal" | "offset"> = DEFAULT_FLOOR): { centre: [number, number, number]; normal: [number, number, number]; side: number; depth: number } {
  const [low, high] = [[min.x, min.y, min.z], [max.x, max.y, max.z]] as const;
  const extent = [0, 1, 2].map((k) => high[k]! - low[k]!);
  const span = Math.max(...extent, 1e-3);
  const normal = floorNormal(floor);
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((bits) => [0, 1, 2].map((k) => (bits & (1 << k) ? high[k]! : low[k]!)));
  const heights = corners.map((corner) => corner.reduce((sum, value, k) => sum + value * normal[k]!, 0));
  const [lowest, highest] = [Math.min(...heights), Math.max(...heights)];
  const level = floor.offset ?? lowest - span * 0.002;
  const middle = [0, 1, 2].map((k) => (low[k]! + high[k]!) / 2);
  const along = middle.reduce((sum, value, k) => sum + value * normal[k]!, 0) - level;
  const centre = middle.map((value, k) => value - along * normal[k]! + 0) as [number, number, number];
  // The widest the box shows across the normal: exact for the planes of the axes.
  const across = Math.max(...[0, 1, 2].map((k) => extent[k]! * Math.sqrt(Math.max(0, 1 - normal[k]! ** 2))));
  return { centre, normal, side: across + span * 0.6, depth: Math.max(highest - level, span * 0.3) * 1.05 };
}

/**
 * How Studio shows the floor's reflection of the part, or null where it shows none. Mirror reflects all,
 * tinted by its colour as a metal is; Glossy a share that falls as it roughens, untinted as a dielectric.
 * `blur` is the spread of the reflection, as a share of the window, growing with the roughness.
 * Matte reflects nothing, as the Shadow Catcher: the floor stays the backdrop under the contact shadow.
 * Glossy stays at most a quarter: a dielectric reflects a few percent head-on, a fifth or so at a glancing view.
 */
export function floorReflection(floor: Pick<FloorSettings, "on" | "material" | "roughness">): { strength: number; tinted: boolean; blur: number } | null {
  if (!floor.on || (floor.material !== "mirror" && floor.material !== "glossy")) return null;
  const blur = floor.roughness * 0.03;
  return floor.material === "mirror" ? { strength: 1, tinted: true, blur } : { strength: 0.05 + 0.2 * (1 - floor.roughness), tinted: false, blur };
}

// --- preferences --------------------------------------------------------------------

/** How the viewer likes the graphics window: a preference of this browser, never saved in a part. */
export interface ViewSettings {
  style: RenderStyle;
  perspective: boolean;
  background: BackgroundSettings;
  studio: StudioScene;
}

export const DEFAULT_VIEW_SETTINGS: ViewSettings = { style: "shadedEdges", perspective: false, background: DEFAULT_BACKGROUND, studio: DEFAULT_STUDIO_SCENE };

const VIEW_SETTINGS_KEY = "monge3d.view";

function readRgb(value: unknown): Rgb | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  if (!value.every((k) => typeof k === "number" && Number.isFinite(k) && k >= 0 && k <= 255)) return null;
  return [Math.round(value[0]), Math.round(value[1]), Math.round(value[2])];
}

/** What was stored, each field checked on its own: one bad field falls back to its default. */
export function parseViewSettings(text: string | null): ViewSettings {
  let saved: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text ?? "{}");
    if (parsed && typeof parsed === "object") saved = parsed as Record<string, unknown>;
  } catch {
    // A corrupt entry is as good as none.
  }
  const background = (saved.background && typeof saved.background === "object" ? saved.background : {}) as Record<string, unknown>;
  return {
    style: isRenderStyle(saved.style) ? saved.style : DEFAULT_VIEW_SETTINGS.style,
    perspective: typeof saved.perspective === "boolean" ? saved.perspective : DEFAULT_VIEW_SETTINGS.perspective,
    background: {
      kind: background.kind === "plain" ? "plain" : "graduated",
      top: readRgb(background.top),
      bottom: readRgb(background.bottom),
      plain: readRgb(background.plain),
    },
    studio: readStudioScene(saved.studio),
  };
}

// Storage can be missing or refuse access (private windows, blocked site data): the view then
// starts from its defaults and changes last for the session only.
export function loadViewSettings(): ViewSettings {
  try {
    return parseViewSettings(localStorage.getItem(VIEW_SETTINGS_KEY));
  } catch {
    return DEFAULT_VIEW_SETTINGS;
  }
}

export function saveViewSettings(settings: ViewSettings): void {
  try {
    localStorage.setItem(VIEW_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // See `loadViewSettings`.
  }
}

// --- projection ---------------------------------------------------------------------

/** The vertical field of view of the perspective projection, in degrees; default was not found. */
export const PERSPECTIVE_FOV = 30;

/**
 * How far the eye stands from the view centre in perspective: at that distance the plane through
 * the centre, facing the viewer, shows `half` units above and below it, as the parallel projection
 * does. Zoom, pan and Fit keep working on that plane in both projections.
 */
export const eyeDistance = (half: number, fov = PERSPECTIVE_FOV): number => half / Math.tan((fov * Math.PI) / 360);

/**
 * World units covered by one pixel at a point `depth` in front of the eye, along the view direction.
 * In perspective a pixel spans more world the farther the point, in proportion to `depth / eye`;
 * `unitsPerPixel` is that of the plane through the view centre, `eye` null in parallel projection.
 */
export function unitsPerPixelAtDepth(unitsPerPixel: number, eye: number | null, depth: number): number {
  return eye === null ? unitsPerPixel : (unitsPerPixel * Math.max(depth, eye * 1e-6)) / eye;
}

/**
 * Where a point given in view coordinates (x right, y up, z towards the viewer, from the view
 * centre) appears in a window, in pixels; `distance` is that of the eye, null in parallel projection.
 * A point at or behind the eye has no image: it is sent far off along its direction.
 */
export function projectView(local: { x: number; y: number; z: number }, unitsPerPixel: number, width: number, height: number, distance: number | null): [number, number] {
  let scale = 1;
  if (distance !== null) {
    const depth = distance - local.z;
    scale = depth > distance * 1e-6 ? distance / depth : 1e6;
  }
  return [width / 2 + (local.x * scale) / unitsPerPixel, height / 2 - (local.y * scale) / unitsPerPixel];
}

/**
 * Studio lighting: the scene's environment, prefiltered once for reflections, its up along `up` and
 * turned by `rotation` degrees about it. The target is returned, not its texture: disposing the
 * texture alone would leave the target's framebuffer behind.
 */
export function studioEnvironment(renderer: THREE.WebGLRenderer, map: EnvironmentMap, up: readonly number[] = [0, 0, 1], rotation = 0): THREE.WebGLRenderTarget {
  const generator = new THREE.PMREMGenerator(renderer);
  const scene = environmentScene(map, up, rotation);
  const target = generator.fromScene(scene, 0.04);
  disposeScene(scene);
  generator.dispose();
  return target;
}
