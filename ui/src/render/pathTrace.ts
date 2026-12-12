// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import type { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { WebGLPathTracer } from "three-gpu-pathtracer";
import { disposeScene, environmentScene } from "../viewport/environments";
import { makeLights, placeLights, type SceneLight, type ViewFrame } from "../viewport/lights";
import { isHdri, loadedHdri } from "../viewport/hdri";
import type { EnvironmentMap } from "../viewport/rendering";
import type { ClipPlane } from "../viewport/viewtools";
import { GuidedDenoiser } from "./denoise";
import { convergedShare, FIRST_PASS_SCALE, rayTraceContentKey, rayTraceScene, tracedFloorMesh, type TracedFloor } from "./rayTraceScene";
import { PassBudget, tilesLeft } from "./tracePacing";

/** Loaded on demand: the path tracer and its shaders stay out of the start of the application. */

const ENVIRONMENT_PIXELS = 256;

const contentKey = (content: TraceContent): string => `${rayTraceContentKey(content.roots, content.clip)}|${JSON.stringify(content.floor)}`;

/** A photograph not yet loaded is drawn black: its key changes once it is there, so the cube is drawn again. */
const environmentKey = (around: TraceScene): string => `${around.map}|${around.up.join(",")}|${around.rotation}|${isHdri(around.map) && loadedHdri(around.map) ? "loaded" : ""}`;

export interface RayTraceHooks {
  /** The window as rasterised, shown until a first image is traced. */
  raster(): void;
  /** What lies behind the faces, drawn before the samples are laid over it: the background and the ground shadow. */
  backdrop(camera: THREE.Camera): void;
}

/** The scene around the faces: Studio's environment and the user lights, placed with `frame`. */
export interface TraceScene {
  intensity: number;
  map: EnvironmentMap;
  /** The environment's up, the floor's normal, and its turn about it in degrees. */
  up: readonly number[];
  rotation: number;
  lights: readonly SceneLight[];
  frame: ViewFrame;
}

/** The faces under `roots`, cut by the world planes of a section view, and the floor when it is traced. */
export interface TraceContent {
  roots: readonly THREE.Object3D[];
  clip: readonly ClipPlane[];
  floor: TracedFloor | null;
}

/** What the tracer is told to do with its samples; the rest of the settings are the window's. */
export interface TraceOptions {
  bounces: number;
  renderScale: number;
  denoise: boolean;
}

/**
 * The tracer's own low resolution pass, for one sample of the whole window in a single draw. The
 * library draws it straight to the canvas without the backdrop, so it is driven from here instead;
 * the names are those of `three-gpu-pathtracer` 0.0.27, pinned.
 */
interface Pass {
  samples: number;
  material: THREE.ShaderMaterial;
  target: THREE.WebGLRenderTarget;
  tiles: THREE.Vector2;
  isCompiling: boolean;
  update(): void;
  dispose(): void;
}

interface Internals {
  _lowResPathTracer: Pass;
  _pathTracer: Pass;
  _colorBackground?: THREE.Texture;
  isCompiling: boolean;
  _quad: FullScreenQuad & { material: THREE.ShaderMaterial & { map: THREE.Texture | null } };
}

/** What the pacing of the tracer last did, published for the visual scenarios and logged at a lost context. */
export interface Pacing {
  /** Pixels a batch may trace now. */
  budget: number;
  /** The last batch: its pixels, the budget it was sized by and the milliseconds the GPU took, -1 while pending. */
  pixels: number;
  sizedBy: number;
  ms: number;
  grid: number;
  /** Pixels of one tile of that grid: a batch is one tile at least. */
  tile: number;
  phase: "first pass" | "samples";
}

/**
 * The library's material keeps its scene in textures it never disposes, the tree of triangles
 * included: each tracer made and dropped would leave them on the card. A texture of a render
 * target is released through it.
 */
function releaseMaterial(material: THREE.ShaderMaterial): void {
  const release = (texture: THREE.Texture) => ((texture as THREE.Texture & { renderTarget?: { dispose(): void } }).renderTarget ?? texture).dispose();
  for (const { value } of Object.values(material.uniforms)) {
    if (!value || typeof value !== "object") continue;
    if ((value as THREE.Texture).isTexture) {
      release(value as THREE.Texture);
      continue;
    }
    if (typeof (value as { dispose?: unknown }).dispose === "function") (value as { dispose(): void }).dispose();
    for (const inner of Object.values(value as object)) if ((inner as THREE.Texture | null)?.isTexture) release(inner as THREE.Texture);
  }
  material.dispose();
}

