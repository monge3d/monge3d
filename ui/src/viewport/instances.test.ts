// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { borrows, disposeGeometry, drawCallsUnder, highlightOverLooks, hitMatrix, hitValue, InstancedLines, moveInstance, moveInstances, pickSlotBase, pickSlotColour, syncBatch, type Slot } from "./instances";
import { encodePick, MAX_PICK_ID } from "./picking";
import { surfacePivot } from "./orbit";

const at = (x: number): number[] => new THREE.Matrix4().makeTranslation(x, 0, 0).toArray();
const slots = (keys: string[], colour = 0x808080): Slot[] => keys.map((key, i) => ({ key, matrix: at(100 * i), colour: new THREE.Color(colour) }));
const box = new THREE.BoxGeometry(10, 10, 10);
let made = 0;
const make = (count: number) => {
  made++;
  return new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial(), count);
};

describe("syncBatch", () => {
  it("keeps the object of the same occurrences and rewrites only the colour that changed", () => {
    made = 0;
    const first = syncBatch(undefined, slots(["a", "b", "c"]), make);
    expect(first.rebuilt).toBe(true);
    const { object } = first.batch;
    expect(object.count).toBe(3);
    const [colourVersion, matrixVersion] = [object.instanceColor!.version, object.instanceMatrix.version];
    const hovered = slots(["a", "b", "c"]);
    hovered[1]!.colour = new THREE.Color(0xff0000);
    const second = syncBatch(first.batch, hovered, make);
    expect(second.rebuilt).toBe(false);
    expect(second.batch.object).toBe(object);
    expect(made).toBe(1);
    expect(object.instanceColor!.version).toBe(colourVersion + 1);
    expect(object.instanceMatrix.version).toBe(matrixVersion);
    expect(object.getColorAt(1, new THREE.Color()).getHex()).toBe(0xff0000);
    expect(object.getColorAt(0, new THREE.Color()).getHex()).toBe(0x808080);
  });

  it("moves an instance without making the object again, and makes it again when the occurrences change", () => {
    const first = syncBatch(undefined, slots(["a", "b"]), make);
    const moved = slots(["a", "b"]);
    moved[0]!.matrix = at(-50);
    expect(syncBatch(first.batch, moved, make).rebuilt).toBe(false);
    expect(first.batch.object.getMatrixAt(0, new THREE.Matrix4()).elements[12]).toBe(-50);
    expect(syncBatch(first.batch, slots(["a", "c"]), make).rebuilt).toBe(true);
    expect(syncBatch(first.batch, slots(["a"]), make).rebuilt).toBe(true);
  });

  it("keeps what the caller reads back by instance", () => {
    const withValues = slots(["a", "b"]).map((slot, i) => ({ ...slot, value: 7 + i }));
    const { batch } = syncBatch(undefined, withValues, make);
    expect(batch.values).toEqual([7, 8]);
    syncBatch(batch, withValues.map((slot) => ({ ...slot, value: slot.value + 10 })), make);
    expect(batch.values).toEqual([17, 18]);
  });
});

describe("instanced drawing and rays", () => {
  it("tells the renderer it is instanced line segments, and is never hit by a ray", () => {
    const lines = new InstancedLines(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]), new THREE.LineBasicMaterial(), 4);
    expect([lines.isInstancedMesh, (lines as unknown as { isMesh: boolean }).isMesh, (lines as unknown as { isLineSegments: boolean }).isLineSegments]).toEqual([true, false, true]);
    expect(new THREE.Raycaster(new THREE.Vector3(0.5, 0, 5), new THREE.Vector3(0, 0, -1)).intersectObject(lines)).toEqual([]);
  });

  it("names the instance hit and its matrix, after a glide moved it", () => {
    const { batch } = syncBatch(undefined, slots(["a", "b"]), make);
    batch.object.updateMatrixWorld(true);
    const ray = (x: number) => new THREE.Raycaster(new THREE.Vector3(x, 0, 50), new THREE.Vector3(0, 0, -1)).intersectObject(batch.object)[0];
    expect(ray(100)?.instanceId).toBe(1);
    moveInstance(batch, 1, at(300));
    moveInstances(batch.object);
    expect(ray(100)).toBeUndefined();
    const hit = ray(300)!;
    expect(hit.instanceId).toBe(1);
    expect(hitMatrix(hit).elements[12]).toBe(300);
  });

  it("takes the turning point on the instance under the sight line", () => {
    const { batch } = syncBatch(undefined, slots(["a", "b"]), make);
    const pivot = surfacePivot([batch.object], new THREE.Vector3(100, 0, 50), new THREE.Vector3(0, 0, -1), 100, [], false);
    expect(pivot?.toArray()).toEqual([100, 0, 5]);
  });
});

