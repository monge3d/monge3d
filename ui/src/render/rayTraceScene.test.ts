// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { describe, expect, it } from "vitest";
import { bodyAppearance } from "../viewport/visualMaterials";
import { DEFAULT_FLOOR } from "../viewport/rendering";
import { convergedShare, DEFAULT_RAY_TRACE_SETTINGS, formatDuration, isConvergenceCheck, parseTimeLimit, QUALITY_PRESETS, rayTraceContentKey, rayTraceDone, rayTraceScene, rayTraceStatus, readRayTraceSettings, traceFinish, tracedFloor, tracedFloorMesh, windowPreset, windowQuality } from "./rayTraceScene";

describe("render quality", () => {
  it("sets the samples cap, noise threshold, bounces, denoiser and scale of each level, finer at each", () => {
    expect(QUALITY_PRESETS).toEqual({
      draft: { samples: 16, noise: 0.1, ratio: 0.9, bounces: 3, denoise: true, renderScale: 0.5 },
      medium: { samples: 64, noise: 0.05, ratio: 0.95, bounces: 5, denoise: true, renderScale: 1 },
      high: { samples: 256, noise: 0.025, ratio: 0.98, bounces: 8, denoise: true, renderScale: 1 },
      final: { samples: 1024, noise: 0.01, ratio: 0.99, bounces: 12, denoise: false, renderScale: 1 },
    });
    const window = { ...DEFAULT_RAY_TRACE_SETTINGS, bounces: 6, denoise: true, renderScale: 0.5 };
    expect(traceFinish("high", { samples: 3 }, window)).toBe(QUALITY_PRESETS.high);
    expect(traceFinish("custom", { samples: 40, noise: 0.03, ratio: 0.9 }, window)).toEqual({ samples: 40, noise: 0.03, ratio: 0.9, bounces: 6, denoise: true, renderScale: 1 });
    expect(traceFinish(undefined, { samples: 40 }, window)).toEqual({ samples: 40, noise: 0, ratio: 1, bounces: 6, denoise: true, renderScale: 1 });
  });

  it("reads convergence at powers of two from 4", () => {
    expect([1, 2, 3, 4, 6, 8, 12, 16, 1024].filter(isConvergenceCheck)).toEqual([4, 8, 16, 1024]);
  });

  it("counts the covered pixels whose mean moved less than the threshold, relatively, dark ones absolutely", () => {
    const pixel = (grey: number, alpha = 1) => [grey, grey, grey, alpha];
    // Bright within 4 % of 1; bright 10 % off; dark 0.003 off of 0.01, within 5 % of the floor 0.1; background left out.
    const half = [...pixel(1.04), ...pixel(0.9), ...pixel(0.013), ...pixel(5, 0)];
    const full = [...pixel(1), ...pixel(1), ...pixel(0.01), ...pixel(0, 0)];
    expect(convergedShare(half, full, 0.05)).toBeCloseTo(2 / 3);
    expect(convergedShare(half, full, 0.11)).toBe(1);
    expect(convergedShare(half, full, 0.02)).toBe(0);
    expect(convergedShare(pixel(1, 0), pixel(0, 0), 0.01)).toBe(1);
  });
});

describe("Ray Traced Studio status line", () => {
  it("counts the samples against their target, or alone when the duration is a time", () => {
    expect(rayTraceStatus(DEFAULT_RAY_TRACE_SETTINGS, 0)).toBe("Ray Traced Studio: 0 / 64 samples");
    expect(rayTraceStatus(DEFAULT_RAY_TRACE_SETTINGS, 12)).toBe("Ray Traced Studio: 12 / 64 samples");
    expect(rayTraceStatus({ ...DEFAULT_RAY_TRACE_SETTINGS, stopAtTarget: false }, 80)).toBe("Ray Traced Studio: 80 / 64 samples");
    expect(rayTraceStatus({ ...DEFAULT_RAY_TRACE_SETTINGS, duration: "time" }, 1)).toBe("Ray Traced Studio: 1 sample");
    expect(rayTraceStatus({ ...DEFAULT_RAY_TRACE_SETTINGS, duration: "time" }, 7)).toBe("Ray Traced Studio: 7 samples");
  });
});

