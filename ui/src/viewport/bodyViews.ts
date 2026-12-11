// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { bodyViewBounds, type BodyViewGeometry } from "../app/bodyViewsModel";
import { css, hex, theme } from "../theme";

/** One auxiliary window: a side of a contact region drawn alone, its faces in the side's colour. */
export interface BodyViewInput {
  role: "source" | "target";
  title: string;
  geometry: BodyViewGeometry;
}

interface Shown {
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  centre: THREE.Vector3;
  radius: number;
  frame: HTMLDivElement;
}

const GAP = 8;
const WIDTH = 240;

/** Where each window lies in the host, in CSS pixels from its top right corner, stacked down the right side. */
export function bodyViewRects(count: number, width: number, height: number): { x: number; y: number; w: number; h: number }[] {
  const w = Math.max(80, Math.min(WIDTH, width * 0.28));
  const h = Math.max(60, Math.min(w * 0.8, (height - GAP * (count + 1)) / Math.max(count, 1)));
  return Array.from({ length: count }, (_, k) => ({ x: width - GAP - w, y: GAP + k * (h + GAP), w, h }));
}

/** The contact and target bodies of a region in windows of their own, drawn by the main renderer in scissored viewports, turned as the main view. */
export class BodyViews {
  private shown: Shown[] = [];

  constructor(private readonly host: HTMLElement) {}

  set(views: readonly BodyViewInput[] | null): void {
    this.clear();
    const colours = theme().graphics;
    for (const view of views ?? []) {
      const { positions, normals, indices, sides, edges } = view.geometry;
      const scene = new THREE.Scene();
      scene.add(new THREE.AmbientLight(0xffffff, 1.2));
      const camera = new THREE.OrthographicCamera();
      const key = new THREE.DirectionalLight(0xffffff, 1.5);
      key.position.set(0.6, 1, 2);
      camera.add(key);
      scene.add(camera);
      const position = new THREE.BufferAttribute(positions, 3);
      const body = new THREE.BufferGeometry();
      body.setAttribute("position", position);
      body.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
      body.setIndex(new THREE.BufferAttribute(indices, 1));
      // Seen through, so that faces inside the body or behind it keep their colour in sight.
      scene.add(new THREE.Mesh(body, new THREE.MeshLambertMaterial({ color: hex(colours.body), transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide })));
      if (edges.length > 0) {
        const lines = new THREE.BufferGeometry();
        lines.setAttribute("position", new THREE.BufferAttribute(edges, 3));
        const drawn = new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: hex(colours.edge), transparent: true, opacity: 0.7 }));
        drawn.renderOrder = 1;
        scene.add(drawn);
      }
      if (sides.length > 0) {
        const faces = new THREE.BufferGeometry();
        faces.setAttribute("position", position);
        faces.setIndex(new THREE.BufferAttribute(sides, 1));
        const drawn = new THREE.Mesh(faces, new THREE.MeshBasicMaterial({ color: hex(view.role === "source" ? colours.axisX : colours.axisZ), transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
        drawn.renderOrder = 2;
        scene.add(drawn);
      }
      const { centre, radius } = bodyViewBounds(positions);
      const frame = this.host.ownerDocument.createElement("div");
      frame.dataset.testid = `body-view-${view.role === "source" ? "contact" : "target"}`;
      frame.setAttribute("aria-label", view.role === "source" ? "Contact Body View" : "Target Body View");
      Object.assign(frame.style, { position: "absolute", border: "1px solid var(--border)", pointerEvents: "auto", boxSizing: "border-box" });
      const title = this.host.ownerDocument.createElement("div");
      title.textContent = view.title;
      Object.assign(title.style, { position: "absolute", left: "0", top: "0", right: "0", padding: "1px 6px", font: "11px var(--font-ui)", color: "var(--text)", background: "var(--panel)", borderBottom: `2px solid ${css(view.role === "source" ? colours.axisX : colours.axisZ)}`, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" });
      frame.appendChild(title);
      // The windows only show: a press there neither picks nor turns the main view beneath.
      for (const type of ["pointerdown", "pointerup", "click", "dblclick", "contextmenu", "wheel"]) frame.addEventListener(type, (event) => event.stopPropagation());
      this.host.appendChild(frame);
      this.shown.push({ scene, camera, centre: new THREE.Vector3(...centre), radius, frame });
    }
    this.host.dataset.bodyViews = String(this.shown.length);
  }

  /** Draws every window after the main view, each turned as `main` and framed on its own bodies. */
  render(renderer: THREE.WebGLRenderer, main: THREE.Camera): void {
    if (this.shown.length === 0) return;
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    const rects = bodyViewRects(this.shown.length, width, height);
    const turn = main.getWorldQuaternion(new THREE.Quaternion());
    const kept = { autoClear: renderer.autoClear, clipping: renderer.clippingPlanes, colour: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha() };
    renderer.autoClear = false;
    renderer.clippingPlanes = [];
    renderer.setScissorTest(true);
    renderer.setClearColor(hex(theme().graphics.backgroundBottom), 1);
    this.shown.forEach((view, k) => {
      const { x, y, w, h } = rects[k]!;
      Object.assign(view.frame.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
      const bottom = height - y - h;
      renderer.setViewport(x, bottom, w, h);
      renderer.setScissor(x, bottom, w, h);
      renderer.clear(true, true, true);
      const aspect = w / h;
      const half = view.radius * 1.15;
      const { camera } = view;
      Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half, near: view.radius * 0.01, far: view.radius * 10 });
      camera.quaternion.copy(turn);
      camera.position.copy(view.centre).addScaledVector(new THREE.Vector3(0, 0, 1).applyQuaternion(turn), view.radius * 4);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      renderer.render(view.scene, camera);
    });
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    renderer.setClearColor(kept.colour, kept.alpha);
    renderer.clippingPlanes = kept.clipping;
    renderer.autoClear = kept.autoClear;
  }

  clear(): void {
    for (const { scene, frame } of this.shown) {
      scene.traverse((object) => {
        const mesh = object as Partial<THREE.Mesh>;
        mesh.geometry?.dispose();
        const material = mesh.material;
        for (const each of Array.isArray(material) ? material : material ? [material] : []) each.dispose();
      });
      frame.remove();
    }
    this.shown = [];
    this.host.dataset.bodyViews = "0";
  }
}