describe("pick bases in instance colours", () => {
  it("reads back each base through the instance colour buffer, beyond 2^24 included", () => {
    const bases = [0, 1, 0xffff, 0x10000, 2 ** 24 + 1, encodePick({ kind: "edge", id: MAX_PICK_ID }) - 1];
    const { batch } = syncBatch(undefined, bases.map((base, i) => ({ key: `${i}`, matrix: at(0), colour: pickSlotColour(base), value: base })), make);
    bases.forEach((base, i) => expect(pickSlotBase(batch.object.getColorAt(i, new THREE.Color()))).toBe(base));
  });

  it("gives the value of the instance a ray hit, from the batch that drew it", () => {
    const one = syncBatch(undefined, slots(["a", "b"]).map((slot, i) => ({ ...slot, value: 10 + i })), make).batch;
    const other = syncBatch(undefined, slots(["c", "d"]).map((slot, i) => ({ ...slot, value: 20 + i })), make).batch;
    other.object.position.set(0, 50, 0);
    for (const batch of [one, other]) {
      batch.object.updateMatrix();
      batch.object.updateMatrixWorld(true);
    }
    const ray = (x: number, y: number) => new THREE.Raycaster(new THREE.Vector3(x, y, 50), new THREE.Vector3(0, 0, -1)).intersectObjects([one.object, other.object])[0]!;
    expect(hitValue([one, other], ray(100, 0))).toBe(11);
    expect(hitValue([one, other], ray(0, 50))).toBe(20);
    expect(hitValue([one], ray(0, 50))).toBeUndefined();
  });
});

describe("disposeGeometry", () => {
  it("leaves the attributes a geometry borrows to their owner", () => {
    const owner = new THREE.BoxGeometry(1, 1, 1);
    const view = borrows(new THREE.BufferGeometry(), ["position", "index"]);
    view.setAttribute("position", owner.getAttribute("position"));
    view.setAttribute("normal", owner.getAttribute("normal").clone());
    view.setIndex(owner.getIndex());
    let freed: string[] = [];
    view.addEventListener("dispose", () => (freed = [...Object.keys(view.attributes), ...(view.index ? ["index"] : [])]));
    disposeGeometry(view);
    expect(freed).toEqual(["normal"]);
    expect(owner.getAttribute("position")).toBeDefined();
  });
});

describe("highlightOverLooks", () => {
  const compile = (material: THREE.Material) => {
    const shader = { fragmentShader: "void main() {\n#include <color_fragment>\n#include <lights_fragment_maps>\n}", vertexShader: "", uniforms: {} } as unknown as THREE.WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    return shader.fragmentShader;
  };

  it("draws a non-white instance colour in place of the looks, white leaving them as they are", () => {
    const material = new THREE.MeshStandardMaterial();
    highlightOverLooks(material);
    const fragment = compile(material);
    expect(fragment).not.toContain("#include <color_fragment>");
    expect(fragment).toContain("diffuseColor.rgb = vColor.rgb");
    expect(fragment).toContain("lessThan(vColor.rgb, vec3(0.999))");
  });

  it("keeps a patch made before it and a program of its own", () => {
    const material = new THREE.MeshStandardMaterial();
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_maps>", "varnished");
    };
    material.customProgramCacheKey = () => "varnish";
    highlightOverLooks(material);
    const fragment = compile(material);
    expect(fragment).toContain("varnished");
    expect(fragment).toContain("diffuseColor.rgb = vColor.rgb");
    expect(material.customProgramCacheKey()).toBe("varnish:highlight");
  });
});

describe("drawCallsUnder", () => {
  const camera = new THREE.OrthographicCamera(-5000, 5000, 5000, -5000, 0, 2000);
  camera.position.set(0, 0, 1000);
  const looked = () => {
    const geometry = new THREE.BoxGeometry(10, 10, 10);
    const materials = [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()];
    for (const material of materials) highlightOverLooks(material);
    return (count: number) => new THREE.InstancedMesh(geometry, materials, count);
  };
  const rig = (count: number, highlighted: (i: number) => boolean) => {
    const root = new THREE.Group();
    const keys = Array.from({ length: count }, (_, i) => `bolt ${i}`);
    const painted = slots(keys).map((slot, i) => ({ ...slot, colour: new THREE.Color(highlighted(i) ? 0xff8800 : 0xffffff) }));
    const faces = syncBatch(undefined, painted, looked()).batch.object;
    faces.geometry.clearGroups();
    faces.geometry.addGroup(0, 18, 0);
    faces.geometry.addGroup(18, 18, 1);
    root.add(faces, syncBatch(undefined, painted, (n) => new InstancedLines(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial(), n)).batch.object);
    return root;
  };

  it("does not grow with identical occurrences, selected or not", () => {
    const few = drawCallsUnder(rig(4, () => false), camera);
    expect(few).toBe(3);
    expect(drawCallsUnder(rig(304, (i) => i % 2 === 0), camera)).toBe(few);
    expect(drawCallsUnder(rig(304, () => true), camera)).toBe(few);
  });

  it("leaves out what lies outside the view and what is hidden", () => {
    const root = new THREE.Group();
    const far = new THREE.Mesh(box, new THREE.MeshBasicMaterial());
    far.position.set(20000, 0, 0);
    const hidden = new THREE.Mesh(box, new THREE.MeshBasicMaterial());
    hidden.visible = false;
    root.add(far, hidden, new THREE.Mesh(box, new THREE.MeshBasicMaterial()));
    expect(drawCallsUnder(root, camera)).toBe(1);
  });
});
