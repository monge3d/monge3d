// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";

import * as simulation from "../app/simulation";
import { activeStudy, BANDS, simulationState, studies, studyMemory, treeOf, useSimulation, type BodyMeshState, type NodeKey } from "../app/simulation";
import { CONTACT_TYPE_LABELS, flatten, isExpanded, modeTable, nodeDetails, type TreeNode, type TreeStatus } from "../app/simulationTree";
import { bodyLabel } from "../app/controller";
import { clampLegend } from "../app/resultsDisplay";
import { store, useApp, type MenuItem } from "../app/store";
import type { ContactType, MeshedBody, SimulationConstraint, SimulationLoad } from "../engine/types";

const CONTACT_TYPES = Object.entries(CONTACT_TYPE_LABELS) as [ContactType, string][];
import { BUTTON_SECONDARY, INPUT } from "./Dialog";
import { Icon, type IconName } from "./icons";
import { Spinner } from "./Spinner";
import { t, tm } from "../i18n/i18n";

const ROW = "flex w-[calc(100%-2*var(--row-inset))] cursor-default items-center gap-1 mx-[var(--row-inset)] rounded-[var(--radius-row)] py-px pr-2 text-left text-[13px]";

function openMenuAt(event: MouseEvent, items: MenuItem[]): void {
  event.preventDefault();
  const main = document.querySelector("main")!.getBoundingClientRect();
  store.set({ menu: { x: event.clientX - main.left, y: event.clientY - main.top, items } });
}

const GROUP_ICONS: Record<NodeKey, IconName> = { material: "body", mesh: "simMesh", gluing: "simGluing", contact: "simContact", constraints: "simFixed", loads: "simForce", solution: "simSolve", results: "simContour" };
const ITEM_ICONS: Record<(SimulationConstraint | SimulationLoad)["type"], IconName> = {
  fixed: "simFixed",
  pinned: "simPinned",
  simplySupported: "simSimplySupported",
  symmetric: "simSymmetric",
  userDefined: "simUserDefined",
  enforcedDisplacement: "simEnforced",
  force: "simForce",
  pressure: "simPressure",
  torque: "simTorque",
  bearing: "simBearing",
  gravity: "simGravity",
  temperature: "simTemperature",
  convection: "simConvection",
  heatFlux: "simHeatFlux",
  heatGeneration: "simHeatGeneration",
  bodyTemperature: "simTemperature",
};

function iconOf(node: TreeNode): IconName {
  const object = node.object;
  switch (object.kind) {
    case "group":
      return GROUP_ICONS[object.step.key];
    case "objects":
      return "simulation";
    case "body":
      return "body";
    case "meshBody":
      return "simMesh";
    case "item":
      return ITEM_ICONS[object.item.type];
    case "region":
      return object.region.type === "bonded" ? "simGluing" : "simContact";
    case "problem":
      return "warning";
    case "mode":
      return "simDeformed";
    case "reaction":
      return "simProbe";
    case "field":
      return "simContour";
  }
}

function StatusMark({ status }: { status: TreeStatus }) {
  if (status === "done")
    return (
      <span className="shrink-0 text-[var(--copper)]">
        <Icon name="ok" size={12} />
      </span>
    );
  if (status === "error")
    return (
      <span className="shrink-0 text-[var(--error)]">
        <Icon name="warning" size={12} />
      </span>
    );
  if (status === "missing") return <span className="inline-block h-[10px] w-[10px] shrink-0 rounded-full border border-[var(--dim)]" />;
  // Results kept from an earlier solve: still shown, to be solved again.
  if (status === "stale")
    return (
      <span title={t("Out of date: solve again")} className="shrink-0 text-[var(--warning,#c08020)]">
        <Icon name="ok" size={12} />
      </span>
    );
  return <span className="inline-block w-3 shrink-0" />;
}

const STATUS_WORDS: Record<Exclude<TreeStatus, null>, string> = { done: "done", missing: "missing", error: "failed", stale: "out of date" };

/** What a node does when opened: its command, the results it shows. */
function openOf(node: TreeNode): (() => void) | null {
  const object = node.object;
  switch (object.kind) {
    case "group":
      return () => simulation.openNode(object.step.key);
    case "body":
      return () => simulation.openNode("material");
    case "meshBody":
      return simulation.editMesh;
    case "item":
      return () => simulation.editItem(object.item.name);
    case "region":
      return () => simulation.editRegion(object.region.id);
    case "mode":
      return () => simulation.setMode(object.mode.mode);
    case "field":
      return () => {
        simulation.setField(object.field);
        if (simulationState().view !== "results") simulation.showResults();
      };
    default:
      return null;
  }
}

