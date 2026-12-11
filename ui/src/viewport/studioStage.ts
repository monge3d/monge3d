// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { HorizontalBlurShader } from "three/addons/shaders/HorizontalBlurShader.js";
import { VerticalBlurShader } from "three/addons/shaders/VerticalBlurShader.js";
import type { Rgb } from "../theme";
import { isHdri } from "./hdri";
import { floorNormal, floorReflection, groundPlacement, studioEnvironment, type FloorSettings, type StudioScene } from "./rendering";

const SHADOW_PIXELS = 512;
const SHADOW_DARKNESS = 0.85;
const BACKDROP_FOV = 50;
/** The reflecting square, as wide as this many grounds of the shadow: it fades out before its edges. */
const REFLECTION_SPREAD = 3;

/**
 * The floor's reflection of the part, drawn over the backdrop: the image of a camera mirrored by the floor,
 * projected back on the floor's square. Where nothing is reflected the square is clear, so that the
 * backdrop stays the floor as for the Shadow Catcher.
 */
const reflectionShader = {
  vertexShader: `uniform mat4 textureMatrix;
varying vec4 projected;
varying vec2 local;
void main() {
  local = uv - 0.5;
  vec4 world = modelMatrix * vec4(position, 1.0);
  projected = textureMatrix * world;
  gl_Position = projectionMatrix * viewMatrix * world;
}`,
  fragmentShader: `uniform sampler2D image;
uniform vec3 tint;
uniform float strength;
uniform float blur;
varying vec4 projected;
varying vec2 local;
void main() {
  vec2 at = projected.xy / projected.w;
  vec4 sum = texture2D(image, at);
  if (blur > 0.0) {
    for (int k = 0; k < 8; k++) {
      float angle = float(k) * 0.7853982;
      sum += texture2D(image, at + vec2(cos(angle), sin(angle)) * blur);
      sum += texture2D(image, at + vec2(cos(angle + 0.3926991), sin(angle + 0.3926991)) * blur * 0.5);
    }
    sum /= 17.0;
  }
  float fade = 1.0 - smoothstep(0.2, 0.5, length(local));
  gl_FragColor = vec4(sum.rgb / max(sum.a, 0.001) * tint, sum.a * strength * fade);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
};

/**
 * What only Studio draws: the environment, the backdrop behind the part and the ground shadow.
 *
 * The backdrop is always a flat texture of the main scene, never a background cube: three draws a
 * cube background around the camera, which a parallel camera framing a large part shows as a speck,
 * and the transmission of glass sees only what the scene's own background holds.
 *
 * The ground shadow is a contact shadow: the casters seen from the ground upwards, darker the nearer
 * they are, then blurred. It hangs on the part, not on the view, so it is drawn again only when what
 * casts it moves or changes.
 */
const isFaces = (object: THREE.Object3D): boolean => (object as THREE.Mesh).isMesh === true && !(object as { isLineSegments2?: boolean }).isLineSegments2;

export class StudioStage {
  private environment: THREE.WebGLRenderTarget;
  private readonly ground: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly shadowTarget = new THREE.WebGLRenderTarget(SHADOW_PIXELS, SHADOW_PIXELS);
  private readonly blurTarget = new THREE.WebGLRenderTarget(SHADOW_PIXELS, SHADOW_PIXELS);
  private readonly shadowCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly blurPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1));
  private readonly horizontalBlur = new THREE.ShaderMaterial({ ...HorizontalBlurShader, uniforms: THREE.UniformsUtils.clone(HorizontalBlurShader.uniforms), depthTest: false, side: THREE.DoubleSide });
  private readonly verticalBlur = new THREE.ShaderMaterial({ ...VerticalBlurShader, uniforms: THREE.UniformsUtils.clone(VerticalBlurShader.uniforms), depthTest: false, side: THREE.DoubleSide });
  /** The casters' height above the ground as darkness, nearest darkest; transparent where nothing is. */
  private readonly depthMaterial = new THREE.ShaderMaterial({
    uniforms: { darkness: { value: SHADOW_DARKNESS } },
    vertexShader: `#include <common>
varying float height;
void main() {
  #include <begin_vertex>
  #include <project_vertex>
  height = gl_Position.z / gl_Position.w * 0.5 + 0.5;
}`,
    fragmentShader: `uniform float darkness;
varying float height;
void main() {
  gl_FragColor = vec4(vec3(0.0), (1.0 - height) * darkness);
}`,
    side: THREE.DoubleSide,
  });
  private readonly backdropScene = new THREE.Scene();
  private readonly backdropCamera = new THREE.PerspectiveCamera(BACKDROP_FOV, 1, 0.1, 10);
  private backdropTarget: THREE.WebGLRenderTarget | null = null;
  private gradient: { key: string; texture: THREE.CanvasTexture } | null = null;
  private settings: StudioScene;
  private floor: FloorSettings;
  private shadowStale = false;
  private readonly reflection = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      ...reflectionShader,
      uniforms: { image: { value: null }, textureMatrix: { value: new THREE.Matrix4() }, tint: { value: new THREE.Color(1, 1, 1) }, strength: { value: 1 }, blur: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  private readonly reflectionTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  private readonly mirrored = { perspective: new THREE.PerspectiveCamera(), orthographic: new THREE.OrthographicCamera() };
  /** How far past the camera's far plane the part's mirror image may lie. */
  private reach = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly casters: readonly THREE.Object3D[],
    settings: StudioScene,
    floor: FloorSettings,
  ) {
    this.settings = settings;
    this.floor = floor;
    this.environment = this.makeEnvironment();
    for (const target of [this.shadowTarget, this.blurTarget]) target.texture.generateMipmaps = false;
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.shadowTarget.texture, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.ground.renderOrder = -1;
    this.ground.visible = false;
    scene.add(this.ground);
    this.shadowCamera.add(this.blurPlane);
    this.blurPlane.visible = false;
    this.backdropScene.background = this.environment.texture;
    this.reflection.renderOrder = -2;
    this.reflection.visible = false;
    this.reflection.userData.untraced = true;
    scene.add(this.reflection);
    this.apply();
  }

  private makeEnvironment(): THREE.WebGLRenderTarget {
    return studioEnvironment(this.renderer, this.settings.map, floorNormal(this.floor), this.settings.rotation);
  }

  /** The environment rendered again: its image was loaded, or its up or rotation changed. */
  refreshEnvironment(): void {
    this.environment.dispose();
    this.environment = this.makeEnvironment();
    this.backdropScene.background = this.environment.texture;
    this.apply();
  }

  setScene(settings: StudioScene): void {
    const shadowChanged = settings.groundShadow !== this.settings.groundShadow;
    const lit = settings.map !== this.settings.map || settings.rotation !== this.settings.rotation;
    this.settings = settings;
    if (lit) this.refreshEnvironment();
    else this.apply();
    if (shadowChanged) this.shadowStale = true;
  }

  /** The floor of the part: the shadow lies on it and the environment's up is its normal. */
  setFloor(floor: FloorSettings): void {
    const turned = floorNormal(floor).join(",") !== floorNormal(this.floor).join(",");
    this.floor = floor;
    if (turned) this.refreshEnvironment();
    this.shadowStale = true;
  }

  get groundShown(): boolean {
    return this.ground.visible;
  }

  get reflectionShown(): boolean {
    return this.reflection.visible;
  }

  /** The ground shadow alone, over what the target holds: ray tracing lays its samples over it. */
  drawGround(camera: THREE.Camera): void {
    if (!this.ground.visible) return;
    const autoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.render(this.ground, camera);
    this.renderer.autoClear = autoClear;
  }

  private apply(): void {
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = this.settings.environment;
    this.backdropScene.backgroundIntensity = this.settings.environment;
    // A photograph is shown sharp behind the part; a generated room would show its panels.
    this.backdropScene.backgroundBlurriness = isHdri(this.settings.map) ? 0 : 0.5;
  }

  /** Lays the ground under `bounds` and asks for the shadow to be drawn again before the next frame. */
  place(bounds: THREE.Box3): void {
    const shown = this.settings.groundShadow && this.floor.on && !bounds.isEmpty();
    const look = bounds.isEmpty() ? null : floorReflection(this.floor);
    this.ground.visible = shown;
    this.reflection.visible = look !== null;
    if (!shown && !look) return;
    const placed = groundPlacement(bounds.min, bounds.max, this.floor);
    const [x, y, z] = placed.centre;
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...placed.normal));
    if (look) {
      this.reflection.position.set(x, y, z);
      this.reflection.quaternion.copy(turn);
      this.reflection.scale.set(placed.side * REFLECTION_SPREAD, placed.side * REFLECTION_SPREAD, 1);
      this.reflection.updateMatrixWorld();
      const uniforms = this.reflection.material.uniforms;
      const [r, g, b] = look.tinted ? this.floor.color : [255, 255, 255];
      (uniforms.tint!.value as THREE.Color).setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
      uniforms.strength!.value = look.strength;
      uniforms.blur!.value = look.blur;
      this.reach = 2 * placed.depth;
    }
    if (!shown) return;
    this.ground.position.set(x, y, z);
    this.ground.quaternion.copy(turn);
    // Looking up from the ground, the camera's up is the floor's -Y: the ground's texture is flipped in Y to match.
    this.ground.scale.set(placed.side, -placed.side, 1);
    this.shadowCamera.quaternion.copy(turn).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI));
    const half = placed.side / 2;
    const camera = this.shadowCamera;
    [camera.left, camera.right, camera.bottom, camera.top] = [-half, half, -half, half];
    camera.near = 0;
    camera.far = placed.depth;
    camera.position.set(x, y, z);
    camera.updateProjectionMatrix();
    this.blurPlane.position.set(0, 0, -placed.depth / 2);
    this.blurPlane.scale.set(placed.side, placed.side, 1);
    camera.updateMatrixWorld(true);
    this.shadowStale = true;
  }

  /** What casts the shadow moved: it is drawn again before the next frame. */
  castersMoved(): void {
    if (this.ground.visible) this.shadowStale = true;
  }

  /**
   * Before a frame of the main scene: the shadow if stale, then the backdrop. `backdrop` false leaves
   * the scene without one, for an image on white or transparent.
   */
  prepare(view: { orientation: THREE.Quaternion; aspect: number; camera?: THREE.Camera; clip?: THREE.Plane[] }, backdrop: boolean, window: { top: Rgb; bottom: Rgb }): void {
    if (this.shadowStale && this.ground.visible) this.drawShadow();
    this.shadowStale = false;
    if (this.reflection.visible && view.camera) this.reflect(view.camera, view.clip ?? []);
    if (!backdrop) this.scene.background = null;
    else if (this.settings.background === "environment") this.scene.background = this.drawBackdrop(view);
    else this.scene.background = this.windowGradient(window);
  }

  /**
   * Before a frame drawn by `camera`: the part as the camera mirrored by the floor sees it. The mirrored camera
   * looks up through the floor, so what lies under the floor is clipped away by a plane rather than by an
   * oblique near plane, which suits a parallel camera too. Drawn apart from the frame, never inside it: the
   * renderer projects its clipping planes once per frame, by the camera of that frame.
   */
  private reflect(camera: THREE.Camera, clip: THREE.Plane[]): void {
    const renderer = this.renderer;
    camera.updateMatrixWorld();
    const normal = new THREE.Vector3(...floorNormal(this.floor));
    const centre = this.reflection.position;
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const ortho = (camera as THREE.OrthographicCamera).isOrthographicCamera === true;
    const forward = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
    // From under the floor, or along it, the reflection is not seen.
    if ((ortho ? -forward.dot(normal) : eye.clone().sub(centre).dot(normal)) <= 1e-6) {
      this.reflection.material.uniforms.strength!.value = 0;
      return;
    }
    this.reflection.material.uniforms.strength!.value = floorReflection(this.floor)?.strength ?? 0;
    const mirror = (point: THREE.Vector3) => point.sub(normal.clone().multiplyScalar(2 * point.clone().sub(centre).dot(normal)));
    const virtual = ortho ? this.mirrored.orthographic.copy(camera as THREE.OrthographicCamera, false) : this.mirrored.perspective.copy(camera as THREE.PerspectiveCamera, false);
    virtual.far += this.reach;
    virtual.updateProjectionMatrix();
    virtual.position.copy(mirror(eye.clone()));
    virtual.up.set(0, 1, 0).transformDirection(camera.matrixWorld).reflect(normal);
    virtual.lookAt(mirror(eye.clone().add(forward)));
    virtual.updateMatrixWorld(true);

    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (this.reflectionTarget.width !== size.x || this.reflectionTarget.height !== size.y) this.reflectionTarget.setSize(size.x, size.y);
    const uniforms = this.reflection.material.uniforms;
    (uniforms.textureMatrix!.value as THREE.Matrix4).set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(virtual.projectionMatrix).multiply(virtual.matrixWorldInverse);
    uniforms.image!.value = this.reflectionTarget.texture;

    const scene = this.scene;
    const kept = { target: renderer.getRenderTarget(), clipping: renderer.clippingPlanes, background: scene.background, colour: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha() };
    const floor = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, centre);
    // Only the part is reflected: datums, markers and lights stay out of the floor.
    const hidden = scene.children.filter((child) => child.visible && !this.casters.includes(child));
    for (const child of hidden) child.visible = false;
    scene.background = null;
    renderer.clippingPlanes = [...clip, floor];
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.reflectionTarget);
    renderer.clear();
    renderer.render(scene, virtual);
    renderer.setRenderTarget(kept.target);
    renderer.setClearColor(kept.colour, kept.alpha);
    renderer.clippingPlanes = kept.clipping;
    scene.background = kept.background;
    for (const child of hidden) child.visible = true;
  }

  private drawShadow(): void {
    const renderer = this.renderer;
    const kept = { target: renderer.getRenderTarget(), clipping: renderer.clippingPlanes, background: this.scene.background, override: this.scene.overrideMaterial, colour: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha() };
    const hidden = this.scene.children.filter((child) => child.visible && !this.casters.includes(child));
    // Edges and markers would print as lines or as the quads of wide lines: only faces cast.
    for (const caster of this.casters) caster.traverse((object) => void (object.visible && object !== caster && !isFaces(object) && hidden.push(object)));
    for (const child of hidden) child.visible = false;
    this.scene.background = null;
    this.scene.overrideMaterial = this.depthMaterial;
    renderer.clippingPlanes = [];
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.shadowTarget);
    renderer.clear();
    renderer.render(this.scene, this.shadowCamera);
    this.scene.overrideMaterial = kept.override;
    for (const child of hidden) child.visible = true;
    this.blur(3);
    this.blur(1.2);
    renderer.setRenderTarget(kept.target);
    renderer.setClearColor(kept.colour, kept.alpha);
    renderer.clippingPlanes = kept.clipping;
    this.scene.background = kept.background;
  }

  private blur(amount: number): void {
    const renderer = this.renderer;
    this.blurPlane.visible = true;
    this.blurPlane.material = this.horizontalBlur;
    this.horizontalBlur.uniforms.tDiffuse!.value = this.shadowTarget.texture;
    this.horizontalBlur.uniforms.h!.value = amount / 256;
    renderer.setRenderTarget(this.blurTarget);
    renderer.render(this.blurPlane, this.shadowCamera);
    this.blurPlane.material = this.verticalBlur;
    this.verticalBlur.uniforms.tDiffuse!.value = this.blurTarget.texture;
    this.verticalBlur.uniforms.v!.value = amount / 256;
    renderer.setRenderTarget(this.shadowTarget);
    renderer.render(this.blurPlane, this.shadowCamera);
    this.blurPlane.visible = false;
  }

  /** The environment seen through a lens of fixed angle turned as the view is, whatever the projection. */
  private drawBackdrop(view: { orientation: THREE.Quaternion; aspect: number }): THREE.Texture {
    const renderer = this.renderer;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (!this.backdropTarget || this.backdropTarget.width !== size.x || this.backdropTarget.height !== size.y) {
      this.backdropTarget?.dispose();
      this.backdropTarget = new THREE.WebGLRenderTarget(size.x, size.y, { depthBuffer: false });
    }
    this.backdropCamera.aspect = view.aspect;
    this.backdropCamera.quaternion.copy(view.orientation);
    this.backdropCamera.updateProjectionMatrix();
    this.backdropCamera.updateMatrixWorld();
    const kept = renderer.getRenderTarget();
    renderer.setRenderTarget(this.backdropTarget);
    renderer.render(this.backdropScene, this.backdropCamera);
    renderer.setRenderTarget(kept);
    return this.backdropTarget.texture;
  }

  private windowGradient({ top, bottom }: { top: Rgb; bottom: Rgb }): THREE.Texture {
    const key = `${top.join(",")}|${bottom.join(",")}`;
    if (this.gradient?.key === key) return this.gradient.texture;
    this.gradient?.texture.dispose();
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [2, 256];
    const context = canvas.getContext("2d")!;
    const fill = context.createLinearGradient(0, 0, 0, canvas.height);
    fill.addColorStop(0, `rgb(${top.join(", ")})`);
    fill.addColorStop(1, `rgb(${bottom.join(", ")})`);
    context.fillStyle = fill;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.gradient = { key, texture };
    return texture;
  }

  dispose(): void {
    this.ground.removeFromParent();
    this.ground.geometry.dispose();
    this.ground.material.dispose();
    this.reflection.removeFromParent();
    this.reflection.geometry.dispose();
    this.reflection.material.dispose();
    this.reflectionTarget.dispose();
    this.blurPlane.geometry.dispose();
    for (const material of [this.horizontalBlur, this.verticalBlur, this.depthMaterial]) material.dispose();
    for (const target of [this.shadowTarget, this.blurTarget, this.environment, this.backdropTarget]) target?.dispose();
    this.gradient?.texture.dispose();
    this.scene.environment = null;
    this.scene.background = null;
  }
}
