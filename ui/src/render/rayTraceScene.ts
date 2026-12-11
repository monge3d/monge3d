// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import type { Rgb } from "../theme";
import { groundPlacement, type FloorMaterial, type FloorSettings } from "../viewport/rendering";
import type { ClipPlane } from "../viewport/viewtools";
import { clipGeometry, localPlane } from "./sectionCut";

export const DEFAULT_IMAGE_SAMPLES = 64;
export const MAX_IMAGE_SAMPLES = 4096;
export const MAX_TIME_LIMIT = 23 * 3600 + 59 * 60 + 59;
export const RENDER_SCALES = [0.25, 0.5, 0.75, 1];
export const EXPOSURES = [-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2];
/** Of the window's pixels in each direction, for the first image shown while the first sample at full size is gathered. */
export const FIRST_PASS_SCALE = 0.25;

/** Ray Traced Studio Preferences: how the window's samples are gathered and shown, kept for every visit. */
export interface RayTraceSettings {
  /** "samples": refine up to `samples`; "time": for `timeLimit` seconds of rendering. */
  duration: "samples" | "time";
  samples: number;
  timeLimit: number;
  /** Off, the samples keep refining past the target until paused. */
  stopAtTarget: boolean;
  /** Bounces of a path, reflections and refractions alike. */
  bounces: number;
  /** Of the window's pixels in each direction. */
  renderScale: number;
  denoise: boolean;
  /** In stops: the environment's light times 2 to this power. */
  exposure: number;
}

// Medium, the default quality of an image.
export const DEFAULT_RAY_TRACE_SETTINGS: RayTraceSettings = { duration: "samples", samples: 64, timeLimit: 300, stopAtTarget: true, bounces: 5, renderScale: 1, denoise: true, exposure: 0 };

/** Each field checked on its own; one out of its range falls back to the default. */
export function readRayTraceSettings(value: unknown): RayTraceSettings {
  const saved = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const fallback = DEFAULT_RAY_TRACE_SETTINGS;
  const whole = (key: "samples" | "timeLimit" | "bounces", low: number, high: number) => {
    const number = saved[key];
    return typeof number === "number" && Number.isInteger(number) && number >= low && number <= high ? number : fallback[key];
  };
  const listed = (key: "renderScale" | "exposure", list: readonly number[]) => {
    const number = saved[key];
    return typeof number === "number" && list.includes(number) ? number : fallback[key];
  };
  const flag = (key: "stopAtTarget" | "denoise") => {
    const value = saved[key];
    return typeof value === "boolean" ? value : fallback[key];
  };
  return {
    duration: saved.duration === "time" ? "time" : "samples",
    samples: whole("samples", 1, MAX_IMAGE_SAMPLES),
    timeLimit: whole("timeLimit", 1, MAX_TIME_LIMIT),
    stopAtTarget: flag("stopAtTarget"),
    bounces: whole("bounces", 1, 32),
    renderScale: listed("renderScale", RENDER_SCALES),
    denoise: flag("denoise"),
    exposure: listed("exposure", EXPOSURES),
  };
}

/** The status line while the window is ray traced: the samples gathered, and the target when it is a number of samples. */
export function rayTraceStatus(settings: RayTraceSettings, samples: number): string {
  if (settings.duration === "time") return `Ray Traced Studio: ${samples} ${samples === 1 ? "sample" : "samples"}`;
  return `Ray Traced Studio: ${samples} / ${settings.samples} samples`;
}

/** Whether the window's samples have reached their target, after `elapsed` milliseconds of rendering. */
export function rayTraceDone(settings: RayTraceSettings, samples: number, elapsed: number): boolean {
  if (!settings.stopAtTarget) return false;
  return settings.duration === "time" ? elapsed >= settings.timeLimit * 1000 : samples >= settings.samples;
}

export type RenderQuality = "draft" | "medium" | "high" | "final" | "custom";

export const RENDER_QUALITIES: [RenderQuality, string][] = [
  ["draft", "Draft"],
  ["medium", "Medium"],
  ["high", "High"],
  ["final", "Final"],
  ["custom", "Custom"],
];

