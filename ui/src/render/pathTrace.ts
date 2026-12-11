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
interface Internals {
  _lowResPathTracer: { samples: number; material: unknown; target: THREE.WebGLRenderTarget; update(): void };
  _pathTracer: { material: unknown; target: THREE.WebGLRenderTarget };
  isCompiling: boolean;
  _quad: FullScreenQuad & { material: THREE.ShaderMaterial & { map: THREE.Texture | null } };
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

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly hooks: RayTraceHooks,
  ) {
    this.environment = new THREE.WebGLCubeRenderTarget(ENVIRONMENT_PIXELS, { type: THREE.HalfFloatType });
    const tracer = new WebGLPathTracer(renderer);
    tracer.renderDelay = 0;
    tracer.minSamples = 1;
    tracer.fadeDuration = 0;
    tracer.dynamicLowRes = false;
    tracer.lowResScale = FIRST_PASS_SCALE;
    tracer.filterGlossyFactor = 0.5;
    this.inside = tracer as unknown as Internals;
    this.denoiser = new GuidedDenoiser(renderer);
    tracer.rasterizeSceneCallback = () => (this.firstPassReady ? this.drawFirstPass() : hooks.raster());
    tracer.renderToCanvasCallback = (target, drawer, quad) => {
      const shown = quad.material as THREE.Material & { map: THREE.Texture | null };
      const map = shown.map;
      if (this.denoise && this.built && tracer.camera) shown.map = this.denoiser.run(target.texture, target, this.built.scene, tracer.camera, Math.max(tracer.samples, 1));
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

  /** Tiles of one sample: a sample is complete after as many calls of `sample`. */
  get tiles(): number {
    return this.tracer.tiles.x * this.tracer.tiles.y;
  }

  /** The shaders are being compiled: nothing is traced meanwhile. */
  get compiling(): boolean {
    return this.inside.isCompiling;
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
    this.denoise = options.denoise;
    if (tracer.bounces === options.bounces && tracer.renderScale === options.renderScale) return;
    tracer.bounces = options.bounces;
    tracer.transmissiveBounces = options.bounces;
    tracer.renderScale = options.renderScale;
    tracer.reset();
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
    if (view === this.viewKey) return restarted;
    this.viewKey = view;
    this.tracer.setCamera(camera);
    this.denoiser.invalidate();
    return true;
  }

  /**
   * One tile of a sample, and the window drawn from what has been gathered when `show`. Until the
   * first sample at full size is complete, a sample of the whole window at low resolution is
   * traced in one draw and shown in its place.
   */
  sample(show = true): void {
    const tracer = this.tracer;
    tracer.pausePathTracing = false;
    tracer.renderToCanvas = show;
    this.withoutClipping(() => {
      tracer.renderSample();
      const low = this.inside._lowResPathTracer;
      if (!show || tracer.samples >= 1 || low.samples >= 1 || this.inside.isCompiling) return;
      low.material = this.inside._pathTracer.material;
      low.update();
      this.drawFirstPass();
    });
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
    tracer.pausePathTracing = false;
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
    this.tracer.dispose();
    this.denoiser.dispose();
    this.lights.removeFromParent();
    for (const { light } of this.madeLights) light.dispose();
    this.built?.dispose();
    this.environment.dispose();
  }
}
