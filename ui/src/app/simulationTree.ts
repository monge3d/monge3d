// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnyField, MeshedBody, ModalMode, ModalSummary, ResultsSummary, SimulationConstraint, SimulationLoad, Vector3, ContactRegion, ContactSide, ContactType } from "../engine/types";
import { ANALYSIS_LABELS, DEFAULT_MATERIAL_LABEL, fieldShown, quantityLabel, toShown, fieldTitle, fieldUnit, formatValue, ITEM_LABELS, itemSummary, modeLabel, percent, studyBodies, studyNodes, type BodyMeshState, type StudyFacts, type StudyNode } from "./simulationModel";
import type { Units } from "./units";

/** `stale`: results kept from an earlier solve, shown until solved again. */
export type TreeStatus = "done" | "missing" | "error" | "stale" | null;

export type TreeObject =
  | { kind: "group"; step: StudyNode }
  | { kind: "objects" }
  /** `material` null: the body takes `DEFAULT_MATERIAL`. */
  | { kind: "body"; body: string; material: string | null }
  | { kind: "meshBody"; body: MeshedBody }
  | { kind: "item"; item: SimulationConstraint | SimulationLoad }
  | { kind: "region"; region: ContactRegion }
  | { kind: "problem"; message: string }
  | { kind: "mode"; mode: ModalMode }
  | { kind: "reaction"; constraint: string; force: Vector3 }
  | { kind: "field"; field: AnyField };

export interface TreeNode {
  /** Stable across refreshes of the same study: what the expansion and the selection are kept by. */
  id: string;
  label: string;
  status: TreeStatus;
  object: TreeObject;
  hidden: boolean;
  children: TreeNode[];
  /** A body's line under Mesh while the study is meshed. */
  meshing?: BodyMeshState;
  /** A dimmed value after the label: the material of a body. */
  note?: string;
  /** A constraint or a load left out of the solve. */
  suppressed?: boolean;
  /** A group whose count shows even when it holds nothing. */
  counted?: boolean;
}

/** A body as a region names it: its given name, without the kind of body. */
export const shortBody = (bodyLabel: (name: string) => string, name: string): string => bodyLabel(name).replace(/^(?:Solid|Sheet|Facet) Body "(.*)"(.*)$/, "$1$2");

function sideName(side: ContactSide, bodyLabel: (name: string) => string): string {
  const [only] = side.bodies;
  if (side.bodies.length !== 1 || !only) return "Multiple";
  return `${shortBody(bodyLabel, only.body)}${only.piece > 0 ? ` piece ${only.piece}` : ""}`;
}

export const CONTACT_TYPE_LABELS: Record<ContactType, string> = { bonded: "Bonded", frictionless: "Frictionless" };

/** A region's name in the navigator: as renamed, else by its definition, `Bonded - A To B`. */
export function regionLabel(region: ContactRegion, bodyLabel: (name: string) => string = (name) => name): string {
  return region.name || `${CONTACT_TYPE_LABELS[region.type]} - ${sideName(region.contact, bodyLabel)} To ${sideName(region.target, bodyLabel)}`;
}

/** The tree id of a region's line: one per region, the selection is kept by it. */
export const regionNodeId = (region: ContactRegion): string => `connection/${region.id}`;

export interface TreeFacts extends StudyFacts {
  summary: (ResultsSummary & { current: boolean }) | null;
  regions: ContactRegion[];
  problems: string[];
  error: string;
  /** Item names, and "mesh", whose drawing is hidden. */
  hidden: ReadonlySet<string>;
  /** Each body's state while the study is meshed. */
  meshStates?: Record<string, BodyMeshState> | null;
}
const leaf = (id: string, label: string, status: TreeStatus, object: TreeObject, hidden = false): TreeNode => ({ id, label, status, object, hidden, children: [] });

function resultFields(summary: ResultsSummary): AnyField[] {
  if (summary.type === "thermal") return ["temperature", "heatFlux"];
  if (summary.type === "thermalStructural") return ["displacement", "vonMises", "temperature"];
  return summary.type === "linearStatics" && summary.contact ? ["displacement", "vonMises", "contactPressure", "contactStatus"] : ["displacement", "vonMises"];
}

