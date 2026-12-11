// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { PathTracingSceneGenerator } from "three-gpu-pathtracer";
import { describe, expect, it } from "vitest";
import { rayTraceScene } from "./rayTraceScene";

/** The smallest largest texture side a WebGL 2 context may have. */
const WEBGL2_MIN_TEXTURE_SIZE = 2048;
const BODIES = 12;
/** Of a sphere of 100 by 100 segments: two triangles a quad, one at each pole. */
const TRIANGLES_PER_BODY = 100 * (2 * 100 - 2);

/** A part of `BODIES` bodies sharing one geometry with a draw range each, as the window holds an imported part. */
function importedPart(): THREE.Group {
  const sphere = new THREE.SphereGeometry(10, 100, 100);
  const perBody = sphere.index!.count;
  const index: number[] = [];
  const positions: number[] = [];
  const normals: number[] = [];
  for (let body = 0; body < BODIES; body++) {
    const base = positions.length / 3;
    const p = sphere.attributes.position!;
    const n = sphere.attributes.normal!;
    for (let v = 0; v < p.count; v++) {
      positions.push(p.getX(v) + body * 25, p.getY(v), p.getZ(v));
      normals.push(n.getX(v), n.getY(v), n.getZ(v));
    }
    for (let k = 0; k < perBody; k++) index.push(base + sphere.index!.getX(k));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  const materials = Array.from({ length: BODIES }, (_, body) => new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(body / BODIES, 0.6, 0.5) }));
  for (let body = 0; body < BODIES; body++) geometry.addGroup(body * perBody, perBody, body);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, materials));
  group.updateMatrixWorld(true);
  return group;
}

describe("Ray Traced Studio scene of an imported part", () => {
  it("builds the tree of triangles of a part of twelve bodies, its data within the textures of any WebGL 2 context", () => {
    const part = importedPart();
    const built = rayTraceScene([part]);
    expect(built.scene.children).toHaveLength(BODIES);
    const generator = new PathTracingSceneGenerator(built.scene);
    const result = generator.generate();
    const triangles = result.geometry.index!.count / 3;
    expect(triangles).toBe(BODIES * TRIANGLES_PER_BODY);
    expect(result.materials).toHaveLength(BODIES);
    // Each per vertex or per triangle table is laid out in a square texture.
    const side = Math.ceil(Math.sqrt(Math.max(result.geometry.attributes.position!.count, triangles * 3)));
    expect(side).toBeLessThanOrEqual(WEBGL2_MIN_TEXTURE_SIZE);
    expect(result.bvh.geometry).toBe(result.geometry);
    built.dispose();
  });
});
