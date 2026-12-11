// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { isHdri, loadedHdri } from "./hdri";
import type { EnvironmentMap, GeneratedMap } from "./rendering";

/** Above 1 on purpose: environments are rendered into half float targets, and a light source must outshine what it lights. */
const SOFTBOX_RADIANCE = 7;
const SUN_RADIANCE = 60;
/** World z is up for the part and its ground: the sky's horizon lies in the XY plane. */
const SUN_DIRECTION = new THREE.Vector3(0.45, -0.55, 0.7).normalize();

function emitter(geometry: THREE.BufferGeometry, radiance: number): THREE.Mesh {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
  material.color.setScalar(radiance);
  return new THREE.Mesh(geometry, material);
}

function dome(fragment: string): THREE.Mesh {
  return new THREE.Mesh(
    new THREE.SphereGeometry(20, 64, 32),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: false,
      vertexShader: "varying vec3 direction; void main() { direction = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying vec3 direction; void main() { float up = normalize(direction).z; ${fragment} }`,
    }),
  );
}

function softbox(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(dome("gl_FragColor = vec4(vec3(0.025 + 0.03 * max(up, 0.0)), 1.0);"));
  const top = emitter(new THREE.PlaneGeometry(8, 4), SOFTBOX_RADIANCE);
  top.position.set(0, 0, 8);
  const left = emitter(new THREE.PlaneGeometry(2, 6), SOFTBOX_RADIANCE * 0.6);
  left.position.set(-8, 2, 2);
  left.lookAt(0, 0, 0);
  const right = emitter(new THREE.PlaneGeometry(2, 6), SOFTBOX_RADIANCE * 0.4);
  right.position.set(8, -3, 3);
  right.lookAt(0, 0, 0);
  scene.add(top, left, right);
  return scene;
}

function sky(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(
    dome(`vec3 zenith = vec3(0.16, 0.34, 0.82), horizon = vec3(0.86, 0.9, 0.98), ground = vec3(0.3, 0.28, 0.25);
    vec3 colour = up > 0.0 ? mix(horizon, zenith, pow(up, 0.55)) : mix(horizon * 0.55, ground, pow(-up, 0.35));
    gl_FragColor = vec4(colour * 1.3, 1.0);`),
  );
  const sun = emitter(new THREE.SphereGeometry(0.6, 16, 8), SUN_RADIANCE);
  sun.position.copy(SUN_DIRECTION).multiplyScalar(15);
  scene.add(sun);
  return scene;
}

/** A white seamless studio: a bright even dome, one broad panel above to give the faces their shading. */
function cyclorama(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(dome("gl_FragColor = vec4(vec3(0.82 + 0.12 * max(up, 0.0)), 1.0);"));
  const top = emitter(new THREE.PlaneGeometry(10, 10), SOFTBOX_RADIANCE * 0.5);
  top.position.set(0, 0, 9);
  scene.add(top);
  return scene;
}

/** A dim hall lit by rows of strips under its roof, and a bright opening on one side. */
function warehouse(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(dome("gl_FragColor = vec4(vec3(0.06, 0.055, 0.05) + vec3(0.05) * max(up, 0.0), 1.0);"));
  for (let row = -2; row <= 2; row++) {
    for (const x of [-4, 4]) {
      const strip = emitter(new THREE.PlaneGeometry(0.4, 3), SOFTBOX_RADIANCE * 0.8);
      strip.position.set(x, row * 3.5, 9);
      scene.add(strip);
    }
  }
  const opening = emitter(new THREE.PlaneGeometry(8, 5), SOFTBOX_RADIANCE * 0.35);
  opening.position.set(0, 14, 2);
  opening.lookAt(0, 0, 2);
  scene.add(opening);
  return scene;
}

/** A low warm sun over an orange horizon. */
function sunset(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(
    dome(`vec3 zenith = vec3(0.18, 0.22, 0.45), horizon = vec3(1.0, 0.55, 0.28), ground = vec3(0.16, 0.12, 0.1);
    vec3 colour = up > 0.0 ? mix(horizon, zenith, pow(up, 0.4)) : mix(horizon * 0.4, ground, pow(-up, 0.3));
    gl_FragColor = vec4(colour, 1.0);`),
  );
  const sun = emitter(new THREE.SphereGeometry(0.7, 16, 8), 1);
  (sun.material as THREE.MeshBasicMaterial).color.setRGB(SUN_RADIANCE * 0.6, SUN_RADIANCE * 0.38, SUN_RADIANCE * 0.18);
  sun.position.set(-0.6, -0.75, 0.12).normalize().multiplyScalar(15);
  scene.add(sun);
  return scene;
}

/**
 * A photographed environment on a dome: the image is sampled by direction as three maps an
 * equirectangular image, its up (the image's y) turned to the dome's z. Black until the file is loaded.
 */
function photograph(texture: THREE.Texture | null): THREE.Scene {
  const scene = new THREE.Scene();
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    uniforms: { map: { value: texture } },
    vertexShader: "varying vec3 direction; void main() { direction = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `uniform sampler2D map; varying vec3 direction;
    void main() {
      vec3 d = normalize(direction);
      vec3 yUp = vec3(d.x, d.z, -d.y);
      vec2 uv = vec2(atan(yUp.z, yUp.x) * 0.15915494 + 0.5, asin(clamp(yUp.y, -1.0, 1.0)) * 0.31830989 + 0.5);
      gl_FragColor = vec4(texture2D(map, uv).rgb, 1.0);
    }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 64, 32), material));
  return scene;
}

const BUILT: Record<Exclude<GeneratedMap, "room">, () => THREE.Scene> = { softbox, sky, cyclorama, warehouse, sunset };

/**
 * The scene an environment is rendered from, around the origin, turned by `rotation` degrees about
 * its z, then its z turned to `up`, the floor's normal. The room is a closed box lit from every side:
 * it is left as three builds it.
 */
export function environmentScene(map: EnvironmentMap, up: readonly number[] = [0, 0, 1], rotation = 0): THREE.Scene {
  if (map === "room") return new RoomEnvironment();
  const scene = isHdri(map) ? photograph(loadedHdri(map)) : BUILT[map]();
  const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(up[0], up[1], up[2]).normalize());
  scene.quaternion.copy(turn.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (rotation * Math.PI) / 180)));
  scene.updateMatrixWorld(true);
  return scene;
}

export function disposeScene(scene: THREE.Scene): void {
  if (scene instanceof RoomEnvironment) return scene.dispose();
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  });
}