/** The navigator's tree of a study: one group per step of the guided flow, one line per object under it. */
export function studyTree(facts: TreeFacts, bodyLabel: (name: string) => string = (name) => name): TreeNode[] {
  const { study, mesh, summary } = facts;
  const regions = facts.regions;
  const gluing = facts.gluing ? { ...facts.gluing, regions: regions.length } : null;
  const steps = studyNodes({ study, bodies: facts.bodies, mesh, results: facts.results, gluing }, bodyLabel);
  const group = (step: StudyNode, children: TreeNode[], hidden = false): TreeNode => ({ id: step.key, label: step.label, status: step.done ? "done" : "missing", object: { kind: "group", step }, hidden, children });
  const tree: TreeNode[] = [];
  for (const step of steps) {
    switch (step.key) {
      case "material":
        tree.push(group(step, gluing?.assembly ? [] : studyBodies(study, facts.bodies).map((body) => ({ ...leaf(`material/${body.name}`, bodyLabel(body.name), "done", { kind: "body", body: body.name, material: body.material?.name || null }), note: body.material?.name || DEFAULT_MATERIAL_LABEL }))));
        break;
      case "mesh": {
        if (facts.meshStates) {
          const lines = Object.entries(facts.meshStates).map(([name, meshing]): TreeNode => {
            const body = mesh?.bodies.find((each) => each.body === name) ?? { body: name, size: 0, seconds: 0 };
            return { ...leaf(`mesh/${name}`, bodyLabel(name), meshing === "done" ? "done" : meshing === "failed" ? "error" : "missing", { kind: "meshBody", body }), meshing };
          });
          tree.push(group(step, lines, facts.hidden.has("mesh")));
          break;
        }
        const lines = (mesh?.studyBodies ?? []).map((name) => {
          const body = mesh?.bodies.find((each) => each.body === name);
          const status = !body ? "missing" : body.error ? "error" : (body.current ?? mesh!.current) ? "done" : "missing";
          return leaf(`mesh/${name}`, bodyLabel(name), status, { kind: "meshBody", body: body ?? { body: name, size: 0, seconds: 0 } });
        });
        tree.push(group(step, lines, facts.hidden.has("mesh")));
        break;
      }
      case "gluing":
        {
          const lines = regions.map((region) => leaf(regionNodeId(region), regionLabel(region, bodyLabel), "done", { kind: "region", region }, region.suppressed));
          const children = [{ ...group(step, lines), counted: true }];
          tree.push({ id: "objects", label: "Connections", status: "done", object: { kind: "objects" }, hidden: false, children });
        }
        break;
      case "constraints":
      case "loads": {
        const items = step.key === "constraints" ? study.constraints : study.loads;
        const lines = items.map((item): TreeNode => ({ ...leaf(`${step.key}/${item.name}`, item.name, item.suppressed ? null : "done", { kind: "item", item }, facts.hidden.has(item.name) || item.suppressed === true), ...(item.suppressed ? { suppressed: true } : {}) }));
        tree.push(group(step, lines, items.length > 0 && items.every((item) => facts.hidden.has(item.name))));
        break;
      }
      case "solution": {
        const problems = [...facts.problems, ...(facts.error ? [facts.error] : [])];
        tree.push({ ...group(step, problems.map((message, k) => leaf(`solution/problem/${k}`, message, "error", { kind: "problem", message }))), status: problems.length > 0 ? "error" : step.done ? "done" : "missing" });
        break;
      }
      case "results": {
        const fresh: TreeStatus = summary?.current ? "done" : summary ? "stale" : "missing";
        const children: TreeNode[] = !summary ? [] : summary.type === "modal" ? summary.modes.map((mode) => leaf(`results/mode/${mode.mode}`, modeLabel(mode), fresh, { kind: "mode", mode })) : resultFields(summary).map((field) => leaf(`results/${field}`, fieldTitle(field), fresh, { kind: "field", field }));
        if (summary && "reactions" in summary) for (const { constraint, force } of summary.reactions) children.push(leaf(`results/reaction/${constraint}`, `Force Reaction (${constraint})`, fresh, { kind: "reaction", constraint, force }));
        tree.push({ ...group(step, children), ...(summary && !summary.current ? { status: "stale" as const } : {}) });
        break;
      }
    }
  }
  return tree;
}