describe("Ray Traced Studio Preferences", () => {
  it("reads each saved field on its own, falling back to the default out of range", () => {
    expect(readRayTraceSettings(null)).toEqual(DEFAULT_RAY_TRACE_SETTINGS);
    const chosen = { duration: "time", samples: 64, timeLimit: 90, stopAtTarget: false, bounces: 3, renderScale: 0.5, denoise: true, exposure: -1 };
    expect(readRayTraceSettings(chosen)).toEqual(chosen);
    expect(readRayTraceSettings({ samples: 0, timeLimit: 1.5, bounces: 99, renderScale: 0.3, exposure: 7, denoise: "yes" })).toEqual(DEFAULT_RAY_TRACE_SETTINGS);
  });

  it("starts at the Medium quality of an image, denoised, and reads any other settings as Custom", () => {
    expect(windowQuality(DEFAULT_RAY_TRACE_SETTINGS)).toBe("medium");
    expect(DEFAULT_RAY_TRACE_SETTINGS.denoise).toBe(true);
    expect(DEFAULT_RAY_TRACE_SETTINGS.samples).toBe(QUALITY_PRESETS.medium.samples);
    const draft = { ...DEFAULT_RAY_TRACE_SETTINGS, ...windowPreset("draft") };
    expect(windowQuality(draft)).toBe("draft");
    expect(draft).toMatchObject({ samples: 16, bounces: 3, denoise: true, renderScale: 0.5 });
    expect(windowQuality({ ...draft, samples: 17 })).toBe("custom");
    expect(windowQuality({ ...DEFAULT_RAY_TRACE_SETTINGS, duration: "time" })).toBe("custom");
    expect(windowQuality({ ...DEFAULT_RAY_TRACE_SETTINGS, exposure: 1 })).toBe("medium");
  });

  it("ends at the target of samples or of time, never when told not to stop", () => {
    const settings = { ...DEFAULT_RAY_TRACE_SETTINGS, samples: 16, timeLimit: 2 };
    expect(rayTraceDone(settings, 15, 1e9)).toBe(false);
    expect(rayTraceDone(settings, 16, 0)).toBe(true);
    expect(rayTraceDone({ ...settings, duration: "time" }, 1000, 1999)).toBe(false);
    expect(rayTraceDone({ ...settings, duration: "time" }, 1, 2000)).toBe(true);
    expect(rayTraceDone({ ...settings, stopAtTarget: false }, 1e6, 1e9)).toBe(false);
  });

  it("writes and reads a time limit as hours, minutes and seconds", () => {
    expect(formatDuration(5)).toBe("0:05");
    expect(formatDuration(300)).toBe("5:00");
    expect(formatDuration(3725)).toBe("1:02:05");
    expect(parseTimeLimit("00:05:00")).toBe(300);
    expect(parseTimeLimit("1:30")).toBe(90);
    expect(parseTimeLimit("45")).toBe(45);
    expect(parseTimeLimit("0")).toBeNull();
    expect(parseTimeLimit("24:00:00")).toBeNull();
    expect(parseTimeLimit("5 min")).toBeNull();
  });
});

function occurrences(): { root: THREE.Group; instanced: THREE.InstancedMesh; material: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const instanced = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, 3);
  instanced.setMatrixAt(0, new THREE.Matrix4().makeTranslation(10, 0, 0));
  instanced.setMatrixAt(1, new THREE.Matrix4().makeScale(0, 0, 0));
  instanced.setMatrixAt(2, new THREE.Matrix4().makeTranslation(0, 20, 0));
  instanced.setColorAt(0, new THREE.Color(1, 1, 1));
  instanced.setColorAt(1, new THREE.Color(1, 1, 1));
  instanced.setColorAt(2, new THREE.Color(1, 0, 0));
  root.add(instanced);
  root.updateMatrixWorld(true);
  return { root, instanced, material };
}