/**
 * How far an image or each frame of a movie is traced: up to `samples`, or sooner once the share
 * `ratio` of its pixels is within `noise` of its mean (see `convergedShare`); `noise` 0 traces every sample.
 */
export interface TraceFinish {
  samples: number;
  noise: number;
  ratio: number;
  bounces: number;
  denoise: boolean;
  renderScale: number;
}

/** Engineering choices, not the reference's: its quality modes are those of another renderer. */
export const QUALITY_PRESETS: Record<Exclude<RenderQuality, "custom">, TraceFinish> = {
  draft: { samples: 16, noise: 0.1, ratio: 0.9, bounces: 3, denoise: true, renderScale: 0.5 },
  medium: { samples: 64, noise: 0.05, ratio: 0.95, bounces: 5, denoise: true, renderScale: 1 },
  high: { samples: 256, noise: 0.025, ratio: 0.98, bounces: 8, denoise: true, renderScale: 1 },
  final: { samples: 1024, noise: 0.01, ratio: 0.99, bounces: 12, denoise: false, renderScale: 1 },
};

export const DEFAULT_RENDER_QUALITY: RenderQuality = "medium";

/** The window's settings of a quality: its samples, bounces, denoiser and scale; the window does not stop at a noise. */
export function windowPreset(quality: Exclude<RenderQuality, "custom">): Pick<RayTraceSettings, "duration" | "samples" | "bounces" | "denoise" | "renderScale" | "stopAtTarget"> {
  const { samples, bounces, denoise, renderScale } = QUALITY_PRESETS[quality];
  return { duration: "samples", samples, bounces, denoise, renderScale, stopAtTarget: true };
}

/** The quality the window's settings are, Custom when they match none. */
export function windowQuality(settings: RayTraceSettings): RenderQuality {
  const found = (Object.keys(QUALITY_PRESETS) as Exclude<RenderQuality, "custom">[]).find((quality) => Object.entries(windowPreset(quality)).every(([key, value]) => settings[key as keyof RayTraceSettings] === value));
  return found ?? "custom";
}

/** What a quality traces to; Custom takes what was typed and the window's bounces and denoiser, at full scale. */
export function traceFinish(quality: RenderQuality | undefined, typed: { samples: number; noise?: number | undefined; ratio?: number | undefined }, window: RayTraceSettings): TraceFinish {
  if (quality !== undefined && quality !== "custom") return QUALITY_PRESETS[quality];
  return { samples: typed.samples, noise: typed.noise ?? 0, ratio: typed.ratio ?? 1, bounces: window.bounces, denoise: window.denoise, renderScale: 1 };
}

/** The counts of samples at which convergence is read: powers of two from 4, each against the one before. */
export const isConvergenceCheck = (samples: number): boolean => samples >= 4 && (samples & (samples - 1)) === 0;

/** Under this luminance an error counts as it is, not relative to the pixel: dark pixels would never converge. */
const DARK = 0.1;

/**
 * The share of the pixels the faces cover (alpha above one half) whose luminance in `full`, the mean
 * of 2n samples, is within `noise` of its own, relatively. `half` is the mean of the first n: the
 * means A of the first n and B of the next give `full` M = (A + B) / 2, whose standard error is about
 * |A - B| / 2 = |A - M|. RGBA floats; 1 when no pixel is covered.
 */
export function convergedShare(half: ArrayLike<number>, full: ArrayLike<number>, noise: number): number {
  let covered = 0;
  let within = 0;
  for (let i = 0; i + 3 < full.length; i += 4) {
    if (full[i + 3]! <= 0.5) continue;
    covered++;
    const mean = 0.2126 * full[i]! + 0.7152 * full[i + 1]! + 0.0722 * full[i + 2]!;
    const first = 0.2126 * half[i]! + 0.7152 * half[i + 1]! + 0.0722 * half[i + 2]!;
    if (Math.abs(first - mean) <= noise * Math.max(mean, DARK)) within++;
  }
  return covered === 0 ? 1 : within / covered;
}

