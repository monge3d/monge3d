// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

/**
 * An edge-avoiding a-trous wavelet filter (Dammertz et al., HPG 2010): passes of a 5 by 5 B3 spline
 * kernel whose taps spread 1, 2, 4, 8 pixels apart, each tap weighed down where its normal, depth or
 * albedo differ from the centre's or its colour differs more than the noise left at that many samples.
 */
export const ATROUS_KERNEL = [1 / 16, 1 / 4, 3 / 8, 1 / 4, 1 / 16];
export const ATROUS_PASSES = 4;

export const atrousSteps = (passes = ATROUS_PASSES): number[] => Array.from({ length: passes }, (_, pass) => 2 ** pass);

/** The colour difference a tap may have at pass `pass` after `samples`: the noise falls as one over the root of the samples, and each pass sees a smoother image. */
export function colourSigma(samples: number, pass: number): number {
  return (1.5 / Math.sqrt(Math.max(samples, 1))) * 2 ** -pass;
}

export interface Tap {
  /** The cosine of the angle between the two normals. */
  normalCosine: number;
  /** The depth difference relative to the centre's depth. */
  depth: number;
  albedo: number;
  colour: number;
}

export const NORMAL_POWER = 64;
export const DEPTH_SIGMA = 0.01;
export const ALBEDO_SIGMA = 0.1;

/** The weight of a tap before the kernel's, as the shader computes it. */
export function edgeWeight(tap: Tap, step: number, sigma: number): number {
  const normal = Math.max(tap.normalCosine, 0) ** NORMAL_POWER;
  return normal * Math.exp(-Math.abs(tap.depth) / (DEPTH_SIGMA * step)) * Math.exp(-(tap.albedo * tap.albedo) / ALBEDO_SIGMA) * Math.exp(-tap.colour / Math.max(sigma, 1e-4));
}

const kernel = ATROUS_KERNEL.map((k) => k.toFixed(6)).join(", ");

const filterMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: { colourMap: { value: null }, guideMap: { value: null }, albedoMap: { value: null }, texel: { value: new THREE.Vector2() }, step: { value: 1 }, sigma: { value: 1 } },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: `uniform sampler2D colourMap, guideMap, albedoMap;
uniform vec2 texel;
uniform float step, sigma;
varying vec2 vUv;
const float kernel[5] = float[5](${kernel});
void main() {
  vec4 colour = texture2D(colourMap, vUv);
  vec4 guide = texture2D(guideMap, vUv);
  vec3 albedo = texture2D(albedoMap, vUv).rgb;
  if (guide.w <= 0.0) { gl_FragColor = colour; return; }
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) {
    vec2 at = vUv + vec2(float(i), float(j)) * step * texel;
    vec4 c = texture2D(colourMap, at);
    vec4 g = texture2D(guideMap, at);
    if (g.w <= 0.0) continue;
    vec3 a = texture2D(albedoMap, at).rgb;
    float w = kernel[i + 2] * kernel[j + 2];
    w *= pow(max(dot(guide.xyz, g.xyz), 0.0), ${NORMAL_POWER.toFixed(1)});
    w *= exp(-abs(g.w - guide.w) / (${DEPTH_SIGMA} * guide.w * step));
    vec3 da = a - albedo;
    w *= exp(-dot(da, da) / ${ALBEDO_SIGMA});
    w *= exp(-length(c.rgb - colour.rgb) / max(sigma, 1e-4));
    sum += c * w;
    total += w;
  }
  gl_FragColor = total > 0.0 ? sum / total : colour;
}`,
    depthTest: false,
    depthWrite: false,
  });

/** View space normal and depth along the view; w 0 where no face is. */
const guideMaterial = () =>
  new THREE.ShaderMaterial({
    vertexShader: `#include <common>
varying vec3 viewNormal;
varying float depth;
void main() {
  viewNormal = normalize(normalMatrix * normal);
  vec4 placed = modelViewMatrix * vec4(position, 1.0);
  depth = -placed.z;
  gl_Position = projectionMatrix * placed;
}`,
    fragmentShader: `varying vec3 viewNormal;
varying float depth;
void main() {
  vec3 n = normalize(viewNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  gl_FragColor = vec4(n, max(depth, 1e-6));
}`,
    side: THREE.DoubleSide,
  });

