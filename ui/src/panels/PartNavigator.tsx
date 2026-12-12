// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatLength } from "../app/units";
import { useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import * as app from "../app/controller";
import { parameterExpression } from "../app/expressionList";
import { dcsComponentsShown } from "../app/navigatorTree";
import { arrowPick, leadOf, pickRow } from "../app/rangeSelect";
import { store, useApp } from "../app/store";
import type { Feature, FeatureGroup, FeatureInfo } from "../engine/types";
import { AnalysisFolder } from "./Curvature";
import { MeasurementFolder } from "./KeptMeasurements";
import { Icon, type IconName } from "./icons";
import * as assemblyApp from "../app/assembly";
import { bodyRowLabel, bodySelected, featureBodyIndices, listsBodies, type BodyRow } from "../app/bodyList";
import { BodiesExpander, BodyList } from "./BodyList";
import { Cell } from "./Panels";
import { ColumnBorder, useColumnResize } from "./ColumnResize";
import { currentAfterDrop } from "./rollback";
import { SketchNavigator } from "./SketchNavigator";
import { ROW_SHAPE } from "../theme";
import { t } from "../i18n/i18n";

const ICONS: Partial<Record<string, IconName>> = {
  point: "point",
  line: "line",
  arc: "arc",
  circle: "circle",
  rectangle: "rectangle",
  polygon: "polygon",
  helix: "helix",
  spline: "spline",
  projectCurve: "projectCurve",
  intersectionCurve: "intersectionCurve",
  offsetCurve: "offsetCurve",
  extractCurve: "compositeCurve",
  compositeCurve: "compositeCurve",
  bridgeCurve: "bridgeCurve",
  sweepAlongGuide: "sweep",
  tube: "tube",
  rib: "rib",
  sheetTab: "sheetTab",
  sheetFlange: "flange",
  sheetContourFlange: "contourFlange",
  sheetBend: "bend",
  sheetJog: "jog",
  sheetHem: "hemFlange",
  sheetClosedCorner: "closedCorner",
  sheetBreakCorner: "breakCorner",
  sheetUnbend: "unbend",
  sheetRebend: "rebend",
  sheetFlatSolid: "flatSolid",
  sheetFlatPattern: "flatPattern",
  sketch: "sketch",
  extrude: "extrude",
  revolve: "revolve",
  hole: "hole",
  edgeBlend: "edgeBlend",
  faceBlend: "faceBlend",
  chamfer: "chamfer",
  block: "block",
  cylinder: "cylinder",
  cone: "cone",
  sphere: "sphere",
  unite: "unite",
  subtract: "subtract",
  intersect: "intersect",
  datumPlane: "datumPlane",
  rasterImage: "rasterImage",
  datumAxis: "datumAxis",
  datumCsys: "datumCsys",
  pattern: "patternFeature",
  mirrorFeature: "mirrorFeature",
  mirrorBody: "mirrorGeometry",
  shell: "shell",
  draft: "draft",
  offsetFace: "offsetFace",
  scaleBody: "scaleBody",
  trimBody: "trimBody",
  splitBody: "splitBody",
  deleteBody: "deleteBody",
  moveObject: "moveObject",
  importedBody: "body",
  frozenBody: "frozenBody",
  deleteFace: "deleteFace",
  moveFace: "moveFace",
  offsetRegion: "offsetRegion",
  replaceFace: "replaceFace",
  resizeBlend: "resizeBlend",
  resizeHole: "resizeHole",
  linearDimension: "linearDimension",
  boundedPlane: "boundedPlane",
  thicken: "thicken",
  sew: "sew",
  trimSheet: "trimSheet",
  extendSheet: "extendSheet",
  offsetSurface: "offsetSurface",
  variableOffset: "variableOffset",
  variableOffsetFace: "variableOffsetFace",
  unsew: "unsew",
  untrim: "untrim",
  trimAndExtend: "trimAndExtend",
  patch: "patch",
  throughCurves: "throughCurves",
  ruled: "ruled",
  swept: "swept",
  fillSurface: "fillSurface",
  nSidedSurface: "nSidedSurface",
  bridgeSurface: "bridgeSurface",
  lawExtension: "lawExtension",
  globalShaping: "globalShaping",
  throughCurveMesh: "throughCurveMesh",
  patchOpenings: "patchOpenings",
  boss: "boss",
  pocket: "pocket",
  pad: "pad",
  slot: "slot",
  groove: "groove",
  thread: "thread",
  patternGeometry: "patternGeometry",
  patternFace: "patternFace",
  mirrorFace: "mirrorFace",
};

/** The feature being dragged in the Model History, to drop it before another. */
let dragged: number | null = null;

/** The rows shown, features and bodies, in the order of the tree: a folded group leaves none of its features in the document. */
const shownRows = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('[aria-label="Part Navigator"] [data-feature-id], [aria-label="Part Navigator"] [data-body], [aria-label="Part Navigator"] [data-dcs]')].map((row) => (row.dataset.body !== undefined ? `b:${row.dataset.body}` : row.dataset.dcs !== undefined ? "f:0" : `f:${row.dataset.featureId}`));

/** True when the click was a Shift click, which has then selected the range of rows from the anchor. */
function extendedTo(key: string, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean {
  const pick = pickRow("part", shownRows(), key, { shift: event.shiftKey, toggle: event.ctrlKey || event.metaKey });
  if (!event.shiftKey) return false;
  app.selectFeatureRange(pick.keys.map((each) => (each.startsWith("b:") ? { body: each.slice(2) } : { feature: Number(each.slice(2)) })), pick.mode === "add");
  return true;
}

const typing = (target: EventTarget): boolean => target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.getAttribute("role") === "separator");

/** Up and Down in the tree select the previous and next shown row, as a click on it would; Shift extends the range. */
function stepRows(event: ReactKeyboardEvent<HTMLElement>, selected: readonly string[]): void {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented || typing(event.target)) return;
  const pick = arrowPick("part", shownRows(), selected, event.key, event.shiftKey);
  if (selected.length > 0) event.preventDefault();
  if (!pick) return;
  app.selectFeatureRange(pick.keys.map((each) => (each.startsWith("b:") ? { body: each.slice(2) } : { feature: Number(each.slice(2)) })), pick.mode === "add");
  const reached = leadOf("part") ?? "";
  const row = reached === "f:0" ? "[data-dcs]" : reached.startsWith("f:") ? `[data-feature-id="${reached.slice(2)}"]` : `[data-body="${reached.slice(2)}"]`;
  const found = event.currentTarget.querySelector<HTMLElement>(row);
  (found?.querySelector<HTMLElement>("[data-row-name]") ?? event.currentTarget).focus();
  found?.scrollIntoView({ block: "nearest" });
}

const WIDTH_KEY = "monge3d.navigatorWidth";
const MIN_WIDTH = 200;
const MAX_WIDTH = 560;
const DEFAULT_WIDTH = 320;
/** The graphics window keeps at least this much room, whatever width was stored on a wider screen. */
const VIEWPORT_ROOM = 360;

const DETAILS_KEY = "monge3d.detailsOpen";

function clampWidth(width: number): number {
  const max = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - VIEWPORT_ROOM));
  return Math.round(Math.min(max, Math.max(MIN_WIDTH, width)));
}

function storedWidth(): number {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY));
    return value > 0 ? clampWidth(value) : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

let navigatorWidth = storedWidth();
const widthListeners = new Set<() => void>();

function setNavigatorWidth(width: number, keep: boolean) {
  navigatorWidth = clampWidth(width);
  for (const listener of widthListeners) listener();
  if (keep) storeWidth(navigatorWidth);
}