/** The quality's samples, and for Custom what was typed, or what is wrong with it. */
export function readTraceQuality<Options extends { samples?: number; quality?: RenderQuality; noise?: number; ratio?: number }>(options: Options, texts: { samples?: string; noise?: string; ratio?: string }): Options | { error: string } {
  if (options.samples === undefined) return options;
  const quality = options.quality ?? "custom";
  if (quality !== "custom") return { ...options, samples: QUALITY_PRESETS[quality].samples };
  const samples = Number((texts.samples ?? "").trim());
  if (!Number.isInteger(samples) || samples < 1 || samples > MAX_IMAGE_SAMPLES) return { error: `Samples must be a whole number from 1 to ${MAX_IMAGE_SAMPLES}` };
  if (texts.noise === undefined) return { ...options, samples };
  const noise = Number(texts.noise.trim());
  if (!(Number.isFinite(noise) && noise >= 0 && noise <= 50)) return { error: "Noise Threshold must be from 0 to 50 %" };
  const ratio = Number((texts.ratio ?? "").trim());
  if (!(Number.isFinite(ratio) && ratio >= 50 && ratio <= 100)) return { error: "Pixel Completion Ratio must be from 50 to 100 %" };
  return { ...options, samples, noise: noise / 100, ratio: ratio / 100 };
}