/**
 * Progressive path tracing of the faces of the window, lit by the environment of Studio. The
 * background is left transparent and the samples laid over the backdrop the window draws, so a
 * parallel view keeps the backdrop Studio shows rather than one colour of the environment.
 */
export class RayTracer {
  private readonly tracer: WebGLPathTracer;
  private readonly inside: Internals;
  private readonly environment: THREE.WebGLCubeRenderTarget;
  private readonly denoiser: GuidedDenoiser;
  private built: { scene: THREE.Scene; dispose(): void } | null = null;
  private readonly lights = new THREE.Group();
  private madeLights: ReturnType<typeof makeLights> = [];
  private contentKey = "";
  private viewKey = "";
  private lightsKey = "";
  private map = "";
  private intensity = Number.NaN;
  private denoise = false;
  private half: { samples: number; pixels: Float32Array } | null = null;
  private readonly lowResMaterial: THREE.ShaderMaterial;
  private readonly budget: PassBudget;
  private fence: WebGLSync | null = null;
  private batch = { at: 0, pixels: 0, sizedBy: 0, ms: 0, grid: 0, tile: 0, phase: "first pass" as Pacing["phase"] };
  /** Samples start again from none at each new run: a denoised image is kept for one count of one run. */
  private run = 0;
  private presentedRun = -1;
  private lastDenoised: { key: string; texture: THREE.Texture } | null = null;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly hooks: RayTraceHooks,
    budget?: number,
  ) {
    this.budget = new PassBudget(budget);
    this.environment = new THREE.WebGLCubeRenderTarget(ENVIRONMENT_PIXELS, { type: THREE.HalfFloatType });
    const tracer = new WebGLPathTracer(renderer);
    tracer.renderDelay = 0;
    tracer.minSamples = 1;
    tracer.fadeDuration = 0;
    tracer.dynamicLowRes = false;
    tracer.lowResScale = FIRST_PASS_SCALE;
    tracer.filterGlossyFactor = 0.5;
    this.inside = tracer as unknown as Internals;
    this.lowResMaterial = this.inside._lowResPathTracer.material;
    this.denoiser = new GuidedDenoiser(renderer);
    tracer.rasterizeSceneCallback = () => (this.firstPassReady ? this.drawFirstPass() : hooks.raster());
    tracer.renderToCanvasCallback = (target, drawer, quad) => {
      const shown = quad.material as THREE.Material & { map: THREE.Texture | null };
      const map = shown.map;
      if (this.denoise && this.built && tracer.camera) shown.map = this.denoised(target, tracer.camera, Math.max(Math.floor(tracer.samples), 1));
      if (tracer.camera) hooks.backdrop(tracer.camera);
      const autoClear = drawer.autoClear;
      drawer.autoClear = false;
      shown.blending = THREE.NormalBlending;
      quad.render(drawer);
      shown.map = map;
      drawer.autoClear = autoClear;
    };
    this.tracer = tracer;
  }

  get samples(): number {
    return Math.floor(this.tracer.samples);
  }

  /** The shaders are being compiled: nothing is traced meanwhile. */
  get compiling(): boolean {
    return this.inside.isCompiling || this.inside._lowResPathTracer.isCompiling;
  }

  get pacing(): Pacing {
    const { pixels, sizedBy, ms, grid, tile, phase } = this.batch;
    return { budget: this.budget.pixels, pixels, sizedBy, ms: this.fence ? -1 : ms, grid, tile, phase };
  }

  /**
   * The denoiser filters the whole image in four full size passes: run at every batch it would
   * cost more than the batch on a small card, so it runs once per sample counted.
   */
  private denoised(target: THREE.WebGLRenderTarget, camera: THREE.Camera, samples: number): THREE.Texture {
    const key = `${this.run}|${samples}|${target.width}x${target.height}`;
    if (this.lastDenoised?.key === key) return this.lastDenoised.texture;
    const texture = this.denoiser.run(target.texture, target, this.built!.scene, camera, samples);
    this.lastDenoised = { key, texture };
    return texture;
  }

  /** Whether the last batch is still on the GPU; once it is done, its time sizes the next. */
  private busy(): boolean {
    const fence = this.fence;
    if (!fence) return false;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) return true;
    gl.deleteSync(fence);
    this.fence = null;
    this.batch.ms = performance.now() - this.batch.at;
    this.budget.observe(this.batch.pixels, this.batch.ms);
    return false;
  }

  /** A traced image is on screen: the first pass at low resolution, or a sample at full size. */
  get shown(): boolean {
    return this.samples >= 1 || this.firstPassReady;
  }

  private get firstPassReady(): boolean {
    return this.inside._lowResPathTracer.samples >= 1;
  }

  /** Takes effect at once, the samples starting again when what is traced changes. */
  configure(options: TraceOptions): void {
    const tracer = this.tracer;
    if (this.denoise !== options.denoise) this.lastDenoised = null;
    this.denoise = options.denoise;
    if (tracer.bounces === options.bounces && tracer.renderScale === options.renderScale) return;
    tracer.bounces = options.bounces;
    tracer.transmissiveBounces = options.bounces;
    tracer.renderScale = options.renderScale;
    tracer.reset();
    this.run++;
  }

  /** Whether `follow` would build the scene again, which takes a while on the main thread for a large assembly. */
  contentChanged(content: TraceContent): boolean {
    return contentKey(content) !== this.contentKey;
  }

  /** The environment rendered into the cube the path tracer turns into its own map; Studio's is prefiltered for rasterising. */
  private drawEnvironment(around: TraceScene): void {
    this.map = environmentKey(around);
    const scene = environmentScene(around.map, around.up, around.rotation);
    const kept = this.renderer.clippingPlanes;
    this.renderer.clippingPlanes = [];
    new THREE.CubeCamera(0.1, 100, this.environment).update(this.renderer, scene);
    this.renderer.clippingPlanes = kept;
    disposeScene(scene);
  }

  /** The user lights placed for the view; true when they changed. */
  private placeLights(around: TraceScene): boolean {
    const placed = around.lights.some(({ on, fixed }) => on && fixed === "observer") ? `${around.frame.centre.toArray().join(",")}|${around.frame.orientation.toArray().join(",")}` : "";
    const key = `${JSON.stringify(around.lights)}|${placed}`;
    if (key === this.lightsKey) return false;
    this.lightsKey = key;
    for (const { light } of this.madeLights) light.dispose();
    this.lights.clear();
    const made = makeLights(around.lights);
    this.madeLights = made;
    for (const { light } of made) {
      this.lights.add(light);
      const target = (light as THREE.DirectionalLight).target;
      if (target) this.lights.add(target);
    }
    placeLights(made, around.frame);
    return true;
  }

  /**
   * Brings the path tracer up to the faces of `content`, the view of `camera` and the scene
   * around them. Returns true when the samples start again: the faces, the environment, the
   * lights, the view or the size of the drawing changed.
   */
  follow(traced: TraceContent, camera: THREE.Camera, around: TraceScene): boolean {
    const content = contentKey(traced);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    camera.updateMatrixWorld();
    const view = `${camera.uuid}|${size.x}x${size.y}|${camera.projectionMatrix.elements.join(",")}|${camera.matrixWorld.elements.join(",")}`;
    const mapChanged = environmentKey(around) !== this.map;
    if (mapChanged) this.drawEnvironment(around);
    const lightsChanged = this.placeLights(around);
    if (content !== this.contentKey) {
      this.contentKey = content;
      this.viewKey = view;
      this.intensity = around.intensity;
      this.built?.dispose();
      const faces = rayTraceScene(traced.roots, traced.clip);
      const floor = traced.floor ? tracedFloorMesh(traced.floor) : null;
      if (floor) faces.scene.add(floor);
      this.built = {
        scene: faces.scene,
        dispose: () => {
          floor?.geometry.dispose();
          floor?.material.dispose();
          faces.dispose();
        },
      };
      this.built.scene.environment = this.environment.texture;
      this.built.scene.environmentIntensity = around.intensity;
      this.built.scene.background = null;
      this.built.scene.add(this.lights);
      this.tracer.setScene(this.built.scene, camera);
      this.denoiser.rebuilt();
      this.run++;
      return true;
    }
    let restarted = false;
    if ((around.intensity !== this.intensity || mapChanged) && this.built) {
      this.intensity = around.intensity;
      this.built.scene.environmentIntensity = around.intensity;
      this.tracer.updateEnvironment();
      restarted = true;
    }
    if (lightsChanged && this.built) {
      this.tracer.updateLights();
      this.tracer.reset();
      restarted = true;
    }
    if (restarted) this.run++;
    if (view === this.viewKey) return restarted;
    this.viewKey = view;
    this.tracer.setCamera(camera);
    this.denoiser.invalidate();
    this.run++;
    return true;
  }

  /**
   * A batch of tiles sized by the budget, and the window drawn from what has been gathered when
   * `show`. Until the first sample at full size is complete, a sample of the whole window at low
   * resolution is traced first, in tiles of the same budget, and shown once whole; the raster
   * stays meanwhile. Nothing is queued while the last batch is on the GPU, a new view included:
   * false then, and the caller draws what it must without tracing.
   */
  sample(show = true): boolean {
    if (this.busy()) return false;
    const tracer = this.tracer;
    const main = this.inside._pathTracer;
    const low = this.inside._lowResPathTracer;
    let pixels = 0;
    this.withoutClipping(() => {
      // Applies a change of size and a restart queued by the library, drawing nothing.
      tracer.pausePathTracing = true;
      tracer.renderToCanvas = false;
      tracer.renderSample();
      const firstPass = show && main.samples < 1 && low.samples < 1;
      const pass = firstPass ? low : main;
      if (firstPass) low.material = main.material;
      const { width, height } = pass.target;
      // The library reads its grid at the start of each sample.
      if (Number.isInteger(pass.samples)) {
        const grid = this.budget.grid(width, height);
        pass.tiles.set(grid, grid);
      }
      const grid = pass.tiles.x;
      const tile = Math.ceil(width / grid) * Math.ceil(height / grid);
      const count = this.budget.tilesPerBatch(width, height, grid, tilesLeft(pass.samples, grid));
      const before = Math.floor(pass.samples);
      for (let i = 0; i < count; i++) {
        pass.update();
        if (this.compiling) break;
        pixels += tile;
      }
      this.batch = { at: 0, pixels, sizedBy: this.budget.pixels, ms: 0, grid, tile, phase: firstPass ? "first pass" : "samples" };
      // The canvas keeps what was last drawn: drawing the window again at each batch would cost a
      // software or small card more than the batch, and would be timed with it.
      if (!show || (this.presentedRun === this.run && Math.floor(pass.samples) === before)) return;
      this.presentedRun = this.run;
      tracer.renderToCanvas = true;
      tracer.renderSample();
    });
    if (pixels > 0) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      this.batch.at = performance.now();
    }
    return true;
  }

  private drawFirstPass(): void {
    const camera = this.tracer.camera;
    if (camera) this.hooks.backdrop(camera);
    const quad = this.inside._quad;
    const material = quad.material;
    const [blending, opacity, map, autoClear] = [material.blending, material.opacity, material.map, this.renderer.autoClear];
    material.map = this.inside._lowResPathTracer.target.texture;
    material.opacity = 1;
    material.blending = THREE.NormalBlending;
    this.renderer.autoClear = false;
    quad.render(this.renderer);
    this.renderer.autoClear = autoClear;
    Object.assign(material, { blending, opacity, map });
  }

  /** The window drawn from the samples gathered, none added. */
  present(): void {
    const tracer = this.tracer;
    tracer.pausePathTracing = true;
    tracer.renderToCanvas = true;
    this.withoutClipping(() => tracer.renderSample());
  }

  /** The planes of a section view would cut the full screen quads the samples are drawn with. */
  private withoutClipping(draw: () => void): void {
    const kept = this.renderer.clippingPlanes;
    this.renderer.clippingPlanes = [];
    try {
      draw();
    } finally {
      this.renderer.clippingPlanes = kept;
    }
  }

  /** The next `follow` starts again whatever it finds. */
  forget(): void {
    this.viewKey = "";
    this.half = null;
    this.run++;
  }

  /**
   * Whether the share `ratio` of the pixels the faces cover is within `noise` of its mean, read at
   * a count of samples twice that of the last call: see `convergedShare`. Called at each power of
   * two, the image is read in full each time.
   */
  converged(noise: number, ratio: number): boolean {
    const target = this.inside._pathTracer.target;
    const pixels = new Float32Array(target.width * target.height * 4);
    this.renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, pixels);
    const half = this.half;
    this.half = { samples: this.samples, pixels };
    return half !== null && half.samples * 2 === this.samples && convergedShare(half.pixels, pixels, noise) >= ratio;
  }

  dispose(): void {
    const { _pathTracer: main, _lowResPathTracer: low, _colorBackground: background } = this.inside;
    const materials = new Set([main.material, low.material, this.lowResMaterial]);
    this.tracer.dispose();
    low.dispose();
    for (const material of materials) releaseMaterial(material);
    background?.dispose();
    if (this.fence) (this.renderer.getContext() as WebGL2RenderingContext).deleteSync(this.fence);
    this.fence = null;
    this.denoiser.dispose();
    this.lights.removeFromParent();
    for (const { light } of this.madeLights) light.dispose();
    this.built?.dispose();
    this.environment.dispose();
  }
}