/** One width for the resource bar, whichever navigator tab is showing. */
/** A volume or an area of the displayed part: two decimals in millimetres, four in inches. */
function measured(value: number, power: 2 | 3): string {
  const units = store.get().document?.units;
  return units === "in" ? formatLength(value, units, power) : `${value.toFixed(2)} mm${power === 2 ? "²" : "³"}`;
}

export function useNavigatorWidth(): number {
  return useSyncExternalStore(
    (listener) => {
      widthListeners.add(listener);
      return () => widthListeners.delete(listener);
    },
    () => navigatorWidth,
  );
}

/** The resize handle on the inner edge of the resource bar; dragging it outwards widens the bar on either side. */
export function NavigatorGrip() {
  const width = useNavigatorWidth();
  const right = useApp("preferences").resourceBarSide === "right";
  const grow = right ? -1 : 1;
  const start = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = navigatorWidth;
    const move = (moved: PointerEvent) => setNavigatorWidth(startWidth + grow * (moved.clientX - startX), false);
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      storeWidth(navigatorWidth);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };
  return (
    <div
      role="separator"
      aria-label="Resize Navigator"
      aria-orientation="vertical"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={start}
      onDoubleClick={() => setNavigatorWidth(DEFAULT_WIDTH, true)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        event.stopPropagation();
        setNavigatorWidth(navigatorWidth + (event.key === "ArrowLeft" ? -16 : 16) * grow, true);
      }}
      className={`absolute inset-y-0 ${right ? "-left-1" : "-right-1"} z-10 w-2 cursor-col-resize hover:bg-[var(--accent)]/30 focus-visible:bg-[var(--accent)]/30 focus-visible:outline-none`}
    />
  );
}

/**
 * The columns of the tree after Name's Part Navigator. Their widths are variables set on the panel
 * and shared by the header and every row; Name takes what is left of the resizable panel.
 */
const UP_TO_DATE_COLUMN = "w-[var(--col-upToDate)] shrink-0";
const LAYER_COLUMN = "w-[var(--col-layer)] shrink-0";
const COLUMN_DEFAULTS = { upToDate: 64, layer: 40 };

/** The keys that move the focused rollback bar, by the Feature Replay step they take. */
const BAR_KEYS: Partial<Record<string, "first" | "back" | "forward" | "last">> = { ArrowUp: "back", ArrowDown: "forward", Home: "first", End: "last" };

function storeWidth(width: number) {
  try {
    localStorage.setItem(WIDTH_KEY, String(width));
  } catch {
    // Storage refused (private window, blocked site data): the width lasts for the session only.
  }
}

/**
 * Dependencies colouring of the tree: the direct parents and children of the one selected
 * feature. Parents are green rather than usual pink, which would read as the magenta of
 * preselection.
 */
function relationTo(feature: Feature, chosen: Feature | undefined): "parent" | "child" | undefined {
  if (!chosen || chosen.id === feature.id) return undefined;
  if (chosen.dependsOn.includes(feature.id)) return "parent";
  if (feature.dependsOn.includes(chosen.id)) return "child";
  return undefined;
}

interface RowProps {
  feature: Feature;
  current: boolean;
  draggable?: boolean;
  depth?: number;
  /** Whether a feature that created several bodies lists them under its row. */
  listBodies?: boolean;
}

function Row(props: RowProps) {
  const document = useApp("document");
  const internal = (document?.features ?? []).filter((each) => each.owner === props.feature.id);
  if (internal.length > 0) return <OwnerFeatureRow {...props} internal={internal} />;
  if (props.feature.type === "pattern" && !props.feature.suppressed && !props.feature.inactive) return <PatternFeatureRow {...props} />;
  return props.listBodies && listsBodies(props.feature.info.bodies?.length ?? 0) ? <BodiesFeatureRow {...props} /> : <FeatureRow {...props} />;
}

/** The instances of a pattern besides the original: those built, those suppressed, those left out, in index order. */
export function patternInstances(feature: Feature): { index: [number, number]; state: "built" | "suppressed" | "left out"; reason?: string }[] {
  const layout = (feature.info as { layout?: { index: [number, number] }[] }).layout ?? [];
  const suppressed = (feature.params as { suppressed?: [number, number][] }).suppressed ?? [];
  const all = [
    ...layout.map(({ index }) => ({ index, state: "built" as const })),
    ...suppressed.map((index) => ({ index, state: "suppressed" as const })),
    ...((feature.info as FeatureInfo).failed ?? []).flatMap((copy) => {
      const index = copy.instance.split(",").map(Number);
      return index.length === 2 && index.every(Number.isFinite) ? [{ index: index as [number, number], state: "left out" as const, reason: copy.reason }] : [];
    }),
  ];
  const seen = new Set<string>();
  return all.filter(({ index }) => !seen.has(String(index)) && Boolean(seen.add(String(index)))).sort((a, b) => a.index[0] - b.index[0] || a.index[1] - b.index[1]);
}

/** A pattern's row, which folds its instances under it; each can be suppressed and restored from there. */
function PatternFeatureRow(props: RowProps) {
  const [open, setOpen] = useState(false);
  const busy = useApp("busy");
  const sketch = useApp("sketch");
  const instances = patternInstances(props.feature);
  if (instances.length === 0) return <FeatureRow {...props} />;
  const label = app.featureLabel(props.feature);
  const indent = 4 + ((props.depth ?? 0) + 1) * 14;
  return (
    <>
      <FeatureRow
        {...props}
        expander={
          <button type="button" aria-label={`${open ? "Collapse" : "Expand"} Instances of ${label}`} aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen(!open); }} className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[var(--text-dim)] hover:text-[var(--text)]">
            <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true" fill="currentColor">
              <path d={open ? "M0 2 L8 2 L4 7 Z" : "M2 0 L7 4 L2 8 Z"} />
            </svg>
          </button>
        }
      />
      {open &&
        instances.map(({ index, state, reason }) => {
          const name = `Instance (${index[0]}, ${index[1]})`;
          const off = state === "suppressed";
          return (
            <li key={String(index)} data-instance={String(index)} data-state={state} title={reason ? app.readable(reason) : undefined} style={{ paddingLeft: indent }} className={`${ROW_SHAPE} flex items-center gap-1 px-1 py-px text-[13px]`}>
              <input
                type="checkbox"
                aria-label={`${off ? "Unsuppress" : "Suppress"} ${name} of ${label}`}
                title={off ? t("Suppressed") : t("Clear to suppress")}
                checked={!off}
                disabled={busy || sketch !== null}
                onChange={() => void app.suppressPatternInstance(props.feature.id, index, !off)}
                className="h-3 w-3 shrink-0 accent-[var(--ok)]"
              />
              <span className={`min-w-0 flex-1 truncate ${off ? "text-[var(--text-dim)]" : ""}`}>{name}</span>
              {state === "left out" && (
                <span className="text-[var(--accent)]" role="img" aria-label="left out">
                  <Icon name="warning" size={13} />
                </span>
              )}
            </li>
          );
        })}
    </>
  );
}

/** The row of a feature with internal sketches, folded under it. */
function OwnerFeatureRow(props: RowProps & { internal: Feature[] }) {
  const [open, setOpen] = useState(false);
  const { internal, ...row } = props;
  const label = app.featureLabel(props.feature);
  return (
    <>
      <FeatureRow
        {...row}
        expander={
          <button type="button" aria-label={`${open ? "Collapse" : "Expand"} ${label}`} aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen(!open); }} className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[var(--text-dim)] hover:text-[var(--text)]">
            <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true" fill="currentColor">
              <path d={open ? "M0 2 L8 2 L4 7 Z" : "M2 0 L7 4 L2 8 Z"} />
            </svg>
          </button>
        }
      />
      {open && internal.map((sketch) => <FeatureRow key={sketch.id} feature={sketch} current={false} draggable={false} depth={(props.depth ?? 0) + 1} />)}
    </>
  );
}