const floatTarget = (width: number, height: number) => new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: true, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });

/**
 * Filters the samples gathered with the faces' normals, depths and albedos as guides, drawn by
 * rasterising the traced scene once per view. The path tracer's camera of a parallel view looks
 * from far enough that every depth is positive.
 */
export class GuidedDenoiser {
  private readonly quad = new FullScreenQuad();
  private readonly filter = filterMaterial();
  private readonly guide = guideMaterial();
  private readonly albedos = new Map<THREE.Material, THREE.MeshBasicMaterial>();
  private targets: { guide: THREE.WebGLRenderTarget; albedo: THREE.WebGLRenderTarget; ping: THREE.WebGLRenderTarget; pong: THREE.WebGLRenderTarget } | null = null;
  private stale = true;

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** The view or what is traced changed: the guides are drawn again before the next filtering. */
  invalidate(): void {
    this.stale = true;
  }

  /** The traced scene was built again: its materials are new. */
  rebuilt(): void {
    for (const material of this.albedos.values()) material.dispose();
    this.albedos.clear();
    this.stale = true;
  }

  /** The filtered image of `noisy`, of its size. */
  run(noisy: THREE.Texture, size: { width: number; height: number }, scene: THREE.Scene, camera: THREE.Camera, samples: number): THREE.Texture {
    const renderer = this.renderer;
    const { width, height } = size;
    if (!this.targets || this.targets.ping.width !== width || this.targets.ping.height !== height) {
      this.disposeTargets();
      this.targets = { guide: floatTarget(width, height), albedo: floatTarget(width, height), ping: floatTarget(width, height), pong: floatTarget(width, height) };
      this.stale = true;
    }
    const targets = this.targets;
    const kept = { target: renderer.getRenderTarget(), colour: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), autoClear: renderer.autoClear, background: scene.background, override: scene.overrideMaterial };
    renderer.autoClear = true;
    renderer.setClearColor(0x000000, 0);
    if (this.stale) {
      scene.background = null;
      scene.overrideMaterial = this.guide;
      renderer.setRenderTarget(targets.guide);
      renderer.render(scene, camera);
      scene.overrideMaterial = null;
      this.withAlbedos(scene, () => {
        renderer.setRenderTarget(targets.albedo);
        renderer.render(scene, camera);
      });
      this.stale = false;
    }
    const uniforms = this.filter.uniforms;
    uniforms.guideMap!.value = targets.guide.texture;
    uniforms.albedoMap!.value = targets.albedo.texture;
    uniforms.texel!.value.set(1 / width, 1 / height);
    this.quad.material = this.filter;
    let source = noisy;
    let output = targets.ping;
    for (const [pass, step] of atrousSteps().entries()) {
      uniforms.colourMap!.value = source;
      uniforms.step!.value = step;
      uniforms.sigma!.value = colourSigma(samples, pass);
      renderer.setRenderTarget(output);
      this.quad.render(renderer);
      source = output.texture;
      output = output === targets.ping ? targets.pong : targets.ping;
    }
    renderer.setRenderTarget(kept.target);
    renderer.setClearColor(kept.colour, kept.alpha);
    renderer.autoClear = kept.autoClear;
    scene.background = kept.background;
    scene.overrideMaterial = kept.override;
    return source;
  }

  private withAlbedos(scene: THREE.Scene, draw: () => void): void {
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      swapped.push([mesh, mesh.material]);
      const albedo = (material: THREE.Material) => {
        let flat = this.albedos.get(material);
        if (!flat) {
          flat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
          this.albedos.set(material, flat);
        }
        const colour = (material as THREE.MeshStandardMaterial).color;
        if (colour) flat.color.copy(colour);
        return flat;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(albedo) : albedo(mesh.material);
    });
    try {
      draw();
    } finally {
      for (const [mesh, material] of swapped) mesh.material = material;
    }
  }

  private disposeTargets(): void {
    if (!this.targets) return;
    for (const target of Object.values(this.targets)) target.dispose();
    this.targets = null;
  }

  dispose(): void {
    this.disposeTargets();
    this.filter.dispose();
    this.guide.dispose();
    for (const material of this.albedos.values()) material.dispose();
    this.albedos.clear();
    this.quad.dispose();
  }
}
