// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { RayTraceTimes } from "./rayTraceTimes";

export interface ProbeResult {
  renderer: string | null;
  parallelCompile: boolean;
  phases: ReturnType<RayTraceTimes["phases"]>;
  summary: string;
  error?: string;
}

const LIMIT_MS = 230000;

/**
 * The phases of Ray Traced Studio up to its first image on a fixed small scene, in a window of its
 * own that is never shown: what the desktop shell's `--gpu-report` measures on a machine.
 */
export async function probeRayTrace(): Promise<ProbeResult> {
  const times = new RayTraceTimes();
  const canvas = document.createElement("canvas");
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, powerPreference: "high-performance" });
  renderer.setSize(640, 400, false);
  const gl = renderer.getContext();
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name: unknown = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  const result = (error?: string): ProbeResult => ({ renderer: typeof name === "string" ? name : null, parallelCompile: gl.getExtension("KHR_parallel_shader_compile") !== null, phases: times.phases(), summary: times.summary(), ...(error ? { error } : {}) });
  try {
    const { RayTracer } = await import("./pathTrace");
    const tracer = new RayTracer(renderer, { raster: () => {}, backdrop: () => {} });
    tracer.configure({ bounces: 8, renderScale: 1, denoise: false });
    times.mark("load");
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.TorusKnotGeometry(1, 0.3, 256, 32), new THREE.MeshStandardMaterial({ color: 0xb87333, metalness: 1, roughness: 0.3 })));
    root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshPhysicalMaterial({ color: 0xffffff, transmission: 1, roughness: 0.05 })));
    root.updateMatrixWorld(true);
    const camera = new THREE.PerspectiveCamera(40, 640 / 400, 0.1, 100);
    camera.position.set(4, 3, 5);
    camera.lookAt(0, 0, 0);
    tracer.follow({ roots: [root], clip: [], floor: null }, camera, { intensity: 1, map: "room", up: [0, 0, 1], rotation: 0, lights: [], frame: { centre: new THREE.Vector3(), orientation: camera.quaternion.clone() } });
    times.mark("scene");
    const deadline = performance.now() + LIMIT_MS;
    while (!tracer.shown) {
      if (performance.now() > deadline) return result(`no image within ${LIMIT_MS / 1000} s`);
      if (gl.isContextLost()) return result("graphics context lost");
      tracer.sample();
      if (!tracer.compiling) times.mark("compile");
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    gl.finish();
    times.mark("first");
    tracer.dispose();
    return result();
  } catch (error) {
    return result(error instanceof Error ? error.message : String(error));
  } finally {
    renderer.dispose();
  }
}