/** The row of a feature that created several bodies, a node that folds them under it. */
function BodiesFeatureRow(props: RowProps) {
  const { bodies, indices, open, setOpen } = useFeatureBodies(props.feature);
  if (indices.length === 0) return <FeatureRow {...props} />;
  const at = (offset: number | null) => (offset === null ? null : (indices[offset] ?? null));
  return (
    <>
      <FeatureRow {...props} expander={<BodiesExpander of={app.featureLabel(props.feature)} open={open} onToggle={() => setOpen(!open)} />} />
      {open && (
        <li role="none">
          <BodyList
            rows={indices.map((index) => bodies.rows[index]!)}
            indent={22 + (props.depth ?? 0) * 14}
            onSelect={(_, offset, event) => bodies.select(indices[offset]!, event)}
            onToggle={(_, offset) => bodies.toggle(indices[offset]!)}
            onHover={(offset) => bodies.hover(at(offset))}
            onMenu={
              bodies.work
                ? undefined
                : (row, event) => {
                    const main = document.querySelector("main")!.getBoundingClientRect();
                    app.navigatorBodyMenu(row.name, Math.max(4, event.clientX - main.left), event.clientY - main.top);
                  }
            }
          />
        </li>
      )}
    </>
  );
}

function FeatureRow({ feature, current, draggable = true, depth = 0, expander }: RowProps & { expander?: ReactNode }) {
  const selection = useApp("selection");
  const hover = useApp("hover");
  const renaming = useApp("renaming");
  const sketch = useApp("sketch");
  const command = useApp("command");
  const busy = useApp("busy");
  const part = useApp("document");
  const label = app.featureRowLabel(feature);
  const selected = selection.some((target) => target.kind === "feature" && target.id === feature.id);
  const preselected = hover?.kind === "feature" && hover.id === feature.id;
  const only = selection.length === 1 && selection[0]!.kind === "feature" ? selection[0]!.id : undefined;
  const relation = relationTo(feature, only === undefined ? undefined : part?.features.find((candidate) => candidate.id === only));
  const editing = sketch?.featureId === feature.id;
  const failed = feature.error !== "" && !feature.suppressed;
  const hidden = feature.type === "sketch" && !app.sketchVisible(feature.id);
  // Edit with Rollback: what follows the feature edited is not built until OK, and shows so.
  const edited = command ? app.rolledBackAt() : null;
  const features = part?.features ?? [];
  const rolledAway = edited !== null && features.findIndex((each) => each.id === feature.id) > features.findIndex((each) => each.id === edited);
  const inactive = feature.inactive || rolledAway;
  const locked = sketch !== null || busy;
  // A pattern or a mirror made without some of its copies is up to date, with a warning.
  const leftOut = !failed && (feature.info.failed?.length ?? 0) > 0;
  const state = feature.suppressed ? "suppressed" : inactive ? "inactive" : failed ? "failed" : leftOut ? "copies left out" : "up to date";
  const dim = feature.suppressed || hidden || inactive;
  const comment = (feature.params as { comment?: string }).comment ?? "";
  const frozen = feature.type === "frozenBody";
  const note = frozen ? (feature.info.upstreamChanged ? t("Frozen: upstream changes not followed") : t("Frozen: not parametric")) : feature.type === "placeholder" ? t("Not rebuilt") : undefined;
  return (
    <li
      data-state={state}
      data-feature-id={feature.id}
      data-relation={relation}
      aria-selected={selected}
      aria-current={current ? "step" : undefined}
      title={failed ? app.readable(feature.error) : inactive ? t("Inactive") : note}
      data-frozen={frozen ? (feature.info.upstreamChanged ? "upstream changed" : "frozen") : undefined}
      draggable={draggable && !locked && !command}
      onDragStart={() => (dragged = feature.id)}
      // Not prevented where the feature cannot go: the pointer shows the drop is refused.
      onDragOver={(event) => dragged !== null && app.canMoveBefore(dragged, feature.id) && event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (dragged !== null && app.canMoveBefore(dragged, feature.id)) void app.reorderFeature(dragged, { before: feature.id });
        dragged = null;
      }}
      onDragEnd={() => (dragged = null)}
      onMouseEnter={() => app.hoverTarget({ kind: "feature", id: feature.id })}
      onMouseLeave={() => app.hoverTarget(null)}
      onContextMenu={(event) => {
        event.preventDefault();
        const bounds = document.querySelector("main")!.getBoundingClientRect();
        app.navigatorMenu(feature.id, Math.max(4, event.clientX - bounds.left), event.clientY - bounds.top);
      }}
      style={depth > 0 ? { paddingLeft: 2 + depth * 14 } : undefined}
      className={`${ROW_SHAPE} flex items-center gap-1 px-0.5 py-px text-[13px] ${frozen ? "border-t border-[var(--accent)]" : ""} ${inactive ? "italic" : ""} ${selected ? "bg-[var(--row-selected)]" : preselected ? "bg-[var(--row-preselected)]" : relation === "parent" ? "bg-[var(--row-parent)]" : relation === "child" ? "bg-[var(--row-child)]" : inactive ? "bg-[var(--row-inactive)]" : ""}`}
    >
      {expander ?? <span aria-hidden="true" className="w-3 shrink-0" />}
      {inactive ? (
        // A rolled back feature is not built, so there is nothing to suppress: the check box gives
        // way to the mark of the rollback bar, as SolidWorks greys out what is below its bar.
        <span role="img" aria-label={`${label} rolled back`} title={t("Rolled back")} className="flex h-3 w-3 shrink-0 items-center justify-center text-[var(--rollback)]">
          <Icon name="rolledBack" size={12} />
        </span>
      ) : (
        <input
          type="checkbox"
          aria-label={`${feature.suppressed ? "Unsuppress" : "Suppress"} ${label}`}
          title={feature.suppressed ? t("Suppressed") : t("Clear to suppress")}
          checked={!feature.suppressed}
          disabled={locked}
          onChange={() => void app.toggleSuppressed(feature.id)}
          className="h-3 w-3 shrink-0 accent-[var(--ok)]"
        />
      )}
      <span className={dim ? "text-[var(--text-dim)]" : "text-[var(--accent)]"}>
        <Icon name={ICONS[feature.type] ?? (feature.type === "placeholder" ? "notRebuilt" : "feature")} size={15} />
      </span>
      {renaming === feature.id ? (
        <input
          aria-label="Feature name"
          autoFocus
          defaultValue={app.givenName(feature)}
          placeholder={app.systemLabel(feature)}
          onFocus={(event) => event.target.select()}
          onBlur={(event) => void app.renameFeature(feature.id, event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          className="min-w-0 flex-1 border border-[var(--accent)] bg-[var(--field)] px-1 outline-none"
        />
      ) : (
        <button
          type="button"
          data-row-name
          onClick={(event) => {
            if (extendedTo(`f:${feature.id}`, event)) return;
            app.selectFeature(feature.id, event.ctrlKey || event.metaKey);
          }}
          onDoubleClick={() => {
            if (!command) app.editFeature(feature.id);
          }}
          title={failed || inactive || note ? undefined : label}
          className={`min-w-0 flex-1 truncate text-left ${dim ? "text-[var(--text-dim)]" : ""} ${editing ? "font-semibold" : ""}`}
        >
          {label}
        </button>
      )}
      {current && (
        <span className="text-[var(--ok)]" title={t("Current Feature")} role="img" aria-label="Current Feature">
          <Icon name="current" size={13} />
        </span>
      )}
      {comment && <span className="max-w-20 truncate text-xs text-[var(--text-dim)]">{comment}</span>}
      <span data-col="upToDate" className={`${UP_TO_DATE_COLUMN} flex justify-center`} aria-label={state} role="img">
        {feature.suppressed || inactive ? null : failed ? (
          <span className="text-[var(--error)]"><Icon name="cancel" size={13} /></span>
        ) : leftOut ? (
          <span className="text-[var(--accent)]" title={t("Some copies cannot be built and are left out")}>
            <Icon name="warning" size={13} />
          </span>
        ) : frozen && feature.info.upstreamChanged ? (
          <span className="text-[var(--accent)]"><Icon name="frozenBody" size={13} /></span>
        ) : (
          <span className="text-[var(--ok)]"><Icon name="ok" size={13} /></span>
        )}
      </span>
      <span data-col="layer" className={`${LAYER_COLUMN} truncate text-center text-xs not-italic text-[var(--text-dim)]`} aria-label={`Layer of ${label}`}>
        {feature.layer ?? ""}
      </span>
    </li>
  );
}

/** The node of a feature group, which folds its features under it. */
function GroupRow({ group, count, depth, open, onToggle }: { group: FeatureGroup; count: number; depth: number; open: boolean; onToggle(): void }) {
  const renaming = useApp("renamingGroup");
  useApp("document");
  const sketch = useApp("sketch");
  const busy = useApp("busy");
  const locked = sketch !== null || busy;
  const suppressed = app.groupSuppressed(group.id);
  return (
    <li
      aria-label={`Group ${group.name}`}
      data-group-id={group.id}
      style={depth > 0 ? { paddingLeft: 8 + depth * 14 } : undefined}
      onContextMenu={(event) => {
        event.preventDefault();
        const bounds = document.querySelector("main")!.getBoundingClientRect();
        app.groupMenu(group.id, Math.max(4, event.clientX - bounds.left), event.clientY - bounds.top);
      }}
      className="flex items-center gap-1 px-2 py-px text-[13px]"
    >
      <button type="button" aria-label={`${open ? "Collapse" : "Expand"} ${group.name}`} aria-expanded={open} onClick={onToggle} className="w-3 text-[var(--text-dim)]">
        <Icon name="chevronDown" size={11} />
      </button>
      <input
        type="checkbox"
        aria-label={`${suppressed ? "Unsuppress" : "Suppress"} ${group.name}`}
        title={suppressed ? t("Suppressed") : t("Clear to suppress")}
        checked={!suppressed}
        disabled={locked || count === 0}
        onChange={() => void app.toggleGroupSuppressed(group.id)}
        className="h-3 w-3 shrink-0 accent-[var(--ok)]"
      />
      <span className="text-[var(--accent)]">
        <Icon name="feature" size={15} />
      </span>
      {renaming === group.id ? (
        <input
          aria-label="Group name"
          autoFocus
          defaultValue={group.name}
          onFocus={(event) => event.target.select()}
          onBlur={(event) => void app.renameGroup(group.id, event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
          className="min-w-0 flex-1 border border-[var(--accent)] bg-[var(--field)] px-1 outline-none"
        />
      ) : (
        <span className="min-w-0 flex-1 truncate" onDoubleClick={onToggle}>
          {group.name} <span className="text-[var(--text-dim)]">({count})</span>
        </span>
      )}
    </li>
  );
}

/** The rows of the Model History: a group stands where its first feature is, however deep, with its features and groups under it. */
function HistoryRows({ features, current, barAfter, bar, closed, setClosed }: { features: Feature[]; current: (feature: Feature) => boolean; barAfter: number; bar: ReactNode; closed: number[]; setClosed(closed: number[]): void }) {
  const document = useApp("document");
  const groups = document?.groups ?? [];
  const byId = new Map(groups.map((group) => [group.id, group]));
  const order = new Map(features.map((feature, index) => [feature.id, index]));
  const above = (group: FeatureGroup) => groups.find((other) => (other.groups ?? []).includes(group.id));
  // The guards against a group met twice hold only for a file whose groups loop, which the engine never writes.
  const deep = (group: FeatureGroup, seen = new Set<number>()): number[] => {
    if (seen.has(group.id)) return [];
    seen.add(group.id);
    return [...group.features.filter((id) => order.has(id)), ...(group.groups ?? []).flatMap((id) => (byId.has(id) ? deep(byId.get(id)!, seen) : []))];
  };
  const first = (group: FeatureGroup) => Math.min(...deep(group).map((id) => order.get(id)!));
  const outermost = (id: number) => {
    let group = groups.find((each) => each.features.includes(id));
    for (const seen = new Set<number>(); group && !seen.has(group.id); ) {
      seen.add(group.id);
      const up = above(group);
      if (!up) break;
      group = up;
    }
    return group;
  };
  const withBar = (id: number, node: ReactNode) => (id === barAfter ? [node, bar] : [node]);
  const shown = (group: FeatureGroup, depth: number, path: ReadonlySet<number>): ReactNode[] => {
    const open = !closed.includes(group.id);
    const toggle = () => setClosed(open ? [...closed, group.id] : closed.filter((id) => id !== group.id));
    const members = deep(group);
    const node = <GroupRow key={`group-${group.id}`} group={group} count={members.length} depth={depth} open={open} onToggle={toggle} />;
    if (!open) return members.includes(barAfter) ? [node, bar] : [node];
    const inner = new Set([...path, group.id]);
    const children = [
      ...group.features.flatMap((id) => {
        const member = features.find((each) => each.id === id);
        return member && !(member.owner !== undefined && order.has(member.owner)) ? [{ at: order.get(id)!, rows: () => withBar(id, <Row key={id} feature={member} current={current(member)} depth={depth + 1} listBodies />) }] : [];
      }),
      ...(group.groups ?? []).flatMap((id) => {
        const sub = byId.get(id);
        return sub && !inner.has(id) && Number.isFinite(first(sub)) ? [{ at: first(sub), rows: () => shown(sub, depth + 1, inner) }] : [];
      }),
    ].sort((a, b) => a.at - b.at);
    return [node, ...children.flatMap((child) => child.rows())];
  };
  return (
    <>
      {features.flatMap((feature, index) => {
        if (feature.owner !== undefined && order.has(feature.owner)) return feature.id === barAfter ? [bar] : [];
        const group = outermost(feature.id);
        if (!group) return withBar(feature.id, <Row key={feature.id} feature={feature} current={current(feature)} listBodies />);
        return first(group) === index ? shown(group, 0, new Set()) : [];
      })}
    </>
  );
}

/** The expressions the user made, those no feature owns: a node above the Model History, folded at first. */
function UserExpressions() {
  const expressions = (useApp("document")?.expressions ?? []).filter((expression) => expression.owner === undefined);
  const [open, setOpen] = useState(false);
  if (expressions.length === 0) return null;
  return (
    <div aria-label="User Expressions" className="text-[13px]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-1 px-2 pt-1 text-left font-medium hover:bg-[var(--hover)]">
        <span aria-hidden className="inline-block w-3 text-[10px]">{open ? "\u25be" : "\u25b8"}</span>
        {t("User Expressions")} <span className="font-normal text-[var(--text-dim)]">({expressions.length})</span>
      </button>
      {open && (
        <ul className="pl-5">
          {expressions.map((expression) => (
            <li key={expression.name} className="truncate" title={t("Double-click to edit")} onDoubleClick={() => app.openPanel("expressions")}>
              {expression.name} = {expression.formula}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The expressions of a sketch, its dimensions that have a name: their formula is edited here as in
 * the Expressions dialog, the sketch and what follows it replayed as one step.
 */
function SketchExpressions({ feature }: { feature: Feature }) {
  const document = useApp("document");
  const editing = useApp("sketch");
  const [problem, setProblem] = useState("");
  const own = (document?.expressions ?? []).filter((expression) => expression.owner === feature.id);
  const locked = editing ? "Finish the sketch being edited first" : undefined;
  return (
    <>
      <table aria-label="Sketch expressions" className="mb-1 w-full table-fixed">
        <thead>
          <tr className="text-left text-[var(--text-dim)]">
            <th className="w-14 font-normal">{t("Name")}</th>
            <th className="font-normal">{t("Formula")}</th>
            <th className="w-16 font-normal">{t("Value")}</th>
          </tr>
        </thead>
        <tbody>
          {own.map((expression) => (
            <tr key={expression.name}>
              <td className="truncate">{expression.name}</td>
              <td className="truncate">
                <Cell label={`Formula of ${expression.name}`} value={expression.formula} locked={locked} onCommit={(formula) => void app.changeExpression({ update: expression.name, formula }).then(setProblem)} />
              </td>
              <td className={`truncate ${expression.error ? "text-[var(--error)]" : ""}`} title={expression.error || undefined} aria-label={`Value of ${expression.name}`}>
                {expression.error ? t("no value") : Number(expression.value.toFixed(4))}
              </td>
            </tr>
          ))}
          {own.length === 0 && (
            <tr>
              <td colSpan={3} className="text-[var(--text-dim)]">
                {t("No dimension of this sketch is an expression. Right-click a dimension in the sketch and choose Convert to Expression, or type a value starting with =.")}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {problem && (
        <p role="alert" className="mb-1 text-[var(--error)]">
          {problem}
        </p>
      )}
    </>
  );
}

/** A value of the Details panel: double-click to type another. */
function DetailValue({ feature, name, value }: { feature: Feature; name: string; value: number }) {
  const [text, setText] = useState<string | null>(null);
  const stored = storedValue(feature, name);
  if (text === null) {
    return (
      <button type="button" title={t("Double-click to edit")} aria-label={`${app.parameterLabel(name)} value`} onDoubleClick={() => setText(typeof stored === "string" ? stored : String(Number(value.toFixed(6))))} className="w-full truncate text-left hover:bg-[var(--hover)]">
        {Number(value.toFixed(4))}
      </button>
    );
  }
  return (
    <input
      aria-label={`${app.parameterLabel(name)} value`}
      autoFocus
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => setText(null)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          // A refusal raises the Alert within this keydown and focuses its OK button: the keypress of the
          // same Enter, not prevented, would go to that button and close the Alert at once.
          event.preventDefault();
          void app.setFeatureValue(feature.id, name, text);
          setText(null);
        }
        if (event.key === "Escape") setText(null);
        event.stopPropagation();
      }}
      className="w-full border border-[var(--accent)] bg-[var(--field)] px-1 outline-none"
    />
  );
}

/** The expression of a parameter, by its name: a click types another name, which every formula using it follows. */
function DetailExpression({ feature, name }: { feature: Feature; name: string }) {
  const [text, setText] = useState<string | null>(null);
  const expressions = useApp("document")?.expressions ?? [];
  const own = parameterExpression(expressions, feature.id, name);
  const label = `${app.parameterLabel(name)} expression`;
  if (!own) {
    return (
      <span aria-label={label} title={t("No expression")} className="block w-full truncate text-[var(--text-dim)]">
        {"\u00a0"}
      </span>
    );
  }
  if (text === null) {
    return (
      <button type="button" aria-label={label} title={`${own.name} = ${own.formula}. Click to rename`} onClick={() => setText(own.name)} className="w-full truncate text-left text-[var(--text-dim)] hover:bg-[var(--hover)]">
        {/* A formula is shown as the reference shows it, p2=thickness; a plain number is already the value. */}
        {Number.isFinite(Number(own.formula)) ? own.name : `${own.name}=${own.formula}`}
      </button>
    );
  }
  const commit = () => {
    const to = text.trim();
    setText(null);
    if (!to || to === own.name) return;
    void app.changeExpression({ rename: own.name, to }).then((refusal) => {
      if (refusal) store.set({ alert: `${own.name}: ${refusal}` });
    });
  };
  return (
    <input
      aria-label={`Name of ${label}`}
      autoFocus
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => setText(null)}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
        if (event.key === "Escape") setText(null);
        event.stopPropagation();
      }}
      className="w-full border border-[var(--accent)] bg-[var(--field)] px-1 outline-none"
    />
  );
}

function storedOpen(): boolean {
  try {
    return localStorage.getItem(DETAILS_KEY) !== "closed";
  } catch {
    return true;
  }
}

function storeOpen(open: boolean) {
  try {
    localStorage.setItem(DETAILS_KEY, open ? "open" : "closed");
  } catch {
    // Storage refused: the panel state lasts for the session only.
  }
}

/** What a parameter was given as: a formula when it is one. */
function storedValue(feature: Feature, key: string): unknown {
  let at: unknown = feature.params;
  if (key.startsWith("constraint.")) return (feature.params as { constraints?: { id: number; value?: unknown }[] }).constraints?.find((constraint) => constraint.id === Number(key.slice(11)))?.value;
  for (const part of key.split(".")) at = at !== null && typeof at === "object" ? (at as Record<string, unknown>)[part] : undefined;
  return at !== null && typeof at === "object" && "value" in at ? at.value : at;
}

/** The bodies of the part, or of the work part in an assembly, with what their rows do. */
function usePartBodies() {
  const document = useApp("document");
  const names = useApp("names");
  const selection = useApp("selection");
  const bodyDisplay = useApp("bodyDisplay");
  const typeFilter = useApp("typeFilter");
  useApp("assembly");
  useApp("componentBodiesRead");
  const work = assemblyApp.workPart()?.occurrence ?? null;
  const ofWork = work ? assemblyApp.componentBodyList(work) : [];
  const selectedFaces = new Set(selection.flatMap((target) => (target.kind === "face" ? [target.id] : [])));
  const ranges = names?.bodies ?? [];
  const given = new Map((document?.bodies ?? []).map((body) => [body.name, body.attributes?.name]));
  const rows: BodyRow[] = work
    ? ofWork.map((body) => ({ name: body.name, label: body.label, hidden: assemblyApp.componentBodyHidden(work, body.name), selected: bodySelected(body.faces, selectedFaces, typeFilter === "body") }))
    : ranges.map((range, index) => ({ name: range.name, label: bodyRowLabel(given.get(range.name), index), hidden: bodyDisplay[range.name]?.hidden ?? false, selected: selection.some((target) => target.kind === "body" && target.id === index + 1) }));
  return {
    rows,
    work: work !== null,
    select: (index: number, event: ReactMouseEvent) => (work ? assemblyApp.selectComponentBody(work, ofWork[index]!, event.ctrlKey || event.metaKey) : app.selectBody(rows[index]!.name, event.ctrlKey || event.metaKey)),
    toggle: (index: number) => (work ? assemblyApp.setComponentBodyHidden(work, ofWork[index]!, !rows[index]!.hidden) : app.setBodyDisplay(rows[index]!.name, { hidden: !rows[index]!.hidden })),
    hover: (index: number | null) => (work ? assemblyApp.hoverComponentBody(index === null ? null : (ofWork[index] ?? null)) : app.hoverTarget(index === null ? null : { kind: "body", id: index + 1 })),
  };
}

/**
 * The bodies a feature created, when it created several: listed under its row, folded at first, opened
 * at the row of a body picked in the graphics window.
 */
function useFeatureBodies(feature: Feature) {
  const bodies = usePartBodies();
  const indices = featureBodyIndices(feature.info.bodies, bodies.rows);
  const [open, setOpen] = useState(false);
  const anySelected = indices.some((index) => bodies.rows[index]!.selected);
  const [wasSelected, setWasSelected] = useState(anySelected);
  if (wasSelected !== anySelected) {
    setWasSelected(anySelected);
    if (anySelected) setOpen(true);
  }
  return { bodies, indices, open, setOpen };
}

/**
 * The Part Navigator: the Model History in timestamp order, or the bodies with the
 * features that made them. A check box suppresses a feature, a column tells whether it is up to
 * date, the current feature is marked and those after it are inactive. Below, the Dependencies
 * and the Details of the selected feature.
 */
export function PartNavigator() {
  const panel = useRef<HTMLElement>(null);
  const resize = useColumnResize("part", COLUMN_DEFAULTS, panel);
  const document = useApp("document");
  const none = useApp("doc") === null;
  const assemblyDatums = useApp("datumsVisible");
  useApp("hiddenWorkDatums");
  useApp("assembly");
  // While a component is the work part, the Datum Coordinate System listed is the work part's.
  const work = app.workAbsoluteHidden();
  const datums = work ? !work.includes("csys") : assemblyDatums;
  useApp("document");
  const hiddenDatums = work ?? app.storedHiddenParts();
  const selection = useApp("selection");
  const bodyNames = useApp("names")?.bodies;
  const selectedRows = selection.flatMap((target) => (target.kind === "feature" ? [`f:${target.id}`] : target.kind === "body" && bodyNames?.[target.id - 1] ? [`b:${bodyNames[target.id - 1]!.name}`] : []));
  // Folded unless the DCS is selected; a click on the arrow overrides that until the selection of the DCS changes.
  const dcsSelected = selectedRows.includes("f:0");
  const [dcsOpen, setDcsOpen] = useState<boolean | null>(null);
  const [dcsWas, setDcsWas] = useState(dcsSelected);
  if (dcsWas !== dcsSelected) {
    setDcsWas(dcsSelected);
    setDcsOpen(null);
  }
  const dcsShown = dcsComponentsShown(dcsOpen, dcsSelected);
  const timestampOrder = useApp("timestampOrder");
  const busy = useApp("busy");
  const sketch = useApp("sketch");
  const bodyDisplay = useApp("bodyDisplay");
  const command = useApp("command");
  const width = useNavigatorWidth();
  const right = useApp("preferences").resourceBarSide === "right";
  // Where the rollback bar is drawn while it is dragged, until the engine has rolled the part back.
  const [barPreview, setBarPreview] = useState<number | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(storedOpen);
  // The groups folded in the Model History; Expand All and Collapse All of the background menu set them all.
  const [closedGroups, setClosedGroups] = useState<number[]>([]);
  const features = document?.features ?? [];
  const failed = features.filter((feature) => feature.error !== "" && !feature.suppressed && !feature.inactive);
  const stats = document?.stats;
  const current = document?.current || features.at(-1)?.id || 0;
  const chosen = selection.length === 1 && selection[0]!.kind === "feature" ? features.find((feature) => feature.id === selection[0]!.id) : undefined;
  const children = chosen ? features.filter((feature) => feature.dependsOn.includes(chosen.id)) : [];
  const parents = chosen ? features.filter((feature) => chosen.dependsOn.includes(feature.id)) : [];
  const values = Object.entries(chosen?.info.values ?? {});
  const inches = document?.units === "in";
  const replay = (step: "first" | "back" | "forward" | "last", label: string, icon: IconName) => (
    <button type="button" aria-label={label} title={label} disabled={busy || sketch !== null || features.length === 0} onClick={() => app.replay(step)} className="rounded-[var(--radius-button)] p-0.5 enabled:hover:bg-[var(--hover)] disabled:opacity-40">
      <Icon name={icon} size={13} />
    </button>
  );
  const rollbackLocked = busy || sketch !== null || command !== null || features.length === 0;
  const startRollback = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || rollbackLocked) return;
    event.preventDefault();
    const handle = event.currentTarget;
    // The rows are measured once: the bar takes no height, so nothing moves under the pointer.
    const rows = [...(handle.closest("ul")?.querySelectorAll<HTMLElement>("li[data-feature-id]") ?? [])];
    const ids = rows.map((row) => Number(row.dataset.featureId));
    const middles = rows.map((row) => {
      const bounds = row.getBoundingClientRect();
      return bounds.top + bounds.height / 2;
    });
    let target: number | null = null;
    const move = (moved: PointerEvent) => {
      target = currentAfterDrop(ids, middles, moved.clientY, current);
      setBarPreview(target ?? current);
    };
    // Listened on the window, not captured by the bar: React moves the bar to another place in the
    // list as it previews, and a node taken out of the document loses its pointer capture.
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (target === null) setBarPreview(null);
      else void app.makeCurrent(target).finally(() => setBarPreview(null));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  const rollbackBar = (
    <li
      key="rollback-bar"
      role="separator"
      aria-label="Rollback Bar"
      aria-orientation="horizontal"
      aria-disabled={rollbackLocked}
      tabIndex={rollbackLocked ? -1 : 0}
      title={t("Rollback Bar")}
      onKeyDown={(event) => {
        const step = BAR_KEYS[event.key];
        if (!step || rollbackLocked) return;
        event.preventDefault();
        app.replay(step);
      }}
      className="relative h-0 focus-visible:outline-none [&:focus-visible>div>div]:ring-2 [&:focus-visible>div>div]:ring-[var(--accent)]"
    >
      <div onPointerDown={startRollback} className={`absolute inset-x-[var(--row-inset)] -top-1 z-[1] flex h-2 items-center ${rollbackLocked ? "" : "cursor-row-resize"}`}>
        <div className={`h-[3px] w-full rounded-full bg-[var(--rollback)] ${barPreview !== null ? "opacity-70" : ""}`} />
      </div>
    </li>
  );
  // A feature that created several bodies, an import of several solids above all, is listed under each of them.
  const onBody = (feature: Feature, body: string): boolean => {
    const made = feature.info.bodies;
    return made && made.length > 0 ? made.includes(body) : (feature.info.target ?? feature.info.body) === body;
  };
  const unused = features.filter((feature) => !(document?.bodies ?? []).some((body) => onBody(feature, body.name)));
  return (
    <aside ref={panel} aria-label="Part Navigator" style={{ width, ...resize.vars }} className={`relative flex shrink-0 flex-col ${right ? "border-l" : "border-r"} border-[var(--border)] bg-[var(--panel)] text-[var(--text)]`}>
      <NavigatorGrip />
      {sketch && <SketchNavigator />}
      <div className="flex items-center gap-1 border-b border-[var(--border)] bg-[var(--panel)] px-2 py-px text-xs">
        <span className="text-[var(--text-dim)]">{t("Current Feature")}</span>
        <span role="group" aria-label="Current Feature" className="flex">
          {replay("first", "Make First Feature Current", "replayFirst")}
          {replay("back", "Make Previous Feature Current", "replayBack")}
          {replay("forward", "Make Next Feature Current", "replayForward")}
          {replay("last", "Make Last Feature Current", "replayLast")}
        </span>
      </div>
      <div
        style={{ scrollbarGutter: "stable" }}
        tabIndex={-1}
        onKeyDown={(event) => stepRows(event, selectedRows)}
        className="min-h-0 flex-1 scroll-pt-5 overflow-y-auto outline-none"
        onContextMenu={(event) => {
          // Rows open their own menus; anywhere else in the tree, the menu of the navigator.
          if ((event.target as HTMLElement).closest("li, input, button, label, [role=row]")) return;
          event.preventDefault();
          const bounds = window.document.querySelector("main")!.getBoundingClientRect();
          app.navigatorBackgroundMenu(Math.max(4, event.clientX - bounds.left), event.clientY - bounds.top, {
            expandAll: () => setClosedGroups([]),
            collapseAll: () => setClosedGroups((document?.groups ?? []).map((group) => group.id)),
          });
        }}
      >
        {/* Inside the tree's scroller, the columns share its gutter and its row inset, so each title stands over its cells. */}
        <div role="row" aria-label="Columns" className="sticky top-0 z-[2] flex items-stretch gap-1 overflow-hidden border-b border-[var(--border)] bg-[var(--surface)] px-[calc(var(--row-inset)+2px)] text-[11px] leading-4 text-[var(--dim)]">
          <span role="columnheader" className="min-w-0 flex-1 truncate py-0.5">{t("Name")}</span>
          <span role="columnheader" data-col="upToDate" className={`${UP_TO_DATE_COLUMN} relative truncate py-0.5 text-center shadow-[inset_1px_0_var(--border)]`}>{t("Up to Date")}<ColumnBorder id="upToDate" resize={resize} label={t("Resize Column")} /></span>
          <span role="columnheader" data-col="layer" className={`${LAYER_COLUMN} relative truncate py-0.5 text-center shadow-[inset_1px_0_var(--border)]`}>{t("Layer")}<ColumnBorder id="layer" resize={resize} label={t("Resize Column")} /></span>
        </div>
        {none ? (
          <p className="px-2 py-3 text-xs text-[var(--text-dim)]">{t("No part is open.")}</p>
        ) : (
        <>
        <label className="flex items-center gap-1 px-2 pt-1 text-xs text-[var(--text-dim)]" title={t("Timestamp Order")}>
          <input type="checkbox" checked={timestampOrder} onChange={app.toggleTimestampOrder} className="h-3 w-3" />
          {t("Timestamp Order")}
        </label>
        <UserExpressions />
        <p className="px-2 pt-1 text-[13px] font-medium">{timestampOrder ? t("Model History") : t("Model")}</p>
        <ul aria-label="Model History">
          {document?.absoluteCsys !== false && (
          <li
            data-dcs
            aria-selected={selection.some((target) => target.kind === "feature" && target.id === 0)}
            onMouseEnter={() => app.hoverTarget({ kind: "feature", id: 0 })}
            onMouseLeave={() => app.hoverTarget(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              const bounds = window.document.querySelector("main")!.getBoundingClientRect();
              app.navigatorMenu(0, Math.max(4, event.clientX - bounds.left), event.clientY - bounds.top);
            }}
            className={`${ROW_SHAPE} flex flex-wrap items-center gap-1 px-0.5 py-px text-[13px] ${selection.some((target) => target.kind === "feature" && target.id === 0) ? "bg-[var(--row-selected)]" : ""}`}
          >
            <button type="button" aria-label={dcsShown ? "Collapse DCS" : "Expand DCS"} aria-expanded={dcsShown} onClick={() => setDcsOpen(!dcsShown)} className="w-3 text-[var(--text-dim)]">
              {dcsShown ? "\u25be" : "\u25b8"}
            </button>
            <input type="checkbox" aria-label="Show DCS" title={t("Show or hide")} checked={datums} onChange={app.toggleDatums} className="h-3 w-3 accent-[var(--ok)]" />
            <span className={datums ? "text-[var(--accent)]" : "text-[var(--text-dim)]"}>
              <Icon name="datum" size={15} />
            </span>
            <span className={`flex-1 cursor-default truncate ${datums ? "" : "text-[var(--text-dim)]"}`} onClick={(event) => app.selectFeature(0, event.ctrlKey || event.metaKey)}>
              {t("DCS (0)")}
            </span>
            {dcsShown && (
            <span className="order-last flex w-full gap-1 pl-[42px]">
            {(["X", "Y", "Z"] as const).map((letter) => (
              <button key={letter} type="button" aria-label={`${hiddenDatums.includes(`axis:${letter}`) ? "Show" : "Hide"} Datum Axis ${letter}`} title={`${hiddenDatums.includes(`axis:${letter}`) ? t("Show") : t("Hide")} datum axis ${letter}`} aria-pressed={!hiddenDatums.includes(`axis:${letter}`)} onClick={() => app.toggleDatumAxis(letter)} className={`rounded-[var(--radius-button)] px-0.5 text-[10px] ${hiddenDatums.includes(`axis:${letter}`) ? "text-[var(--text-dim)] line-through" : "text-[var(--accent)]"}`}>
                {letter}
              </button>
            ))}
            {(["XY", "XZ", "YZ"] as const).map((name) => (
              <button key={name} type="button" aria-label={`${hiddenDatums.includes(name) ? "Show" : "Hide"} Datum Plane ${name}`} title={`${hiddenDatums.includes(name) ? t("Show") : t("Hide")} datum plane ${name}`} aria-pressed={!hiddenDatums.includes(name)} onClick={() => app.toggleDatumPlane(name)} className={`rounded-[var(--radius-button)] px-0.5 text-[10px] ${hiddenDatums.includes(name) ? "text-[var(--text-dim)] line-through" : "text-[var(--accent)]"}`}>
                {name}
              </button>
            ))}
            </span>
            )}
            <span data-col="upToDate" className={`${UP_TO_DATE_COLUMN} flex justify-center text-[var(--ok)]`}><Icon name="ok" size={13} /></span>
            <span data-col="layer" className={LAYER_COLUMN} />
          </li>
          )}
          {timestampOrder && <HistoryRows features={features} current={(feature) => feature.id === current && features.length > 0 && document?.current !== 0} barAfter={barPreview ?? current} bar={rollbackBar} closed={closedGroups} setClosed={setClosedGroups} />}
        </ul>
        {!timestampOrder && (
          <ul aria-label="Bodies">
            {(document?.bodies ?? []).map((body) => (
              <li key={body.name}>
                <p className={`flex items-center gap-1 px-2 pt-1 text-[13px] font-medium ${bodyDisplay[body.name]?.hidden ? "text-[var(--text-dim)]" : ""}`}>
                  <Icon name="body" size={14} />
                  <span className="flex-1 cursor-default truncate" data-body={body.name} onClick={(event) => !extendedTo(`b:${body.name}`, event) && app.selectBody(body.name, event.ctrlKey || event.metaKey)}>
                    {app.bodyLabel(body.name)}
                  </span>
                  <button type="button" aria-label={`${bodyDisplay[body.name]?.hidden ? "Show" : "Hide"} ${app.bodyLabel(body.name)}`} title={bodyDisplay[body.name]?.hidden ? t("Show") : t("Hide")} onClick={() => app.setBodyDisplay(body.name, { hidden: !bodyDisplay[body.name]?.hidden })} className="text-[var(--text-dim)] hover:text-[var(--text)]">
                    <Icon name={bodyDisplay[body.name]?.hidden ? "suppress" : "show"} size={13} />
                  </button>
                </p>
                <ul className="pl-3">
                  {features.filter((feature) => onBody(feature, body.name)).reverse().map((feature) => <Row key={feature.id} feature={feature} current={false} draggable={false} />)}
                </ul>
              </li>
            ))}
            {unused.length > 0 && (
              <li>
                <p className="px-2 pt-1 text-[13px] font-medium">{t("Unused Items")}</p>
                <ul className="pl-3">
                  {unused.map((feature) => <Row key={feature.id} feature={feature} current={false} draggable={false} />)}
                </ul>
              </li>
            )}
          </ul>
        )}
        {features.length === 0 && <p className="px-2 py-3 text-xs text-[var(--text-dim)]">{t("The part is empty")}</p>}
        {failed.map((feature) => (
          <p key={feature.id} role="alert" className="mx-1 mt-1 rounded-[var(--radius-field)] border border-[var(--error)] px-1.5 py-0.5 text-xs text-[var(--error)]">
            {app.featureLabel(feature)}: {app.explainFailure(feature)}
          </p>
        ))}
        </>
        )}
      </div>
      {chosen && (
        <section aria-label="Dependencies" className="max-h-32 overflow-y-auto border-t border-[var(--border)] bg-[var(--panel)] px-2 py-1 text-xs">
          <p className="font-medium">{t("Dependencies")}</p>
          <p className="text-[var(--text-dim)]">{t("Children")}</p>
          <ul aria-label="Children" className="pl-2">
            {children.length === 0 ? <li className="text-[var(--text-dim)]">{t("none")}</li> : children.map((feature) => <li key={feature.id} className="bg-[var(--row-child)] px-1">{app.featureLabel(feature)}</li>)}
          </ul>
          <p className="text-[var(--text-dim)]">{t("Parents")}</p>
          <ul aria-label="Parents" className="pl-2">
            {parents.length === 0 ? <li className="text-[var(--text-dim)]">{t("none")}</li> : parents.map((feature) => <li key={feature.id} className="bg-[var(--row-parent)] px-1">{app.featureLabel(feature)}</li>)}
          </ul>
        </section>
      )}
      <SectionsFolder />
      <AnalysisFolder />
      <MeasurementFolder />
      <section aria-label="Details" className="max-h-64 overflow-y-auto border-t border-[var(--border)] bg-[var(--panel)] px-2 py-1 text-xs">
        <button
          type="button"
          aria-expanded={detailsOpen}
          onClick={() => {
            setDetailsOpen(!detailsOpen);
            storeOpen(!detailsOpen);
          }}
          className="flex w-full items-center gap-1 text-left font-medium hover:bg-[var(--hover)]"
        >
          <span aria-hidden className="inline-block w-3">{detailsOpen ? "\u25be" : "\u25b8"}</span>
          {t("Details")}
        </button>
        {detailsOpen && chosen?.type === "sketch" && <SketchExpressions key={chosen.id} feature={chosen} />}
        {detailsOpen && chosen && values.length > 0 && (
          <table aria-label="Parameters" className="mb-1 w-full table-fixed">
            <thead>
              <tr className="text-left text-[var(--text-dim)]">
                <th className="font-normal">{t("Parameter")}</th>
                {/* The engine does not say which parameters are lengths: a part in inches lists them in millimetres. */}
                <th className="w-16 font-normal" title={inches ? t("Lengths in millimeters, angles in degrees") : undefined}>
                  {inches ? t("Value (mm)") : t("Value")}
                </th>
                <th className="w-24 font-normal">{t("Expression")}</th>
              </tr>
            </thead>
            <tbody>
              {values.map(([name, value]) => {
                return (
                  <tr key={name}>
                    <td className="truncate">{t(app.parameterLabel(name))}</td>
                    <td>
                      <DetailValue feature={chosen} name={name} value={value} />
                    </td>
                    <td className="truncate">
                      <DetailExpression feature={chosen} name={name} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {!detailsOpen || none ? null : stats ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3">
            <dt className="text-[var(--text-dim)]">{t("Volume")}</dt>
            <dd data-testid="volume">{measured(stats.volume, 3)}</dd>
            <dt className="text-[var(--text-dim)]">{t("Surface Area")}</dt>
            <dd data-testid="area">{measured(stats.area, 2)}</dd>
            <dt className="text-[var(--text-dim)]">{t("Faces")}</dt>
            <dd data-testid="faces">{stats.faces}</dd>
            <dt className="text-[var(--text-dim)]">{t("Edges")}</dt>
            <dd data-testid="edges">{stats.edges}</dd>
            <dt className="text-[var(--text-dim)]">{t("Bodies")}</dt>
            <dd data-testid="bodies">{document?.bodies.length ?? 0}</dd>
          </dl>
        ) : (
          <p className="text-[var(--text-dim)]">{t("No solid body")}</p>
        )}
      </section>
    </aside>
  );
}

/**
 * Sections node: the view sections saved with the part. The check box clips one as the work
 * section; the shortcut menu makes it the work section, clips or unclips it, edits, renames or
 * deletes it.
 */
export function SectionsFolder() {
  const sections = useApp("sections");
  const clipped = useApp("sectionClipped");
  useApp("clipSection");
  const [open, setOpen] = useState(true);
  const [renaming, setRenaming] = useState<string | null>(null);
  if (sections.length === 0) return null;
  // Blur renames, once: Enter blurs, Escape leaves the field without renaming.
  const finish = (name: string, value: string | null) => {
    if (renaming !== name) return;
    setRenaming(null);
    if (value !== null && value.trim() && value.trim() !== name) void app.renameSection(name, value.trim());
  };
  return (
    <div aria-label="Sections" className="shrink-0 border-t border-[var(--border)] text-[13px]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-1 px-2 py-0.5 text-left font-medium hover:bg-[var(--hover)]">
        <span className="w-3 text-[10px]">{open ? "▾" : "▸"}</span>
        <Icon name="section" size={13} />
        {t("Sections")}
      </button>
      {open &&
        sections.map((section) => {
          const work = app.isWorkSection(section.name);
          const on = work && clipped;
          return (
            <div
              key={section.name}
              data-section={section.name}
              className="flex items-center gap-1 py-0.5 pr-2 pl-6 hover:bg-[var(--hover)]"
              onDoubleClick={() => app.editSavedSection(section.name)}
              onContextMenu={(event) => {
                event.preventDefault();
                const main = document.querySelector("main")!.getBoundingClientRect();
                store.set({
                  menu: {
                    x: event.clientX - main.left,
                    y: event.clientY - main.top,
                    items: [
                      on ? { label: "Unclip", action: () => app.setClipSection(null) } : { label: work ? "Clip" : "Make Work Section and Clip", action: () => app.applySavedSection(section.name) },
                      { label: "Edit", action: () => app.editSavedSection(section.name) },
                      { label: "Rename", action: () => setRenaming(section.name) },
                      { label: "Delete", icon: "delete", action: () => void app.deleteSection(section.name) },
                    ],
                  },
                });
              }}
            >
              <input type="checkbox" aria-label={`Clip ${section.name}`} checked={on} onChange={(event) => (event.target.checked ? app.applySavedSection(section.name) : app.setClipSection(null))} />
              {renaming === section.name ? (
                <input
                  aria-label="Section name"
                  autoFocus
                  defaultValue={section.name}
                  onFocus={(event) => event.target.select()}
                  onBlur={(event) => finish(section.name, event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                    if (event.key === "Escape") finish(section.name, null);
                  }}
                  className="h-5 flex-1 rounded-[var(--radius-field)] border border-[var(--accent)] bg-[var(--field)] px-1"
                />
              ) : (
                <span className={`truncate ${work ? "font-semibold" : ""}`}>
                  {section.name}
                  {work ? ` ${t("(Work)")}` : ""}
                </span>
              )}
            </div>
          );
        })}
    </div>
  );
}