/** Seconds as H:MM:SS, or M:SS under an hour. */
export function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const [hours, minutes, rest] = [Math.floor(whole / 3600), Math.floor((whole % 3600) / 60), whole % 60];
  const two = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`;
}

/** A time limit typed as HH:MM:SS, MM:SS or seconds, or null when it is none from 1 s to 23:59:59. */
export function parseTimeLimit(text: string): number | null {
  const parts = text.trim().split(":");
  if (parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) return null;
  const seconds = parts.map(Number).reduce((total, part) => total * 60 + part, 0);
  return seconds >= 1 && seconds <= MAX_TIME_LIMIT ? seconds : null;
}

/**
 * Why Ray Traced Studio cannot run on this renderer, or null when it can. The path tracer
 * accumulates in floating point targets and walks its tree of triangles in full precision floats.
 */
export function rayTraceProblem(renderer: THREE.WebGLRenderer): string | null {
  const gl = renderer.getContext();
  if (typeof WebGL2RenderingContext === "undefined" || !(gl instanceof WebGL2RenderingContext)) return "WebGL 2 not available";
  if (!renderer.extensions.has("EXT_color_buffer_float")) return "Floating point render targets not available";
  const high = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  if (!high || high.precision < 23) return "Full precision shader floats not available";
  return null;
}

type Faces = THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>;

/**
 * Faces that the path tracer draws: shaded meshes of standard materials, never the wide lines of
 * edges, which are meshes too, nor a highlight laid over faces already drawn (`userData.untraced`).
 */
function traceable(object: THREE.Object3D): object is Faces {
  const mesh = object as Faces & { isLineSegments2?: boolean };
  if (mesh.isMesh !== true || mesh.isLineSegments2 === true || mesh.userData.untraced === true) return false;
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return materials.length > 0 && materials.every((material) => (material as THREE.MeshStandardMaterial).isMeshStandardMaterial === true && material.colorWrite && material.visible);
}

function eachTraceable(roots: readonly THREE.Object3D[], visit: (mesh: Faces) => void): void {
  for (const root of roots) root.traverseVisible((object) => void (traceable(object) && visit(object)));
}

/**
 * What the path tracer's scene is made of, as a string that changes when any of it does: the
 * meshes, their geometry and what of it they draw, materials, placement and the occurrences of
 * instanced ones. The view is not part of it.
 */
export function rayTraceContentKey(roots: readonly THREE.Object3D[], clip: readonly ClipPlane[] = []): string {
  const parts: string[] = [JSON.stringify(clip)];
  eachTraceable(roots, (mesh) => {
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const instanced = mesh as THREE.Mesh as THREE.InstancedMesh;
    const geometry = mesh.geometry;
    parts.push(
      [
        mesh.id,
        geometry.id,
        (geometry.attributes.position as THREE.BufferAttribute | undefined)?.version ?? 0,
        `${geometry.drawRange.start}+${geometry.drawRange.count}`,
        geometry.groups.map((group) => `${group.start}+${group.count}+${group.materialIndex ?? 0}`).join(","),
        materials.map((material) => `${material.uuid}.${material.version}`).join("+"),
        instanced.isInstancedMesh ? `${instanced.count}.${instanced.instanceMatrix.version}.${instanced.instanceColor?.version ?? -1}` : "",
        mesh.matrixWorld.elements.join(","),
      ].join(":"),
    );
  });
  return parts.join("|");
}

const WHITE = new THREE.Color(1, 1, 1);

export interface Run {
  start: number;
  end: number;
  material: THREE.Material;
}

/**
 * The index runs a mesh draws, each with its one material: its draw range, cut by its groups when
 * it has an array of materials, as the rasteriser draws them; a single material ignores the groups.
 */
export function drawnRuns(mesh: Faces): Run[] {
  const geometry = mesh.geometry;
  const total = geometry.index ? geometry.index.count : (geometry.attributes.position?.count ?? 0);
  const start = Math.max(0, geometry.drawRange.start);
  const end = Math.min(total, start + geometry.drawRange.count);
  if (!Array.isArray(mesh.material)) return end > start ? [{ start, end, material: mesh.material }] : [];
  const materials = mesh.material;
  const groups = geometry.groups.length > 0 ? geometry.groups : [{ start: 0, count: total, materialIndex: 0 }];
  return groups.flatMap((group) => {
    const [from, to, material] = [Math.max(start, group.start), Math.min(end, group.start + group.count), materials[group.materialIndex ?? 0]];
    return to > from && material ? [{ start: from, end: to, material }] : [];
  });
}

/**
 * The triangles of one run as a geometry of its own, with only the vertices they use. The path
 * tracer reads the whole index of a geometry, never its draw range, and takes the material of a
 * triangle from one of its vertices: traced as the window holds them, the faces of every body,
 * which share one index, came once per body, and a vertex shared by two looks gave its triangles
 * either one.
 */
function runGeometry(source: THREE.BufferGeometry, start: number, end: number): THREE.BufferGeometry {
  const index = source.index;
  const remap = new Map<number, number>();
  const indices = new Uint32Array(end - start);
  for (let k = start; k < end; k++) {
    const vertex = index ? index.getX(k) : k;
    let at = remap.get(vertex);
    if (at === undefined) remap.set(vertex, (at = remap.size));
    indices[k - start] = at;
  }
  const geometry = new THREE.BufferGeometry();
  const getters = ["getX", "getY", "getZ", "getW"] as const;
  for (const [name, attribute] of Object.entries(source.attributes)) {
    const size = Math.min(attribute.itemSize, 4);
    const values = new Float32Array(remap.size * size);
    for (const [vertex, at] of remap) for (let c = 0; c < size; c++) values[at * size + c] = attribute[getters[c]!](vertex);
    geometry.setAttribute(name, new THREE.BufferAttribute(values, size));
  }
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}

/**
 * The faces under `roots` as plain meshes the path tracer can read: a mesh per run of one material,
 * with the triangles the window draws and no other. An instanced mesh is taken for a single mesh at
 * its own place, so each occurrence becomes meshes of its own, sharing the geometry. An occurrence
 * coloured through its instance colour gets copies of its materials in that colour, as the
 * rasteriser multiplies them; an occurrence squashed to nothing, as hidden ones are, is left out.
 * The world planes of `clip` cut every mesh but those marked `userData.unclipped`, the caps.
 */
export function rayTraceScene(roots: readonly THREE.Object3D[], clip: readonly ClipPlane[] = []): { scene: THREE.Scene; dispose(): void } {
  const scene = new THREE.Scene();
  const tinted = new Map<string, THREE.Material>();
  const baked = new Map<string, THREE.BufferGeometry>();
  const tint = (material: THREE.Material, colour: THREE.Color): THREE.Material => {
    if (colour.equals(WHITE)) return material;
    const key = `${material.uuid}|${colour.getHexString()}`;
    let copy = tinted.get(key);
    if (!copy) {
      const made = material.clone() as THREE.MeshStandardMaterial;
      made.color.multiply(colour);
      tinted.set(key, (copy = made));
    }
    return copy;
  };
  const geometryOf = (source: THREE.BufferGeometry, run: Run) => {
    const key = `${source.uuid}|${run.start}|${run.end}`;
    let geometry = baked.get(key);
    if (!geometry) baked.set(key, (geometry = runGeometry(source, run.start, run.end)));
    return geometry;
  };
  const clipped = new Map<string, THREE.BufferGeometry | null>();
  const place = (whole: THREE.BufferGeometry, material: THREE.Material, matrix: THREE.Matrix4, cut: boolean) => {
    let geometry: THREE.BufferGeometry | null = whole;
    if (cut && clip.length > 0) {
      const key = `${whole.uuid}|${matrix.elements.join(",")}`;
      if (!clipped.has(key)) clipped.set(key, clipGeometry(whole, clip.map((plane) => localPlane(plane, matrix.elements))));
      geometry = clipped.get(key)!;
      if (!geometry) return;
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(matrix);
    scene.add(mesh);
  };
  const local = new THREE.Matrix4();
  const world = new THREE.Matrix4();
  const colour = new THREE.Color();
  eachTraceable(roots, (mesh) => {
    const runs = drawnRuns(mesh);
    const cut = mesh.userData.unclipped !== true;
    const instanced = mesh as THREE.Mesh as THREE.InstancedMesh;
    if (!instanced.isInstancedMesh) {
      for (const run of runs) place(geometryOf(mesh.geometry, run), run.material, mesh.matrixWorld, cut);
      return;
    }
    for (let index = 0; index < instanced.count; index++) {
      instanced.getMatrixAt(index, local);
      if (Math.abs(local.determinant()) < 1e-18) continue;
      world.multiplyMatrices(mesh.matrixWorld, local);
      if (instanced.instanceColor) instanced.getColorAt(index, colour);
      else colour.copy(WHITE);
      for (const run of runs) place(geometryOf(mesh.geometry, run), tint(run.material, colour), world, cut);
    }
  });
  scene.updateMatrixWorld(true);
  return {
    scene,
    dispose: () => {
      for (const material of tinted.values()) material.dispose();
      for (const geometry of baked.values()) geometry.dispose();
      for (const geometry of clipped.values()) geometry?.dispose();
      scene.clear();
    },
  };
}

/** A floor the path tracer traces: a square on the floor's plane, much wider than the part so its edges stay out of view. */
export interface TracedFloor {
  centre: [number, number, number];
  normal: [number, number, number];
  side: number;
  material: Exclude<FloorMaterial, "shadowCatcher">;
  roughness: number;
  color: Rgb;
}

const TRACED_FLOOR_SPREAD = 60;

/** The floor of the part as traced under `bounds`, or null when it is off or only catches Studio's shadow. */
export function tracedFloor(floor: FloorSettings, bounds: THREE.Box3): TracedFloor | null {
  if (!floor.on || floor.material === "shadowCatcher" || bounds.isEmpty()) return null;
  const placed = groundPlacement(bounds.min, bounds.max, floor);
  const span = bounds.getSize(new THREE.Vector3()).length();
  return { centre: placed.centre, normal: placed.normal, side: Math.max(placed.side, span) * TRACED_FLOOR_SPREAD, material: floor.material, roughness: floor.roughness, color: floor.color };
}

/** Matte is a rough dielectric; Glossy a dielectric of the floor's roughness; Mirror a metal of it. */
export function tracedFloorMesh(floor: TracedFloor): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshPhysicalMaterial> {
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color().setRGB(floor.color[0] / 255, floor.color[1] / 255, floor.color[2] / 255, THREE.SRGBColorSpace),
    roughness: floor.material === "matte" ? 1 : floor.roughness,
    metalness: floor.material === "mirror" ? 1 : 0,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(floor.side, floor.side), material);
  mesh.position.set(...floor.centre);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...floor.normal));
  mesh.updateMatrixWorld(true);
  return mesh;
}