/** Every node of the tree, depth first. */
export function flatten(tree: readonly TreeNode[]): TreeNode[] {
  return tree.flatMap((node) => [node, ...flatten(node.children)]);
}

/** A group starts folded when it holds more lines than fit at a glance. */
export const FOLDED_FROM = 8;

/** Whether `node` shows its children: as the user left it for the study, else open unless it holds many lines. */
export function isExpanded(node: TreeNode, toggled: ReadonlyMap<string, boolean>): boolean {
  return toggled.get(node.id) ?? node.children.length < FOLDED_FROM;
}

export interface DetailRow {
  label: string;
  value: string;
  error?: boolean;
}

export interface DetailFacts {
  study: StudyFacts["study"];
  summary: (ResultsSummary & { current: boolean }) | null;
  units: Units | undefined;
  bodyLabel: (name: string) => string;
  /** mm: the tolerance contacts are found within. */
  tolerance?: number;
}

const SOLVERS: Record<string, string> = { lanczos: "Lanczos", dense: "Dense eigensolver", cholmod: "Direct", "amg-cg": "Iterative", none: "None" };

/** Values below a millionth of the largest of their set are solver noise, shown as 0. */
export function denoise(values: readonly number[]): number[] {
  const largest = Math.max(0, ...values.map(Math.abs));
  return values.map((value) => (Math.abs(value) < largest * 1e-6 ? 0 : value));
}

function forceText(force: number, units: Units | undefined): string {
  return `${formatValue(toShown("force", force, units))} ${quantityLabel("force", units)}`;
}

function vectorText(force: Vector3, units: Units | undefined): string {
  return `${denoise(force).map((value) => formatValue(toShown("force", value, units))).join(", ")} ${quantityLabel("force", units)}`;
}

function forceRows(raw: Vector3, units: Units | undefined, prefix = ""): DetailRow[] {
  const force = denoise(raw) as Vector3;
  return [
    { label: `${prefix}X Axis`, value: forceText(force[0], units) },
    { label: `${prefix}Y Axis`, value: forceText(force[1], units) },
    { label: `${prefix}Z Axis`, value: forceText(force[2], units) },
    { label: prefix ? prefix.trim() : "Total", value: forceText(Math.hypot(...raw), units) },
  ];
}

export interface ModeTable {
  columns: string[];
  rows: string[][];
}

/** The frequencies of a modal solution with each mode's effective mass and the cumulative mass ratio, closed by the totals. */
export function modeTable(summary: ModalSummary): ModeTable {
  const ratio: Vector3 = [0, 0, 0];
  const mass: Vector3 = [0, 0, 0];
  const shown = denoise(summary.modes.flatMap((mode) => mode.effectiveMass));
  const rows = summary.modes.map((mode, index) => {
    for (const k of [0, 1, 2] as const) {
      ratio[k] += mode.participation[k];
      mass[k] += mode.effectiveMass[k];
    }
    return [String(mode.mode), mode.rigid ? "Rigid" : formatValue(mode.frequency), ...shown.slice(3 * index, 3 * index + 3).map(formatValue), ...ratio.map(percent)];
  });
  rows.push(["Total", "", ...denoise(mass).map(formatValue), ...summary.participationTotal.map(percent)]);
  return { columns: ["Mode", "Frequency (Hz)", "Mass X (kg)", "Mass Y (kg)", "Mass Z (kg)", "Ratio X (%)", "Ratio Y (%)", "Ratio Z (%)"], rows };
}

function fieldRows(summary: ResultsSummary, field: AnyField, units: Units | undefined): DetailRow[] {
  if (summary.type === "modal") return [];
  const range = (summary.fields as Partial<Record<AnyField, { min: number; max: number }>>)[field];
  if (!range) return [];
  const unit = fieldUnit(field, units);
  return [
    { label: "Max", value: `${formatValue(fieldShown(field, range.max, units))} ${unit}` },
    { label: "Min", value: `${formatValue(fieldShown(field, range.min, units))} ${unit}` },
  ];
}

const FORMULATIONS: Record<ContactType, string> = { bonded: "Program Controlled (Mortar Tie)", frictionless: "Program Controlled (Augmented Lagrange)" };