describe("rayTraceScene", () => {
  it("makes a mesh of each occurrence shown, at its place, in its colour", () => {
    const { root, material } = occurrences();
    const built = rayTraceScene([root]);
    const meshes = built.scene.children as THREE.Mesh[];
    expect(meshes).toHaveLength(2);
    expect(new THREE.Vector3().setFromMatrixPosition(meshes[0]!.matrixWorld).toArray()).toEqual([10, 0, 0]);
    expect(new THREE.Vector3().setFromMatrixPosition(meshes[1]!.matrixWorld).toArray()).toEqual([0, 20, 0]);
    expect(meshes[0]!.material).toBe(material);
    const red = meshes[1]!.material as THREE.MeshStandardMaterial;
    expect(red).not.toBe(material);
    expect(red.color.getHex()).toBe(0xff0000);
    built.dispose();
    expect(built.scene.children).toHaveLength(0);
  });

  it("leaves out edges, hidden objects and materials that draw no colour", () => {
    const root = new THREE.Group();
    root.add(new LineSegments2(new LineSegmentsGeometry(), new LineMaterial()));
    const hidden = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    hidden.visible = false;
    root.add(hidden);
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ colorWrite: false })));
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    const shown = new THREE.Mesh(new THREE.BoxGeometry(), [new THREE.MeshStandardMaterial(), new THREE.MeshPhysicalMaterial({ transmission: 1 })]);
    root.add(shown);
    root.updateMatrixWorld(true);
    const meshes = rayTraceScene([root]).scene.children as THREE.Mesh[];
    // The box's six groups name materials 0 to 5: the four with none draw nothing, as in the window.
    expect(meshes.map((mesh) => mesh.material)).toEqual(shown.material);
    expect(meshes.map((mesh) => mesh.geometry.index!.count)).toEqual([6, 6]);
  });

  it("traces each body of one shared index only over its draw range, a mesh per material, in the look the window draws", () => {
    // Two bodies of two triangles each, sharing the positions and the index as the faces of a part do.
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 5, 0, 0, 6, 0, 0, 6, 1, 0, 5, 1, 0]);
    const faces = new THREE.BufferGeometry();
    faces.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    faces.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    const body = (first: number, count: number) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", faces.getAttribute("position"));
      geometry.setIndex(faces.getIndex());
      geometry.setDrawRange(first, count);
      return geometry;
    };
    const steelRecord = { name: "Steel", category: "Metals", color: [0, 0, 1] as [number, number, number], metalness: 1, roughness: 0.3, transmission: 0, ior: 1.5, clearcoat: 0, clearcoatRoughness: 0 };
    const { colour } = bodyAppearance({ colour: [255, 0, 0], visual: { material: steelRecord, source: "material" } }, "studio", { body: [200, 200, 200], sheet: [0, 0, 0] });
    const steel = new THREE.MeshStandardMaterial({ color: new THREE.Color(colour[0] / 255, colour[1] / 255, colour[2] / 255) });
    const plain = new THREE.MeshStandardMaterial({ color: 0xcccccc });
    const face = new THREE.MeshStandardMaterial({ color: 0x00ff00 });
    const second = body(6, 6);
    second.addGroup(6, 3, 0);
    second.addGroup(9, 3, 1);
    const root = new THREE.Group();
    root.add(new THREE.Mesh(body(0, 6), steel), new THREE.Mesh(second, [plain, face]));
    root.updateMatrixWorld(true);
    const meshes = rayTraceScene([root]).scene.children as THREE.Mesh[];
    expect(meshes.map((mesh) => mesh.material)).toEqual([steel, plain, face]);
    expect(steel.color.getHex()).toBe(0x0000ff);
    expect(meshes.map((mesh) => mesh.geometry.index!.count)).toEqual([6, 3, 3]);
    expect(meshes.map((mesh) => mesh.geometry.attributes.position!.count)).toEqual([4, 3, 3]);
    const xs = (mesh: THREE.Mesh) => Array.from({ length: mesh.geometry.attributes.position!.count }, (_, k) => mesh.geometry.attributes.position!.getX(k));
    expect(Math.max(...xs(meshes[0]!))).toBe(1);
    expect(Math.min(...xs(meshes[1]!), ...xs(meshes[2]!))).toBe(5);
  });

  it("leaves out a highlight laid over faces already drawn", () => {
    const root = new THREE.Group();
    const highlight = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    highlight.userData.untraced = true;
    root.add(highlight);
    root.updateMatrixWorld(true);
    expect(rayTraceScene([root]).scene.children).toHaveLength(0);
  });

  it("has a content key that follows placement and occurrences, not the view", () => {
    const { root, instanced } = occurrences();
    const before = rayTraceContentKey([root]);
    expect(rayTraceContentKey([root])).toBe(before);
    instanced.setMatrixAt(1, new THREE.Matrix4());
    instanced.instanceMatrix.needsUpdate = true;
    const shown = rayTraceContentKey([root]);
    expect(shown).not.toBe(before);
    root.position.set(0, 0, 5);
    root.updateMatrixWorld(true);
    expect(rayTraceContentKey([root])).not.toBe(shown);
  });
});

describe("traced floor", () => {
  const bounds = new THREE.Box3(new THREE.Vector3(0, 0, 10), new THREE.Vector3(40, 20, 30));

  it("traces no floor when it is off or only catches Studio's shadow", () => {
    expect(tracedFloor(DEFAULT_FLOOR, bounds)).toBeNull();
    expect(tracedFloor({ ...DEFAULT_FLOOR, material: "mirror", on: false }, bounds)).toBeNull();
    expect(tracedFloor({ ...DEFAULT_FLOOR, material: "matte" }, new THREE.Box3())).toBeNull();
  });

  it("lays a wide plane under the part, facing up its normal, in the floor's material", () => {
    const mirror = tracedFloor({ ...DEFAULT_FLOOR, plane: "xz", material: "mirror", roughness: 0.05 }, bounds)!;
    expect(mirror.normal).toEqual([0, 1, 0]);
    expect(mirror.centre[1]).toBeLessThan(0);
    expect(mirror.side).toBeGreaterThan(40 * 10);
    const mesh = tracedFloorMesh(mirror);
    const up = new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion);
    expect(up.y).toBeCloseTo(1);
    expect(mesh.material.metalness).toBe(1);
    expect(mesh.material.roughness).toBe(0.05);
    const box = new THREE.Box3().setFromObject(mesh);
    expect([box.min.x < 0, box.max.x > 40, box.min.z < 10, box.max.z > 30]).toEqual([true, true, true, true]);
    expect(box.max.y).toBeCloseTo(mirror.centre[1]);
    const matte = tracedFloorMesh(tracedFloor({ ...DEFAULT_FLOOR, material: "matte", roughness: 0.05 }, bounds)!);
    expect([matte.material.metalness, matte.material.roughness]).toEqual([0, 1]);
    const glossy = tracedFloorMesh(tracedFloor({ ...DEFAULT_FLOOR, material: "glossy", roughness: 0.3, color: [255, 0, 0] }, bounds)!);
    expect([glossy.material.metalness, glossy.material.roughness]).toEqual([0, 0.3]);
    expect(glossy.material.color.r).toBeCloseTo(1);
    expect(glossy.material.color.g).toBe(0);
  });
});
