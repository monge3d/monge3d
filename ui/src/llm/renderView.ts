// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// `render_view` drawn on a canvas of its own: the graphics window is never touched, so a model's look
// at the part neither moves the user's view nor waits on it.
import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";

import type { EngineClient } from "../engine/client";
import type { AssemblyComponent, Mesh, PartDocumentState, PartLook, Vec3 } from "../engine/types";
import { css, hex, THEMES } from "../theme";
import { surfaceFinish } from "../viewport/rendering";
import { chooseLabels, edgeSegments, fitCamera, highlightIds, legendText, type PlacedOccurrence, placedMeshes, RENDER_SIZE, type ViewCamera, type ViewLabel, vertexFaceIds } from "./renderPlan";
import { LINEAR_DEFLECTION, type RenderedView, type RenderRequest } from "./tools";

type RenderEngine = Pick<EngineClient, "tessellate" | "entityNames" | "documentState" | "assemblyState" | "partLooks">;

/** The light theme's colours on white, whatever the window's theme: what a model sees stays the same. */
const LOOK = THEMES.light.graphics;

let renderer: THREE.WebGLRenderer | null | undefined;

function rendererOf(): THREE.WebGLRenderer | null {
  if (renderer !== undefined) return renderer;
  renderer = null;
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true, alpha: false });
    if (context) {
      renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(1);
      renderer.setSize(RENDER_SIZE.width, RENDER_SIZE.height, false);
    }
  } catch {
    renderer = null;
  }
  return renderer;
}

/** Whether this page can draw views: a document and a WebGL 2 context. */
export const canRenderViews = (): boolean => typeof document !== "undefined" && rendererOf() !== null;

const ID_SHADER = {
  vertexShader: "attribute float faceId; varying float vId; void main() { vId = faceId; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader:
    "varying float vId; void main() { float id = floor(vId + 0.5); gl_FragColor = vec4(mod(id, 256.0), mod(floor(id / 256.0), 256.0), floor(id / 65536.0), 255.0) / 255.0; }",
};

function cameraOf(view: ViewCamera): THREE.OrthographicCamera {
  const depth = view.halfDepth;
  const camera = new THREE.OrthographicCamera(-view.halfWidth, view.halfWidth, view.halfHeight, -view.halfHeight, depth * 0.5, depth * 3.5);
  camera.position.set(...view.centre).addScaledVector(new THREE.Vector3(...view.towards), 2 * depth);
  camera.up.set(...view.up);
  camera.lookAt(...view.centre);
  camera.updateMatrixWorld();
  return camera;
}

function lines(positions: number[], colour: number, width: number): LineSegments2 {
  const material = new LineMaterial({ color: colour, linewidth: width });
  material.resolution.set(RENDER_SIZE.width, RENDER_SIZE.height);
  return new LineSegments2(new LineSegmentsGeometry().setPositions(positions), material);
}

function dispose(scene: THREE.Object3D): void {
  scene.traverse((each) => {
    const held = each as Partial<THREE.Mesh>;
    held.geometry?.dispose();
    for (const material of [held.material ?? []].flat()) material.dispose();
  });
}

function faceIdsSeen(gl: THREE.WebGLRenderer, geometry: THREE.BufferGeometry, camera: THREE.Camera): Uint32Array {
  const { width, height } = RENDER_SIZE;
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, new THREE.ShaderMaterial(ID_SHADER)));
  const target = new THREE.WebGLRenderTarget(width, height);
  const pixels = new Uint8Array(width * height * 4);
  gl.setRenderTarget(target);
  gl.setClearColor(0x000000, 1);
  gl.clear();
  gl.render(scene, camera);
  gl.readRenderTargetPixels(target, 0, 0, width, height, pixels);
  gl.setRenderTarget(null);
  target.dispose();
  (scene.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material.dispose();
  const ids = new Uint32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = 4 * ((height - 1 - y) * width + x);
      ids[y * width + x] = pixels[at]! | (pixels[at + 1]! << 8) | (pixels[at + 2]! << 16);
    }
  return ids;
}