function regionRows(region: ContactRegion, facts: DetailFacts): DetailRow[] {
  const bodies = (side: ContactSide) => side.bodies.map((each) => `${shortBody(facts.bodyLabel, each.body)}${each.piece > 0 ? ` piece ${each.piece}` : ""}`).join(", ");
  const faces = (side: ContactSide) => `${side.faces.length} face${side.faces.length === 1 ? "" : "s"}, ${formatValue(side.area)} mm²`;
  return [
    { label: "Scope Mode", value: region.scope === "automatic" ? "Automatic" : "Manual" },
    { label: "Contact Bodies", value: bodies(region.contact) },
    { label: "Contact", value: faces(region.contact) },
    { label: "Target Bodies", value: bodies(region.target) },
    { label: "Target", value: faces(region.target) },
    { label: "Type", value: CONTACT_TYPE_LABELS[region.type] },
    { label: "Formulation", value: FORMULATIONS[region.type] },
    { label: "Suppressed", value: region.suppressed ? "Yes" : "No" },
  ];
}

/** What the Details pane lists for the selected node, as label and value. */
export function nodeDetails(node: TreeNode | null, facts: DetailFacts): DetailRow[] {
  const { study, summary, units } = facts;
  if (!node)
    return [
      { label: "Analysis Type", value: ANALYSIS_LABELS[study.type] },
      { label: "Bodies", value: study.bodies.length === 0 ? "All" : study.bodies.map(facts.bodyLabel).join(", ") },
      ...(study.type === "modal" && study.modes ? [{ label: "Modes", value: String(study.modes.count) }] : []),
    ];
  const object = node.object;
  switch (object.kind) {
    case "group": {
      const rows: DetailRow[] = [{ label: "Status", value: object.step.detail, error: node.status === "error" }];
      if (object.step.key === "gluing" && facts.tolerance !== undefined) rows.push({ label: "Tolerance Value", value: `${formatValue(facts.tolerance)} mm` }, { label: "Group By", value: "Bodies" });
      if (object.step.key === "solution" && summary) {
        rows.push({ label: "Unknowns", value: String(summary.unknowns) }, { label: "Solver", value: SOLVERS[summary.method] ?? summary.method });
        if (summary.method === "lanczos" || summary.method === "amg-cg") rows.push({ label: "Iterations", value: String(summary.iterations) });
        if (summary.type === "linearStatics" && summary.contact) {
          const last = summary.contact.steps[summary.contact.steps.length - 1];
          rows.push({ label: "Contact Iterations", value: String(summary.contact.iterations) });
          if (last) rows.push({ label: "Penetration", value: `${formatValue(last.penetration)} mm` }, { label: "Force Change", value: formatValue(last.forceChange) });
        }
        if ("reactions" in summary) rows.push({ label: "Total Reaction", value: vectorText(summary.reactionTotal, units) }, { label: "Applied Loads", value: vectorText(summary.applied, units) });
        rows.push({ label: "Time", value: `${summary.seconds.toFixed(1)} s` });
        if (summary.type === "modal") for (const free of summary.freeBodies) rows.push({ label: facts.bodyLabel(free.body), value: `Free, ${free.motions.length} rigid modes` });
      }
      if (object.step.key === "results" && summary && summary.type !== "modal" && "heatFlows" in summary && summary.heatFlows) {
        for (const flow of summary.heatFlows) rows.push({ label: flow.name, value: `${formatValue(flow.heat)} W` });
        rows.push({ label: "Balance", value: `${formatValue(summary.heatFlows.reduce((sum, flow) => sum + flow.heat, 0))} W` });
        if (summary.type === "thermal") rows.push({ label: "Imbalance", value: formatValue(summary.imbalance) });
      }
      return rows;
    }
    case "objects":
      return [];
    case "body":
      return [{ label: "Material", value: object.material ?? DEFAULT_MATERIAL_LABEL }];
    case "meshBody": {
      const body = object.body;
      if (body.error) return [{ label: "Status", value: body.error, error: true }];
      if (body.elements === undefined) return [{ label: "Status", value: "Not meshed" }];
      const rows: DetailRow[] = [
        ...(body.current === false ? [{ label: "Status", value: "Out of date", error: true }] : []),
        { label: "Nodes", value: String(body.nodes ?? 0) },
        { label: "Elements", value: String(body.elements ?? 0) },
        { label: "Element Size", value: `${formatValue(body.size)} mm` },
      ];
      const quality = body.quality;
      if (quality)
        rows.push(
          { label: "Aspect Ratio Mean", value: formatValue(quality.aspectMean) },
          { label: "Aspect Ratio Max", value: formatValue(quality.aspectMax) },
          { label: "Aspect Ratio > 10", value: String(quality.poor) },
          { label: "Jacobian Ratio Min", value: formatValue(quality.jacobianMin) },
          ...(quality.straightened > 0 ? [{ label: "Straightened", value: String(quality.straightened) }] : []),
        );
      if (body.warning) rows.push({ label: "Warning", value: body.warning, error: true });
      return rows;
    }
    case "item":
      return [{ label: "Type", value: ITEM_LABELS[object.item.type] }, { label: "Value", value: itemSummary(object.item, units) }, ...(object.item.suppressed ? [{ label: "Suppressed", value: "Yes" }] : [])];
    case "region": {
      const solved = summary?.type === "linearStatics" ? summary.contact?.contacts.find((each) => each.id === object.region.id) : undefined;
      return [...regionRows(object.region, facts), ...(solved ? forceRows(solved.normalForce, units, "Normal Force ") : [])];
    }
    case "problem":
      return [{ label: "Problem", value: object.message, error: true }];
    case "mode":
      return [
        { label: "Frequency", value: object.mode.rigid ? "Rigid" : `${formatValue(object.mode.frequency)} Hz` },
        { label: "Mass X", value: `${percent(object.mode.participation[0])} %` },
        { label: "Mass Y", value: `${percent(object.mode.participation[1])} %` },
        { label: "Mass Z", value: `${percent(object.mode.participation[2])} %` },
      ];
    case "reaction":
      return [{ label: "Boundary Condition", value: object.constraint }, ...forceRows(object.force, units)];
    case "field":
      return summary ? fieldRows(summary, object.field, units) : [];
  }
}