const MESH_STATE_LABELS: Record<BodyMeshState, string> = { waiting: "Waiting", meshing: "Meshing", done: "Meshed", failed: "Failed" };

function MeshStateIcon({ state }: { state: BodyMeshState }) {
  if (state === "meshing") return <Spinner />;
  if (state === "done") return <span className="text-[var(--copper)]"><Icon name="ok" size={13} /></span>;
  if (state === "failed") return <span className="text-[var(--error)]"><Icon name="warning" size={13} /></span>;
  return <span className="inline-block h-[11px] w-[11px] shrink-0 rounded-full border border-[var(--dim)]" />;
}

const hasMesh = (body: MeshedBody): boolean => body.elements !== undefined;

/** The shortcut menu of a node: only what works on it. */
function menuOf(node: TreeNode, rename: () => void): MenuItem[] {
  const object = node.object;
  const toggle = (names: string[]): MenuItem => ({ label: node.hidden ? "Show" : "Hide", icon: "show", action: () => simulation.setHidden(names, !node.hidden) });
  switch (object.kind) {
    case "group": {
      const key = object.step.key;
      if (key === "mesh") {
        const meshed = node.children.some((child) => child.object.kind === "meshBody" && hasMesh(child.object.body));
        return [
          { label: "Generate Mesh", icon: "simMesh", action: () => simulation.generateMesh() },
          ...(meshed ? [{ label: "Clear Generated Data", action: () => simulation.clearMesh() }] : []),
          { label: "Edit", icon: "rename", action: simulation.editMesh },
          ...(meshed ? [toggle(["mesh"])] : []),
        ];
      }
      if (key === "constraints" || key === "loads") {
        const names = node.children.flatMap((child) => (child.object.kind === "item" ? [child.object.item.name] : []));
        return names.length > 0 ? [toggle(names)] : [];
      }
      if (key === "solution")
        return [
          { label: "Solve", icon: "simSolve", action: simulation.solve },
          { label: "Model Setup Check", action: simulation.checkModel },
          { label: "Edit Solution Attributes", icon: "rename", action: simulation.editStudy },
          { label: "Clone", action: simulation.cloneStudy },
          { label: "Create Report", action: simulation.createReport },
        ];
      if (key === "results") return simulationState().summary ? [{ label: "Show Results", icon: "simContour", action: simulation.showResults }, { label: "Solve", icon: "simSolve", action: simulation.solve }] : [];
      if (key === "gluing")
        return [
          { label: "Edit", icon: "rename", action: () => simulation.openNode(key) },
          { label: "Insert Contact Region", icon: "simContact", action: () => simulation.openNode("contact") },
          ...(node.children.length > 0 ? [{ label: "Rename Based on Definition", action: simulation.renameRegionsByDefinition }] : []),
          { label: "Go To", children: [{ label: "Contacts for Selected Bodies", action: simulation.goToContactsOfSelection }, { label: "Bodies Without Contacts", action: simulation.selectBodiesWithoutContacts }] },
          { label: "Body Views", checked: simulationState().bodyViews, action: simulation.toggleBodyViews },
        ];
      return [{ label: "Edit", icon: "rename", action: () => simulation.openNode(key) }];
    }
    case "item":
      return [
        { label: "Edit", icon: "rename", action: () => simulation.editItem(object.item.name) },
        { label: "Rename", action: rename },
        toggle([object.item.name]),
        { label: object.item.suppressed ? "Unsuppress" : "Suppress", action: () => simulation.suppressItem(object.item.name, !object.item.suppressed) },
        { label: "Delete", icon: "delete", action: () => simulation.deleteItem(object.item.name) },
      ];
    case "region": {
      const { region } = object;
      const statics = activeStudy()?.type === "linearStatics";
      return [
        { label: "Edit", icon: "rename", action: () => simulation.editRegion(region.id) },
        ...(statics ? [{ label: "Change Type", children: CONTACT_TYPES.map(([type, label]): MenuItem => ({ label, checked: region.type === type, action: () => simulation.setRegionType(region.id, type) })) }] : []),
        ...(region.type === "frictionless" ? [{ label: "Flip Contact/Target", action: () => simulation.flipRegion(region.id) }] : []),
        { label: "Rename", action: rename },
        { label: region.suppressed ? "Unsuppress" : "Suppress", action: () => simulation.suppressRegion(region.id, !region.suppressed) },
        ...(region.scope === "manual" ? [{ label: "Delete", icon: "delete" as const, action: () => simulation.deleteRegion(region.id) }] : []),
      ];
    }
    case "meshBody": {
      const name = object.body.body;
      return [
        { label: "Generate Mesh On Selected Bodies", icon: "simMesh", action: () => simulation.generateMesh([name]) },
        ...(hasMesh(object.body) ? [{ label: "Clear Generated Data", action: () => simulation.clearMesh([name]) }] : []),
        { label: "Edit", icon: "rename", action: simulation.editMesh },
      ];
    }
    default:
      return [];
  }
}