function writeLabels(context: CanvasRenderingContext2D, labels: readonly ViewLabel[]): void {
  context.font = "600 11px 'IBM Plex Sans', Arial, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineWidth = 1;
  for (const label of labels) {
    const width = context.measureText(label.tag).width + 6;
    context.fillStyle = "rgb(255 255 255 / 0.9)";
    context.strokeStyle = css(LOOK.edge);
    context.fillRect(label.x - width / 2, label.y - 7, width, 14);
    context.strokeRect(label.x - width / 2 + 0.5, label.y - 6.5, width - 1, 13);
    context.fillStyle = css(LOOK.edge);
    context.fillText(label.tag, label.x, label.y + 0.5);
  }
}

/** What is drawn of one view: the triangles with a colour and a face (or component) id per vertex, the edges, and the names of the ids. */
interface Drawn {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  colours: Float32Array;
  ids: Float32Array;
  plain: number[];
  marked: number[];
  names: readonly string[];
  prefix: string;
}

async function partDrawn(engine: RenderEngine, doc: number, highlight: readonly string[]): Promise<Drawn> {
  const [mesh, names] = await Promise.all([engine.tessellate(doc, LINEAR_DEFLECTION), engine.entityNames(doc)]);
  if (mesh.indices.length === 0) throw new Error("the part has no body to show");
  const marked = highlightIds(names, highlight);
  if (marked.unknown.length > 0) throw new Error(`no face or edge named ${marked.unknown.join(", ")}`);
  const ids = vertexFaceIds(mesh);
  const [body, selection] = [new THREE.Color(hex(LOOK.body)), new THREE.Color(hex(LOOK.selection))];
  const colours = new Float32Array(mesh.positions.length);
  for (let v = 0; v < ids.length; v++) (marked.faces.has(ids[v]!) ? selection : body).toArray(colours, 3 * v);
  const edges = edgeSegments(mesh, marked.edges);
  return { positions: mesh.positions, normals: mesh.normals, indices: mesh.indices, colours, ids, ...edges, names: names.faces, prefix: "F" };
}

/** An RGB colour of the engine, 0 to 1 in sRGB, as a vertex colour. */
const linear = (colour: Vec3): Vec3 => new THREE.Color().setRGB(colour[0], colour[1], colour[2], THREE.SRGBColorSpace).toArray() as Vec3;
const componentsOf = (list: readonly AssemblyComponent[]): AssemblyComponent[] => list.flatMap((each) => [each, ...componentsOf(each.children)]);
const atPath = (list: readonly AssemblyComponent[], path: readonly number[]): AssemblyComponent[] => {
  const chain: AssemblyComponent[] = [];
  let level = list;
  for (const id of path) {
    const found = level.find((each) => each.id === id);
    if (!found) break;
    chain.push(found);
    level = found.children;
  }
  return chain;
};

