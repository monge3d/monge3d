// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { orbitAbout, surfacePivot } from "./orbit";
import { projectView } from "./rendering";

// A block 40 x 20 x 10 with its bottom on z = 0, seen from above.
const block = () => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(40, 20, 10), new THREE.MeshBasicMaterial());
  mesh.position.set(0, 0, 5);
  return mesh;
};
const down = new THREE.Vector3(0, 0, -1);
const everywhere: THREE.Plane[] = [];

describe("rotation point", () => {
  it("is where the sight line first meets a face, off the centre of the face", () => {
    const hit = surfacePivot([block()], new THREE.Vector3(12, -6, 100), down, 1000, everywhere, true);
    expect(hit?.toArray()).toEqual([12, -6, 10]);
  });

  it("ignores edges, points and hidden objects in front of the face", () => {
    const edge = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(12, -10, 50), new THREE.Vector3(12, 10, 50)]));
    const point = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(12, -6, 60)]));
    const hidden = block();
    hidden.position.z = 40;
    hidden.visible = false;
    const hit = surfacePivot([edge, point, hidden, block()], new THREE.Vector3(12, -6, 100), down, 1000, everywhere, true);
    expect(hit?.z).toBeCloseTo(10);
  });

  it("follows the matrix of a component", () => {
    const placed = new THREE.Group();
    placed.position.set(100, 0, 30);
    const occurrence = block();
    placed.add(occurrence);
    const hit = surfacePivot([occurrence], new THREE.Vector3(105, 2, 100), down, 1000, everywhere, true);
    expect(hit?.toArray()).toEqual([105, 2, 40]);
  });

  it("is on the cap where a section cuts the face away", () => {
    const keptBelow = [new THREE.Plane(new THREE.Vector3(0, 0, -1), 6)];
    expect(surfacePivot([block()], new THREE.Vector3(12, -6, 100), down, 1000, keptBelow, true)?.toArray()).toEqual([12, -6, 6]);
  });

  it("looks past a cut solid whose cap is not drawn", () => {
    const keptBelow = [new THREE.Plane(new THREE.Vector3(0, 0, -1), 6)];
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), new THREE.MeshBasicMaterial());
    floor.position.z = -20;
    expect(surfacePivot([block(), floor], new THREE.Vector3(12, -6, 100), down, 1000, keptBelow, false)?.z).toBeCloseTo(-20);
  });

  it("leaves the materials as they were", () => {
    const solid = block();
    surfacePivot([solid], new THREE.Vector3(12, -6, 100), down, 1000, everywhere, true);
    expect((solid.material as THREE.Material).side).toBe(THREE.FrontSide);
  });

  it("is null where no face is", () => {
    expect(surfacePivot([block()], new THREE.Vector3(80, 0, 100), down, 1000, everywhere, true)).toBeNull();
  });
});

describe("rotation about a point", () => {
  const screen = (at: THREE.Vector3, centre: THREE.Vector3, orientation: THREE.Quaternion, distance: number | null) =>
    projectView(at.clone().sub(centre).applyQuaternion(orientation.clone().invert()), 0.1, 800, 600, distance);

  for (const distance of [null, 400]) {
    it(`keeps the pivot in its place on screen (${distance === null ? "parallel" : "perspective"})`, () => {
      const centre = new THREE.Vector3(3, -2, 5);
      const orientation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.7, 0.2, 0.4));
      const pivot = new THREE.Vector3(12, -6, 10);
      const before = screen(pivot, centre, orientation, distance);
      const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5, -0.9, 0, "XYZ"));
      const after = orbitAbout(centre, orientation, turn, pivot);
      const moved = screen(pivot, after.centre, after.orientation, distance);
      expect(moved[0]).toBeCloseTo(before[0], 6);
      expect(moved[1]).toBeCloseTo(before[1], 6);
      expect(after.orientation.angleTo(orientation)).toBeGreaterThan(0.5);
    });
  }
});