function TreeLine({ node, depth, toggled, selected }: { node: TreeNode; depth: number; toggled: ReadonlyMap<string, boolean>; selected: string | null }) {
  const [renaming, setRenaming] = useState(false);
  const group = node.object.kind === "group" || node.object.kind === "objects";
  const open = isExpanded(node, toggled);
  const action = openOf(node);
  const menu = menuOf(node, () => setRenaming(true));
  const step = node.object.kind === "group" ? node.object.step : null;
  // A group still to do opens its command at a click: the guided flow.
  const click = () => {
    simulation.selectNode(node.id);
    if (step && node.status === "missing") action?.();
    else if (node.object.kind === "mode" || node.object.kind === "field") action?.();
  };
  const finish = (value: string | null) => {
    setRenaming(false);
    if (value !== null && node.object.kind === "item") simulation.renameItem(node.object.item.name, value);
    if (value !== null && node.object.kind === "region") simulation.renameRegion(node.object.region.id, value);
  };
  const label = node.object.kind === "meshBody" ? `Mesh of ${node.label}` : group && node.status ? `${node.label} (${STATUS_WORDS[node.status]})` : node.label;
  return (
    <li role="treeitem" aria-label={label} aria-expanded={node.children.length > 0 ? open : undefined} aria-selected={selected === node.id} className="flex flex-col">
      <div
        role={group ? "button" : undefined}
        aria-label={group ? label : undefined}
        data-done={node.status === "done" || undefined}
        data-mesh-state={node.meshing}
        className={`${ROW} ${selected === node.id ? "bg-[var(--row-selected)]" : "hover:bg-[var(--hover)]"} ${node.hidden ? "text-[var(--dim)]" : ""}`}
        style={{ paddingLeft: `${4 + depth * 14}px` }}
        onClick={click}
        onDoubleClick={() => (node.status !== "missing" || step?.key === "solution") && (step?.key === "solution" ? simulation.editStudy() : action?.())}
        onContextMenu={(event) => {
          simulation.selectNode(node.id);
          if (menu.length > 0) openMenuAt(event, menu);
          else event.preventDefault();
        }}
      >
        {node.children.length > 0 ? (
          <button
            type="button"
            aria-label={`${open ? "Collapse" : "Expand"} ${node.label}`}
            className={`w-3 shrink-0 text-[var(--dim)] ${open ? "" : "-rotate-90"}`}
            onClick={(event) => {
              event.stopPropagation();
              simulation.toggleGroup(node.id, !open);
            }}
          >
            <Icon name="chevronDown" size={10} />
          </button>
        ) : (
          <span className="inline-block w-3 shrink-0" />
        )}
        {node.meshing ? <MeshStateIcon state={node.meshing} /> : <StatusMark status={node.status} />}
        <Icon name={iconOf(node)} size={13} />
        {renaming ? (
          <input
            aria-label="Name"
            autoFocus
            defaultValue={node.label}
            onFocus={(event) => event.target.select()}
            onBlur={(event) => finish(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") finish(null);
            }}
            className="h-5 min-w-0 flex-1 rounded-[var(--radius-field)] border border-[var(--accent)] bg-[var(--field)] px-1"
          />
        ) : (
          <span title={t(node.label)} className={`min-w-[2.5rem] truncate ${group ? "font-medium" : ""} ${node.suppressed ? "italic line-through" : ""}`}>{t(node.label)}</span>
        )}
        {group && (node.children.length > 0 || node.counted) && <span className="shrink-0 text-xs text-[var(--muted)]">{`(${node.children.length})`}</span>}
        {node.note && <span title={node.note} className="ml-auto min-w-0 truncate pl-2 text-xs text-[var(--muted)]">{node.note}</span>}
        {node.meshing && <span className={`ml-auto shrink-0 text-xs ${node.meshing === "failed" ? "text-[var(--error)]" : "text-[var(--muted)]"}`}>{t(MESH_STATE_LABELS[node.meshing])}</span>}
      </div>
      {open && node.children.length > 0 && (
        <ul role="group" aria-label={node.label}>
          {node.children.map((child) => (
            <TreeLine key={child.id} node={child} depth={depth + 1} toggled={toggled} selected={selected} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** The Details pane: what the selected line holds, as the part's Details. */
function Details({ node }: { node: TreeNode | null }) {
  const study = activeStudy()!;
  const units = useApp("document")?.units;
  const { summary, connections } = useSimulation();
  const rows = nodeDetails(node, { study, summary, units, bodyLabel, ...(connections ? { tolerance: connections.searchDistance } : {}) });
  return (
    <section aria-label="Simulation Details" className="max-h-[45%] shrink-0 overflow-y-auto border-t border-[var(--border)] bg-[var(--panel)] px-2 py-1 text-xs">
      <p className="font-medium">{node ? t(node.label) : study.name}</p>
      <dl className="grid grid-cols-[minmax(0,max-content)_minmax(6rem,1fr)] gap-x-3">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt title={t(row.label)} className="truncate text-[var(--muted)]">
              {t(row.label)}
            </dt>
            <dd aria-label={row.label} className={`min-w-0 break-words [font-family:var(--font-mono)] ${row.error ? "text-[var(--error)]" : ""}`}>
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The Simulation Navigator: the study, its groups of the guided flow with their objects, and the Details of the selected line. */
export function SimulationNavigator() {
  const state = useSimulation();
  useApp("document");
  const study = activeStudy();
  const all = studies();
  if (!study) {
    return (
      <div aria-label="Simulation Navigator" className="flex w-full min-w-0 flex-col gap-2 overflow-y-auto bg-[var(--panel)] p-2 text-[13px] text-[var(--text)]">
        <p className="text-[var(--muted)]">{t("No study")}</p>
        <button type="button" className={BUTTON_SECONDARY} onClick={simulation.newStudyCommand}>
          {t("New Study")}
        </button>
      </div>
    );
  }
  const tree = treeOf(study);
  const selected = flatten(tree).find((node) => node.id === state.selected) ?? null;
  const { toggled } = studyMemory(study.name);
  return (
    <div aria-label="Simulation Navigator" className="flex w-full min-w-0 flex-col bg-[var(--panel)] text-[var(--text)]">
      <div className="flex items-center gap-1 px-2 py-1">
        <select aria-label="Study" value={study.name} onChange={(event) => simulation.chooseStudy(event.target.value)} className={`${INPUT} h-6 min-w-0 flex-1`}>
          {all.map((each) => (
            <option key={each.name} value={each.name}>
              {each.name}
            </option>
          ))}
        </select>
        <button type="button" title={t("Clone Study")} aria-label="Clone Study" className="rounded-[var(--radius-button)] p-0.5 text-[var(--dim)] hover:bg-[var(--hover)]" onClick={simulation.cloneStudy}>
          <Icon name="copy" size={13} />
        </button>
        <button type="button" title={t("Delete Study")} aria-label="Delete Study" className="rounded-[var(--radius-button)] p-0.5 text-[var(--dim)] hover:bg-[var(--hover)]" onClick={() => simulation.deleteStudy(study.name)}>
          <Icon name="delete" size={13} />
        </button>
      </div>
      <ul role="tree" aria-label="Study" className="min-h-0 flex-1 overflow-y-auto pb-1" onClick={(event) => event.target === event.currentTarget && simulation.selectNode(null)}>
        {tree.map((node) => (
          <TreeLine key={node.id} node={node} depth={0} toggled={toggled} selected={state.selected} />
        ))}
      </ul>
      <Details node={selected} />
    </div>
  );
}

/**
 * The legend of the contour, in the part's units, inside the graphics window: dragged by any point of it,
 * kept whole in the window, where it was left remembered.
 */
export function ResultsLegend() {
  const state = useSimulation();
  const on = useApp("simulationApplication");
  const units = useApp("document")?.units;
  const ref = useRef<HTMLDivElement>(null);
  const [window, setWindow] = useState({ width: 0, height: 0 });
  const [own, setOwn] = useState({ width: 0, height: 0 });
  const legend = on ? simulation.resultsLegend(units) : null;
  useLayoutEffect(() => {
    const element = ref.current;
    const parent = element?.parentElement;
    if (!element || !parent) return;
    const measure = () => {
      setWindow({ width: parent.clientWidth, height: parent.clientHeight });
      setOwn({ width: element.offsetWidth, height: element.offsetHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    observer.observe(element);
    return () => observer.disconnect();
  }, [legend !== null]);
  if (!legend) return null;
  const place = window.width > 0 ? clampLegend(state.legendPlace, own, window) : state.legendPlace;
  const drag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const element = event.currentTarget;
    element.setPointerCapture(event.pointerId);
    const from = { x: event.clientX - place.x, y: event.clientY - place.y };
    const at = (move: PointerEvent) => clampLegend({ x: move.clientX - from.x, y: move.clientY - from.y }, own, window);
    const move = (each: PointerEvent) => simulation.placeLegend(at(each), false);
    const up = (each: PointerEvent) => {
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      simulation.placeLegend(at(each), true);
    };
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
  };
  const css = ([r, g, b]: readonly number[]) => `rgb(${Math.round(r! * 255)} ${Math.round(g! * 255)} ${Math.round(b! * 255)})`;
  return (
    <div
      ref={ref}
      role="figure"
      aria-label="Results legend"
      data-x={Math.round(place.x)}
      data-y={Math.round(place.y)}
      onPointerDown={drag}
      style={{ left: place.x, top: place.y }}
      className="absolute z-10 cursor-move select-none rounded-[var(--radius-field)] bg-[var(--chrome)]/90 p-2 text-[11px] text-[var(--text)] shadow"
    >
      <p className="font-medium">{legend.heading}</p>
      {legend.notes.map((note) => (
        <p key={note.text} className={note.error ? "text-[var(--error)]" : "mb-1 text-[var(--muted)]"}>
          {tm(note.text)}
        </p>
      ))}
      <div className="flex gap-1.5">
        <div className="relative flex w-3.5 flex-col-reverse" style={legend.banded ? undefined : { background: `linear-gradient(to top, ${legend.colours.map(css).join(", ")})` }}>
          {legend.banded && legend.colours.map((colour, band) => <span key={band} className="block h-4" style={{ background: css(colour) }} />)}
          {legend.marker && <span role="img" aria-label={`${legend.marker.label} marker`} title={t(legend.marker.label)} className="absolute -left-1 -right-1 h-0.5 bg-[var(--error)]" style={{ bottom: `${legend.marker.at * 100}%` }} />}
        </div>
        <div className="flex flex-col-reverse justify-between [font-family:var(--font-mono)]" style={{ minHeight: `${BANDS * 16}px` }}>
          {legend.ticks.map((tick, index) => (
            <span key={index} className="leading-none">
              {tick}
            </span>
          ))}
        </div>
      </div>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 [font-family:var(--font-mono)]">
        {legend.rows.map(([label, value]) => (
          <Fragment key={label}>
            <dt className="text-[var(--muted)]">{t(label)}</dt>
            <dd aria-label={ROW_LABELS[label] ?? label}>{value}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}

/** The modal solution's frequencies and effective masses, under the graphics window across its width, while the Results line is selected. */
export function TabularData() {
  const state = useSimulation();
  const on = useApp("simulationApplication");
  const table = on && state.summary?.type === "modal" && state.selected === "results" ? modeTable(state.summary) : null;
  if (!table) return null;
  return (
    <section aria-label="Tabular Data" className="max-h-48 shrink-0 overflow-auto border-t border-[var(--border)] bg-[var(--panel)] px-2 py-1 text-xs text-[var(--text)]">
      <p className="font-medium">{t("Tabular Data")}</p>
      <table aria-label="Tabular Data" className="border-collapse whitespace-nowrap text-right [font-family:var(--font-mono)]">
        <thead>
          <tr>
            {table.columns.map((column) => (
              <th key={column} scope="col" className="px-3 font-normal text-[var(--muted)] [font-family:var(--font-ui)]">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row[0]} className="border-t border-[var(--border)]">
              {row.map((cell, k) => (
                <td key={table.columns[k]} className="px-3">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const ROW_LABELS: Record<string, string> = { Max: "Maximum", Min: "Minimum", Identify: "Identified value" };

export function SimulationOverlays() {
  useEffect(() => simulation.followSimulation(), []);
  return null;
}