/** What a navigator line shows in the view: bodies or faces selected, or the two sides of joins with every other body faded. */
export type NodeFocus = { kind: "bodies"; bodies: string[] } | { kind: "faces"; faces: string[]; bodies: string[] } | { kind: "sides"; source: string[]; target: string[] };

function joinsUnder(node: TreeNode, focused = node.id): { source: string[]; target: string[] } {
  const { object } = node;
  const own = object.kind === "region" && (!object.region.suppressed || node.id === focused) ? { source: [...object.region.contact.faces], target: [...object.region.target.faces] } : { source: [], target: [] };
  for (const child of node.children) {
    const under = joinsUnder(child, focused);
    own.source.push(...under.source);
    own.target.push(...under.target);
  }
  return own;
}

export function focusOf(node: TreeNode): NodeFocus | null {
  const { object } = node;
  if (object.kind === "meshBody") return { kind: "bodies", bodies: [object.body.body] };
  if (object.kind === "body") return { kind: "bodies", bodies: [object.body] };
  if (object.kind === "item") {
    const { item } = object;
    const faces = "faces" in item ? item.faces : [];
    // Heat generation in no body named is in every body: nothing in particular to show.
    const bodies = "bodies" in item ? (item.bodies ?? []) : [];
    return faces.length > 0 || bodies.length > 0 ? { kind: "faces", faces: [...faces], bodies: [...bodies] } : null;
  }
  if (object.kind !== "region" && object.kind !== "group" && object.kind !== "objects") return null;
  const joins = joinsUnder(node);
  return joins.source.length > 0 || joins.target.length > 0 ? { kind: "sides", ...joins } : null;
}

/** The navigator line a body picked in the view stands for: its mesh, else its material. */
export function lineOfBody(tree: readonly TreeNode[], body: string): string | null {
  let material: string | null = null;
  const visit = (nodes: readonly TreeNode[]): string | null => {
    for (const node of nodes) {
      if (node.object.kind === "meshBody" && node.object.body.body === body) return node.id;
      if (node.object.kind === "body" && node.object.body === body) material ??= node.id;
      const found = visit(node.children);
      if (found) return found;
    }
    return null;
  };
  return visit(tree) ?? material;
}

/** The line of a tree by its id. */
export function nodeById(tree: readonly TreeNode[], id: string): TreeNode | null {
  for (const node of tree) {
    if (node.id === id) return node;
    const found = nodeById(node.children, id);
    if (found) return found;
  }
  return null;
}