/** The components of the assembly where they stand, each in the colour the assembly gives it or its bodies' own; labels name components. */
async function assemblyDrawn(engine: RenderEngine, doc: number, highlight: readonly string[]): Promise<Drawn> {
  const assembly = await engine.assemblyState(doc);
  const all = componentsOf(assembly.components);
  const unknown = highlight.filter((name) => !all.some((each) => each.name === name || each.partName === name || each.path.join("/") === name));
  if (unknown.length > 0) throw new Error(`no component named ${unknown.join(", ")}; components: ${all.map((each) => `${each.path.join("/")} ${JSON.stringify(each.name || each.partName)}`).join(", ")}`);
  const meshes = new Map<number, Promise<Mesh | null>>();
  const looks = new Map<number, Promise<PartLook[]>>();
  const plainColour = new THREE.Color(hex(LOOK.body)).toArray() as Vec3;
  const selection = new THREE.Color(hex(LOOK.selection)).toArray() as Vec3;
  const names: string[] = [];
  const placed: PlacedOccurrence[] = [];
  for (const occurrence of assembly.occurrences) {
    if (!occurrence.visible || occurrence.doc <= 0) continue;
    if (!meshes.has(occurrence.doc)) meshes.set(occurrence.doc, engine.tessellate(occurrence.doc, LINEAR_DEFLECTION).catch(() => null));
    if (!looks.has(occurrence.doc)) looks.set(occurrence.doc, engine.partLooks(occurrence.doc).catch(() => []));
    const mesh = await meshes.get(occurrence.doc);
    if (!mesh || mesh.indices.length === 0) continue;
    const chain = atPath(assembly.components, occurrence.path);
    const own = chain.at(-1);
    if (own && (own.suppressed || !own.visible)) continue;
    const given = chain.find((each) => each.color)?.color;
    const override = given ? linear(given) : undefined;
    const bodyLooks = await looks.get(occurrence.doc)!;
    const bodyColours: (Vec3 | undefined)[] = [];
    for (let b = 0; b + 3 < mesh.bodyRanges.length; b += 4) {
      const colour = bodyLooks.find((each) => each.firstFace === mesh.bodyRanges[b])?.attributes.color;
      bodyColours.push(colour ? linear(colour) : undefined);
    }
    const lit = own !== undefined && highlight.some((name) => own.name === name || own.partName === name || own.path.join("/") === name);
    names.push(own ? `${own.path.join("/")} ${JSON.stringify(own.name || own.partName)} (part ${JSON.stringify(own.partName)})` : "the assembly's own bodies");
    placed.push({ mesh, matrix: occurrence.matrix, ...(occurrence.bodies ? { bodies: occurrence.bodies } : {}), id: names.length, colour: lit ? selection : (override ?? plainColour), ...(lit || override ? {} : { bodyColours }) });
  }
  if (placed.length === 0) throw new Error("the assembly has no component with a body to show");
  return { ...placedMeshes(placed), names, prefix: "C" };
}

/** The renderer of `render_view` on the parts `engine` holds: a part, or an assembly with its components in place. */
export function viewRenderer(engine: RenderEngine): (request: RenderRequest) => Promise<RenderedView> {
  return async ({ doc, view, labels, highlight }) => {
    const gl = rendererOf();
    if (!gl) throw new Error("this page cannot draw views");
    const state = (await engine.documentState(doc)) as Partial<PartDocumentState>;
    const drawn = (state.assembly?.components.length ?? 0) > 0 ? await assemblyDrawn(engine, doc, highlight) : await partDrawn(engine, doc, highlight);
    const { width, height } = RENDER_SIZE;
    const camera = cameraOf(fitCamera(drawn.positions, view, width / height));

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(drawn.positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(drawn.normals, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(drawn.colours, 3));
    geometry.setAttribute("faceId", new THREE.BufferAttribute(drawn.ids, 1));
    geometry.setIndex(new THREE.BufferAttribute(drawn.indices, 1));

    const placed = labels ? chooseLabels(faceIdsSeen(gl, geometry, camera), width, height, drawn.names, undefined, drawn.prefix) : [];

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xffffff);
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, ...surfaceFinish("shadedEdges"), polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    scene.add(new THREE.Mesh(geometry, material));
    const { plain, marked: markedEdges } = drawn;
    if (plain.length > 0) scene.add(lines(plain, hex(LOOK.edge), 1.2));
    if (markedEdges.length > 0) scene.add(lines(markedEdges, hex(LOOK.selection), 4));
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8c8c8c, 1.4));
    const key = new THREE.DirectionalLight(0xffffff, 1.8);
    key.position.set(-0.5, 0.8, 1);
    camera.add(key);
    scene.add(camera);

    gl.setRenderTarget(null);
    gl.render(scene, camera);
    const out = document.createElement("canvas");
    [out.width, out.height] = [width, height];
    const context = out.getContext("2d");
    if (!context) throw new Error("this page cannot draw views");
    context.drawImage(gl.domElement, 0, 0);
    writeLabels(context, placed);
    dispose(scene);
    const png = out.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
    return labels ? { png, legend: legendText(placed) } : { png };
  };
}
