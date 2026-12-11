// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { ClipPlane } from "../viewport/viewtools";
import { rayTraceContentKey, rayTraceScene } from "./rayTraceScene";
import { clipGeometry, localPlane, sectionCaps } from "./sectionCut";

/** A closed box from `min` to `max`, its triangles facing out, or in when `inward`. */
function box(min: number, max: number, inward = false): { positions: number[]; indices: number[] } {
  const positions: number[] = [];
  for (const z of [min, max]) for (const y of [min, max]) for (const x of [min, max]) positions.push(x, y, z);
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const indices = quads.flatMap(([a, b, c, d]) => (inward ? [a!, c!, b!, a!, d!, c!] : [a!, b!, c!, a!, c!, d!]));
  return { positions, indices };
}

function joined(...parts: { positions: number[]; indices: number[] }[]): { positions: number[]; indices: number[] } {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const part of parts) {
    const offset = positions.length / 3;
    positions.push(...part.positions);
    indices.push(...part.indices.map((index) => index + offset));
  }
  return { positions, indices };
}

const triangles = (values: ArrayLike<number>) => Array.from({ length: values.length / 9 }, (_, t) => [0, 1, 2].map((v) => new THREE.Vector3(values[t * 9 + v * 3]!, values[t * 9 + v * 3 + 1]!, values[t * 9 + v * 3 + 2]!)));
const area = (values: ArrayLike<number>) => triangles(values).reduce((sum, [a, b, c]) => sum + b!.clone().sub(a!).cross(c!.clone().sub(a!)).length() / 2, 0);
/** The volume a closed surface holds, by the divergence theorem. */
const volume = (values: ArrayLike<number>) => triangles(values).reduce((sum, [a, b, c]) => sum + a!.dot(b!.clone().cross(c!)) / 6, 0);

const below = (z: number): ClipPlane => ({ normal: [0, 0, -1], constant: z });
const left = (x: number): ClipPlane => ({ normal: [-1, 0, 0], constant: x });

function geometryOf(mesh: { positions: number[]; indices: number[] }): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(mesh.positions, 3));
  geometry.setIndex(mesh.indices);
  return geometry;
}

describe("a section view traced", () => {
  it("cuts the faces of a unit cube at mid height and caps it into a closed half", () => {
    const cube = box(0, 1);
    const cut = clipGeometry(geometryOf(cube), [below(0.5)])!;
    const faces = cut.getAttribute("position").array;
    expect(area(faces)).toBeCloseTo(3, 9);
    const caps = sectionCaps(cube.positions, cube.indices, 0, cube.indices.length, [below(0.5)]);
    expect(area(caps)).toBeCloseTo(1, 9);
    for (const [a, b, c] of triangles(caps)) expect(b!.clone().sub(a!).cross(c!.clone().sub(a!)).z).toBeGreaterThan(0);
    expect(volume([...faces, ...caps])).toBeCloseTo(0.5, 9);
  });

  it("leaves the hollow of a solid uncapped, whatever the winding of its loops", () => {
    const hollow = joined(box(0, 1), box(0.25, 0.75, true));
    const caps = sectionCaps(hollow.positions, hollow.indices, 0, hollow.indices.length, [below(0.5)]);
    expect(area(caps)).toBeCloseTo(0.75, 9);
    const faces = clipGeometry(geometryOf(hollow), [below(0.5)])!.getAttribute("position").array;
    expect(volume([...faces, ...caps])).toBeCloseTo(0.5 - 0.0625, 9);
  });

  it("keeps each cap to what the other planes keep", () => {
    const cube = box(0, 1);
    const planes = [below(0.5), left(0.75)];
    const caps = sectionCaps(cube.positions, cube.indices, 0, cube.indices.length, planes);
    expect(area(caps)).toBeCloseTo(0.75 + 0.5, 9);
    const faces = clipGeometry(geometryOf(cube), planes)!.getAttribute("position").array;
    expect(volume([...faces, ...caps])).toBeCloseTo(0.375, 9);
  });

  it("caps a placed solid where the world plane cuts it, and an open sheet not at all", () => {
    const cube = box(0, 1);
    const shifted = new THREE.Matrix4().makeTranslation(10, 0, 0).elements;
    expect(area(sectionCaps(cube.positions, cube.indices, 0, cube.indices.length, [left(10.5)], shifted))).toBeCloseTo(1, 9);
    expect(sectionCaps(cube.positions, cube.indices, 0, 6, [left(0.5)])).toHaveLength(0);
    const plane = localPlane(left(10.5), shifted);
    expect(plane.normal).toEqual([-1, 0, 0]);
    expect(plane.constant).toBeCloseTo(0.5, 12);
  });

  it("cuts the traced scene by the planes but its caps, and changes its key with them", () => {
    const root = new THREE.Group();
    const material = new THREE.MeshStandardMaterial();
    root.add(new THREE.Mesh(geometryOf(box(0, 1)), material));
    const cap = new THREE.Mesh(geometryOf(box(0, 1)), material);
    cap.userData.unclipped = true;
    root.add(cap);
    root.updateMatrixWorld(true);
    const meshes = rayTraceScene([root], [below(0.5)]).scene.children as THREE.Mesh[];
    expect(meshes.map((mesh) => area((mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry).getAttribute("position").array))).toEqual([expect.closeTo(3, 9), expect.closeTo(6, 9)]);
    expect(rayTraceScene([root], [below(-1)]).scene.children).toHaveLength(1);
    expect(rayTraceContentKey([root], [below(0.5)])).not.toBe(rayTraceContentKey([root]));
  });
});
