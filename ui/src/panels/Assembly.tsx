// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import * as assembly from "../app/assembly";
import { useSpaceMouse } from "../app/spacemouse";
import { setSpaceMove, useSpaceMove } from "../app/spaceMove";
import { consultationReason } from "../app/consultation";
import { explodedMatrix, unexplodeComponents } from "../app/explosions";
import { addCount, withoutSuppressed, exceptionOf, CLEARANCE_KINDS, LINK_STATES, type LinkBrowserDialog, type ShowHideConstraintsDialog, insideWorkPart, listSelection, ANGLE_SUBTYPES, AXIS_CHOICES, CENTER_SUBTYPES, CONSTRAINT_TYPES, constraintSteps, type ConstraintStep, type CsysChoice, constraintInError, constraintInputOf, constraintStatusLabel, interferenceText, objectPrompt, ORIENTATIONS, originOf, takesComponents, takesValue, NO_TURN, type AddComponentDialog, type NewComponentDialog, type NewParentDialog, type ReferenceChoice, type ClearanceDialog, type ConstraintsDialog, type InterferenceDialog, type MoveComponentDialog, type MotionType, type ReplaceComponentDialog, type MakeUniqueDialog, type MirrorAssemblyDialog, uniqueNameProblem } from "../app/assemblyModel";
import { adoptIdentity, collapseAll, expandAll, isOpen, isPacked, keyMove, openAncestors, openPaths, packAll, packKey, packRows, revealSelection, setOpen, setPacked, subscribeTree, treeVersion, unpackedByDefault, visibleRows, type TreeRow } from "../app/navigatorTree";
import { memberVisibility } from "../app/componentMenuModel";
import { samePath } from "../app/quickPickModel";
import { arrowPick, leadOf, pickRow, rowsPicked } from "../app/rangeSelect";
import { usePartFiles } from "../app/partFiles";
import { store, useApp, type MenuItem } from "../app/store";
import type { AssemblyComponent, CollisionAction, ComponentPosition, MirrorType, PartDocumentState } from "../engine/types";
import { ColumnBorder, useColumnResize } from "./ColumnResize";
import { componentCount, componentLoadState, componentRepresentation, factsOfParts, LOAD_STATE_LABELS, LOAD_STATE_MARKS, movedColumn, REPRESENTATION_ICONS, REPRESENTATION_LABELS, toggledColumn, FROZEN_COLUMNS, frozenKey, frozenOrder, infoMarks, infoRank, keepColumns, keepView, NAVIGATOR_COLUMNS, nextSort, POSITION_ORDER, sortedRows, storedColumns, storedView, type NavigatorColumn, type NavigatorSort, type PartFacts, type SortKey } from "../app/navigatorColumns";
import { DrawingNavigator } from "../drawing/DrawingPanels";
import { pickAssemblyPath } from "../drawing/breaks/commands";
import { Block, Check, Choice, Dialog, DialogButtons, Field, INPUT, NumberInput, Problem, SelectionStep } from "./Dialog";
import { ComponentPatternsFolder, PatternComponent } from "./ComponentPatterns";
import { ComponentProperties } from "./ComponentProperties";
import { AssemblyFeaturesFolder } from "./AssemblyFeatures";
import { ConstraintNavigator } from "./ConstraintNavigator";
import { positionMark } from "../app/constraintNavigator";
import { referenceSetLabel } from "../app/referenceSetsModel";
import * as sets from "../app/arrangements";
import { Icon } from "./icons";
import { NAVIGATOR_TABS } from "./navigatorTabs";
import { NavigatorGrip, PartNavigator, SectionsFolder, useNavigatorWidth } from "./PartNavigator";
import { ReuseLibrary } from "./ReuseLibrary";
import { PmiNavigator } from "./Pmi";
import { SimulationNavigator } from "./Simulation";
import { animateMotionSetting, setAnimateMotionSetting } from "../viewport/motion";
import { ROW_SHAPE } from "../theme";
import { t } from "../i18n/i18n";

const POSITION_LABELS: Partial<Record<ComponentPosition | "notAnalysed", string>> = {
  fixed: "Fixed",
  fullyConstrained: "Fully constrained",
  partiallyConstrained: "Partially constrained",
  unconstrained: "Unconstrained: placed by its coordinates",
  suppressed: "Suppressed",
  notAnalysed: "Not analysed",
};

/** Assembly Navigator: the displayed part at the root, its components below with their check boxes. */
/** Where the explosion shown draws a component, published for automation; absent without an explosion. */
const drawnOrigin = (path: readonly number[]): string | undefined => {
  const matrix = explodedMatrix(path);
  return matrix ? originOf(matrix).map((value) => Math.round(value * 1000) / 1000 + 0).join(",") : undefined;
};

/** The pattern a component is an instance of: it is placed by the pattern, not by its own coordinates. */
const patternOf = (component: object): number | undefined => (component as { pattern?: number }).pattern;

/** The indent, check box, icon and a name of about a dozen characters: what a row keeps before its columns. */
const MIN_NAME_ROW = 150;
const ROW_INDENT = 14;

const positionOf = (component: AssemblyComponent): ComponentPosition | "notAnalysed" | undefined => component.position as ComponentPosition | "notAnalysed" | undefined;

function sortKey(column: NavigatorSort["column"], facts: Map<number, PartFacts>, label: (component: AssemblyComponent) => string): SortKey {
  switch (column) {
    case "name":
      return label;
    case "info":
      return (component) => infoRank(component, facts.get(component.doc));
    case "modified":
      return (component) => (facts.get(component.doc)?.modified ? 0 : 1);
    case "position":
      return (component) => POSITION_ORDER.indexOf(component.suppressed ? "suppressed" : (positionOf(component) ?? "none"));
    case "referenceSet":
      return (component) => referenceSetLabel(component.referenceSet);
    case "count":
      return (component, members) => (members ? members.reduce((sum, each) => sum + (componentCount(each) ?? 0), 0) : componentCount(component));
    case "partName":
      return (component) => component.partName;
    case "representation":
      return (component) => componentRepresentation(component, facts) ?? "";
    case "loadState":
      return (component) => LOAD_STATE_LABELS[componentLoadState(component, facts)];
  }
}

/** A component that gives expressions of its part values of its own: set on the Deform tab of its properties. */
function DeformedMark({ component }: { component: AssemblyComponent }) {
  const values = (component.deform ?? []).map((value) => `${value.name} = ${value.formula}`).join(", ");
  const title = component.deformError ? `Deformed, but shown as its part: ${component.deformError}` : `Deformed: ${values}`;
  return (
    <span data-deformed={component.deformError ? "failed" : "true"} title={title} className={`ml-1 text-[11px] font-semibold ${component.deformError ? "text-[var(--error)]" : "text-[var(--text-dim)]"}`}>
      D
    </span>
  );
}

const COLUMN_DEFAULTS = Object.fromEntries(NAVIGATOR_COLUMNS.map((column) => [column.id, column.width]));

function ColumnCell({ column, component, facts, members, all }: { column: NavigatorColumn; component: AssemblyComponent; facts: PartFacts | undefined; members?: readonly AssemblyComponent[] | undefined; all?: ReadonlyMap<number, PartFacts> }) {
  const cell = "truncate text-[11px] text-[var(--text-dim)]";
  switch (column) {
    case "info":
      return (
        <span data-column="info" className="flex items-center gap-0.5">
          {infoMarks(component, facts).map((mark) => (
            <span key={mark.kind} data-info={mark.kind} title={mark.title} className={`text-[11px] font-semibold ${mark.kind === "outOfDate" ? "text-[var(--error)]" : "text-[var(--text-dim)]"}`}>
              {mark.kind === "links" ? <Icon name="waveLink" size={11} /> : mark.kind === "outOfDate" ? <Icon name="warning" size={11} /> : mark.mark}
            </span>
          ))}
        </span>
      );
    case "modified":
      return (
        <span data-column="modified" data-modified={facts?.modified ? "true" : undefined} title={facts?.modified ? t("Modified") : undefined} className="text-center text-[13px] font-semibold">
          {facts?.modified ? "*" : ""}
        </span>
      );
    case "position": {
      const position = positionOf(component);
      const title = [position ? POSITION_LABELS[position] : undefined, component.error ? "a constraint is conflicting or lost" : undefined].filter(Boolean).join(": ") + (members && position ? `, of the first of ${members.length}: unpack to see each` : "");
      return (
        <span data-column="position" data-position={position} title={title || undefined} className={`${cell} ${component.error ? "text-[var(--error)]" : ""}`}>
          {positionMark(position === "notAnalysed" ? undefined : position)}
          {component.error ? "!" : ""}
        </span>
      );
    }
    case "referenceSet": {
      const label = referenceSetLabel(component.referenceSet);
      const fixed = Boolean(members) || component.path.length > 1 || !component.loaded;
      if (fixed) {
        return (
          <span data-column="referenceSet" title={`Display Set: ${label}`} className={cell}>
            {label}
          </span>
        );
      }
      return (
        <button
          type="button"
          data-column="referenceSet"
          aria-label={`Display Set of ${component.name || component.partName}`}
          aria-haspopup="menu"
          title={`Display Set: ${label}`}
          onClick={(event) => {
            event.stopPropagation();
            const main = document.querySelector("main")!.getBoundingClientRect();
            const box = event.currentTarget.getBoundingClientRect();
            store.set({ menu: { x: box.left - main.left, y: box.bottom - main.top, items: sets.referenceSetChoices(component) } });
          }}
          className={`${cell} cursor-pointer text-left underline decoration-dotted underline-offset-2 hover:text-[var(--text)]`}
        >
          {label}
        </button>
      );
    }
    case "count":
      return (
        <span data-column="count" className={`${cell} text-right`}>
          {members ? members.reduce((sum, each) => sum + (componentCount(each) ?? 0), 0) : (componentCount(component) ?? "-")}
        </span>
      );
    case "partName":
      return (
        <span data-column="partName" title={component.partName} className={cell}>
          {component.partName}
        </span>
      );
    case "representation": {
      const state = all ? componentRepresentation(component, all) : null;
      return (
        <CellMenu column="representation" state={state ?? undefined} title={state ? t(REPRESENTATION_LABELS[state]) : undefined} label={component.name || component.partName} items={members || !state ? [] : assembly.representationItems(component)} className={`${cell} flex items-center`}>
          {state && <Icon name={REPRESENTATION_ICONS[state]} size={12} />}
        </CellMenu>
      );
    }
    case "loadState": {
      const state = all ? componentLoadState(component, all) : "notLoaded";
      return (
        <CellMenu column="loadState" state={state} title={t(LOAD_STATE_LABELS[state])} label={component.name || component.partName} items={members ? [] : assembly.loadItems(component)} className={`${cell} flex items-center`}>
          {LOAD_STATE_MARKS[state]}
        </CellMenu>
      );
    }
  }
}

/** A cell that opens a menu of its own commands under it when it has any, a plain cell otherwise. */
function CellMenu({ column, state, title, label, items, className, children }: { column: string; state: string | undefined; title: string | undefined; label: string; items: MenuItem[]; className: string; children: ReactNode }) {
  const data = { "data-column": column, [column === "loadState" ? "data-load-state" : "data-representation"]: state, title };
  if (items.length === 0) return <span {...data} className={className}>{children}</span>;
  return (
    <button
      type="button"
      {...data}
      aria-label={`${column === "loadState" ? "Load State" : "Representation"} of ${label}`}
      aria-haspopup="menu"
      onClick={(event) => {
        event.stopPropagation();
        const main = document.querySelector("main")!.getBoundingClientRect();
        const box = event.currentTarget.getBoundingClientRect();
        store.set({ menu: { x: box.left - main.left, y: box.bottom - main.top, items } });
      }}
      className={`${className} cursor-pointer hover:text-[var(--text)]`}
    >
      {children}
    </button>
  );
}

export function AssemblyNavigator() {
  const state = useApp("assembly");
  const missing = new Set(usePartFiles().missing.map((each) => each.part));
  useApp("explodedView");
  const fileName = useApp("fileName");
  const selection = useApp("selection");
  const renaming = useApp("renamingComponent");
  const stack = useApp("displayStack");
  const openParts = useApp("openParts");
  const busy = useApp("busy");
  const [name, setName] = useState("");
  const [columns, setColumns] = useState(storedColumns);
  const panel = useRef<HTMLElement>(null);
  const resize = useColumnResize("assembly", COLUMN_DEFAULTS, panel);
  const doc = useApp("doc");
  // The identity of the displayed part outlives a reload of the page, the number of its document does not. Not
  // that of `document`, which is the work part's.
  const treeDoc = state?.occurrences.find((each) => each.path.length === 0)?.part ?? doc;
  // The order of a sort by a column whose values change under the pointer, taken when the header was clicked (each click makes a new `sort`), for the assembly shown then.
  useEffect(() => {
    if (doc !== null && typeof treeDoc === "string") adoptIdentity(doc, treeDoc);
  }, [doc, treeDoc]);
  const [frozen, setFrozen] = useState<{ doc: number | null; sort: NavigatorSort; order: Map<string, number> } | null>(null);
  const [view, setView] = useState(storedView);
  const { sort, includeConstraints, includeSuppressed } = view;
  const changeView = (next: Partial<typeof view>) => {
    const changed = { ...view, ...next };
    setView(changed);
    keepView(changed);
  };
  const setSort = (next: NavigatorSort | null) => changeView({ sort: next });
  const setIncludeConstraints = (next: boolean) => changeView({ includeConstraints: next });
  const shownColumns = columns.map((id) => NAVIGATOR_COLUMNS.find((column) => column.id === id)!);
  const facts = factsOfParts(state?.parts ?? []);
  const label = (component: AssemblyComponent) => component.name || component.partName || openParts.find((part) => part.doc === component.doc)?.name || `Component ${component.id}`;
  const components = includeSuppressed ? (state?.components ?? []) : withoutSuppressed(state?.components ?? []);
  const packing = { key: packKey, packed: (key: string) => isPacked(treeDoc, key) };
  let rows = sortedRows(components, sort, sortKey(sort?.column ?? "name", facts, label), 0, packing);
  if (sort && FROZEN_COLUMNS.includes(sort.column) && components.length > 0) {
    let taken = frozen;
    if (taken?.doc !== doc || taken.sort !== sort) {
      taken = { doc, sort, order: frozenOrder(rows) };
      setFrozen(taken);
    }
    rows = sortedRows(components, { column: sort.column, descending: false }, frozenKey(taken.order));
  }
  useSyncExternalStore(subscribeTree, treeVersion);
  const opened = openPaths(treeDoc);
  const treeRows: TreeRow[] = packRows(visibleRows(rows, opened), (key) => isPacked(treeDoc, key));
  // Past this width the tree scrolls sideways rather than squeezing the names out of sight.
  const treeWidth = MIN_NAME_ROW + Math.max(0, ...treeRows.map((row) => row.depth)) * ROW_INDENT + shownColumns.reduce((sum, column) => sum + (resize.widths[column.id] ?? column.width) + 6, 0);
  const rootFacts = doc === null ? undefined : facts.get(doc);
  const toggleColumn = (id: NavigatorColumn) => {
    chooseColumns(toggledColumn(columns, id));
    if (sort?.column === id) setSort(null);
  };
  const chooseColumns = (next: NavigatorColumn[]) => {
    setColumns(next);
    keepColumns(next);
  };
  const columnMenu = (event: MouseEvent) => {
    const header = (event.target as HTMLElement).closest<HTMLElement>("[data-header-column]")?.dataset.headerColumn as NavigatorColumn | undefined;
    const at = header ? columns.indexOf(header) : -1;
    event.preventDefault();
    const main = document.querySelector("main")!.getBoundingClientRect();
    store.set({
      menu: {
        x: event.clientX - main.left,
        y: event.clientY - main.top,
        items: [
          { label: "Columns", children: NAVIGATOR_COLUMNS.map((column) => ({ label: column.label, checked: columns.includes(column.id), action: () => toggleColumn(column.id) })) },
          ...(header && at >= 0 ? [{ label: "Move Column", children: [{ label: "Left", disabled: at === 0, action: () => chooseColumns(movedColumn(columns, header, -1)) }, { label: "Right", disabled: at === columns.length - 1, action: () => chooseColumns(movedColumn(columns, header, 1)) }] }] : []),
          { label: "Order", children: [{ label: "Chronological", checked: sort === null, action: () => setSort(null) }, { label: "Alphanumeric", checked: sort?.column === "name" && !sort.descending, action: () => setSort({ column: "name", descending: false }) }] },
          { label: "", separator: true },
          { label: "Pack All", checked: !unpackedByDefault(treeDoc), action: () => packAll(treeDoc, true) },
          { label: "Unpack All", checked: unpackedByDefault(treeDoc), action: () => packAll(treeDoc, false) },
          { label: "Expand All", action: () => expandAll(treeDoc, components) },
          { label: "Collapse All", action: () => collapseAll(treeDoc) },
          { label: "", separator: true },
          { label: "Include Suppressed Components", checked: includeSuppressed, action: () => changeView({ includeSuppressed: !includeSuppressed }) },
          { label: "Include Constraints", checked: includeConstraints, action: () => setIncludeConstraints(!includeConstraints) },
        ],
      },
    });
  };
  const work = assembly.workPart()?.occurrence ?? null;
  const isWork = (path: readonly number[]) => work !== null && path.length === work.length && insideWorkPart(path, work);
  const selectedPaths = new Set(selection.flatMap((target) => (target.kind === "component" ? [target.path.join("/")] : [])));
  const selected = (path: readonly number[]) => selectedPaths.has(path.join("/"));
  const rowSelected = (row: TreeRow) => (row.members ?? [row.component]).some((each) => selected(each.path));
  const selectRow = (row: TreeRow, toggle: boolean) => (row.members ? assembly.selectComponents(row.members.map((each) => each.path), toggle) : assembly.selectComponent(row.component.id, toggle, row.component.path));
  const rowKey = (row: TreeRow) => row.component.path.join("/");
  const clickRow = (row: TreeRow, event: MouseEvent) => {
    // The Settings of a drawing view picking components takes the row instead of selecting it.
    if (pickAssemblyPath(row.component.path)) return;
    const pick = pickRow("assembly", treeRows.map(rowKey), rowKey(row), { shift: event.shiftKey, toggle: event.ctrlKey || event.metaKey });
    if (pick.mode === "toggle") return selectRow(row, true);
    applyPick(pick.keys, pick.mode === "add");
  };
  const applyPick = (keys: readonly string[], add: boolean) => {
    const among = rowsPicked(treeRows, keys, rowKey);
    assembly.selectComponentRange(among.flatMap((each) => (each.members ?? [each.component]).map((member) => member.path)), add);
  };
  // A packed row stands for its first component: the one the unpacked rows would show first.
  const openRow = (row: TreeRow) => {
    const first = row.members?.[0] ?? row.component;
    if (first.loaded && !first.suppressed) assembly.makeWorkPart(first.path);
  };
  const reveal = useApp("revealComponent");
  useApp("assembly");
  // A component selected from the graphics window, or by a command, opens the path to its row and unpacks, while it stays selected, the groups above it.
  useEffect(() => {
    const paths = selection.flatMap((target) => (target.kind === "component" ? [target.path] : []));
    revealSelection(treeDoc, components, paths);
    for (const path of paths) openAncestors(treeDoc, path);
    const last = paths[paths.length - 1];
    if (last) store.set({ revealComponent: [...last] });
  }, [selection, treeDoc]); // eslint-disable-line react-hooks/exhaustive-deps
  const keyOnTree = (event: KeyboardEvent) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (event.ctrlKey || event.altKey || event.metaKey || ((event.target as HTMLElement).closest("input, textarea, select") !== null)) return;
      const selectedKeys = treeRows.filter(rowSelected).map(rowKey);
      if (selectedKeys.length > 0) event.preventDefault();
      const pick = arrowPick("assembly", treeRows.map(rowKey), selectedKeys, event.key, event.shiftKey);
      if (!pick) return;
      applyPick(pick.keys, pick.mode === "add");
      const reached = treeRows.find((row) => rowKey(row) === leadOf("assembly"));
      if (reached) store.set({ revealComponent: [...reached.component.path] });
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const at = treeRows.findIndex(rowSelected);
    const move = keyMove(event.key, treeRows, at, opened);
    if (!move) return;
    event.preventDefault();
    if (move.kind === "select") {
      const target = treeRows.find((row) => samePath(row.component.path, move.path));
      if (target) selectRow(target, false);
    } else setOpen(treeDoc, move.path, move.kind === "open");
    store.set({ revealComponent: [...move.path] });
  };
  useEffect(() => {
    if (!reveal) return;
    const shownAt = treeRows.find((row) => (row.members ?? [row.component]).some((each) => samePath(each.path, reveal)))?.component.path ?? reveal;
    document.querySelector(`[aria-label="Components"] [data-component-path="${shownAt.join("/")}"]`)?.scrollIntoView({ block: "nearest" });
    store.set({ revealComponent: null });
  }, [reveal, treeRows.length]);
  const finishRename = (id: number, keep: boolean) => {
    store.set({ renamingComponent: null });
    if (keep && name.trim()) assembly.renameComponent(id, name.trim());
  };
  return (
    <div style={{ width: useNavigatorWidth() }} className="relative flex shrink-0">
    <NavigatorGrip />
    <aside ref={panel} aria-label="Assembly Navigator" data-file-drop="components" className="flex w-full min-w-0 flex-col overflow-hidden bg-[var(--panel)] text-[var(--text)]">
      <div
        data-testid="assembly-root"
        data-no-dock
        data-work-part={work === null ? "true" : undefined}
        title={work === null ? t("The work part") : t("Make Work Part")}
        onDoubleClick={() => assembly.makeWorkPart([])}
        onContextMenu={(event) => {
          event.preventDefault();
          const main = document.querySelector("main")!.getBoundingClientRect();
          store.set({ menu: { x: event.clientX - main.left, y: event.clientY - main.top, items: assembly.rootMenu() } });
        }}
        className={`flex items-center gap-1 border-b border-[var(--border)] px-2 py-1 text-[13px] ${work === null ? "font-semibold" : "font-normal text-[var(--text-dim)]"}`}
      >
        <Icon name="assembly" size={14} />
        <span className="truncate">{fileName}</span>
        {columns.includes("info") && <ColumnCell column="info" component={{ referenceOnly: false } as AssemblyComponent} facts={rootFacts} />}
        {columns.includes("modified") && <ColumnCell column="modified" component={{} as AssemblyComponent} facts={rootFacts} />}
        {stack.length > 0 && (
          <button type="button" disabled={busy} onClick={assembly.displayParent} className="ml-auto rounded-[var(--radius-button)] px-1 text-xs text-[var(--text-dim)] hover:bg-[var(--hover)]">
            {t("Display Parent")}
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto" onContextMenu={(event) => (event.target === event.currentTarget || (event.target as HTMLElement).hasAttribute("data-navigator-background")) && columnMenu(event)}>
      <div
        data-testid="navigator-columns"
        data-no-dock
        onContextMenu={columnMenu}
        style={{ gridTemplateColumns: `minmax(0,1fr) ${shownColumns.map((column) => `${resize.widths[column.id]}px`).join(" ")}`, minWidth: treeWidth }}
        className="sticky top-0 z-[1] grid gap-1.5 border-b border-[var(--border)] bg-[var(--surface)] py-0.5 pr-2 pl-2 text-[11px] text-[var(--text-dim)]"
      >
        {[{ id: "name" as const, label: "Descriptive Part Name", header: "Descriptive Part Name" }, ...shownColumns].map((column) => (
          <button
            key={column.id}
            type="button"
            data-header-column={column.id}
            aria-label={column.label}
            data-sort={sort?.column === column.id ? (sort.descending ? "descending" : "ascending") : undefined}
            title={`${column.label}${sort?.column === column.id ? (sort.descending ? ", sorted descending" : ", sorted ascending") : ""}: click to sort, right-click to choose the columns`}
            onClick={() => setSort(nextSort(sort, column.id))}
            data-col={column.id}
            className={`relative flex min-w-0 text-left hover:text-[var(--text)] ${sort?.column === column.id ? "font-semibold text-[var(--text)]" : ""}`}
          >
            <span className="min-w-0 truncate">{t(column.header)}</span>
            {sort?.column === column.id && <span className="shrink-0">{sort.descending ? "▾" : "▴"}</span>}
            {column.id !== "name" && <ColumnBorder id={column.id} resize={resize} label={t("Resize Column")} />}
          </button>
        ))}
      </div>
      {treeRows.length === 0 ? (
        <p data-navigator-background className="px-3 py-2 text-[13px] text-[var(--text-dim)]">{t("No components")}</p>
      ) : (
        <ul role="tree" aria-label="Components" tabIndex={0} onKeyDown={keyOnTree} data-navigator-background style={{ minWidth: treeWidth }} className="py-0.5 text-[13px]">
          {treeRows.map((row) => {
            const { component, depth, members } = row;
            const top = depth === 0;
            const { shown: membersShown, targets } = members ? memberVisibility(members) : { shown: false, targets: [] };
            const shown = members ? membersShown && component.loaded : component.visible && !component.suppressed && component.loaded;
            const expandable = component.children.length > 0 && !members;
            const siblings = row.siblings;
            const pack = siblings ? { packed: members !== undefined, members: siblings, toggle: () => setPacked(treeDoc, packKey(component), members === undefined) } : undefined;
            return (
              <li
                key={component.path.join("/")}
                role="treeitem"
                aria-selected={rowSelected(row)}
                aria-expanded={expandable ? isOpen(opened, component.path) : undefined}
                data-packed={members ? members.length : undefined}
                aria-level={depth + 1}
                data-component-id={component.id}
                data-component-path={component.path.join("/")}
                data-pattern={patternOf(component)}
                data-origin={component.transform.origin.map((value) => Math.round(value * 1000) / 1000 + 0).join(",")}
                data-drawn-origin={drawnOrigin(component.path)}
                onClick={(event) => clickRow(row, event)}
                data-work-part={isWork(component.path) ? "true" : undefined}
                data-loaded={component.loaded ? undefined : "false"}
                onDoubleClick={() => openRow(row)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  const main = document.querySelector("main")!.getBoundingClientRect();
                  if (!(members ?? [component]).every((each) => selected(each.path))) selectRow(row, false);
                  store.set({ menu: { x: event.clientX - main.left, y: event.clientY - main.top, items: assembly.componentMenu(component.id, component.path, pack) } });
                }}
                style={{ paddingLeft: 8 + depth * ROW_INDENT, scrollMarginTop: 24, gridTemplateColumns: `14px auto auto minmax(0,1fr) ${shownColumns.map((column) => `${resize.widths[column.id]}px`).join(" ")}` }}
                className={`${ROW_SHAPE} grid items-center gap-1.5 pr-2 ${rowSelected(row) ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"} ${component.suppressed ? "text-[var(--text-dim)] italic" : !component.loaded ? "text-[var(--text-dim)]" : ""} ${(members ?? [component]).some((each) => isWork(each.path)) ? "font-semibold" : work !== null && !insideWorkPart(component.path, work) ? "text-[var(--text-dim)]" : ""}`}
              >
                {expandable ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`${isOpen(opened, component.path) ? "Collapse" : "Expand"} ${label(component)}`}
                    title={`${isOpen(opened, component.path) ? "Collapse" : "Expand"} (${component.children.length} components)`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpen(treeDoc, component.path, !isOpen(opened, component.path));
                    }}
                    onDoubleClick={(event) => event.stopPropagation()}
                    className="flex h-3.5 w-3.5 items-center justify-center text-[var(--text-dim)] hover:text-[var(--text)]"
                  >
                    <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true" fill="currentColor">
                      <path d={isOpen(opened, component.path) ? "M0 2 L8 2 L4 7 Z" : "M2 0 L7 4 L2 8 Z"} />
                    </svg>
                  </button>
                ) : (
                  <span />
                )}
                <input
                  type="checkbox"
                  aria-label={`Show ${component.name}`}
                  checked={shown}
                  title={component.loaded ? undefined : t("Not loaded")}
                  disabled={(!top && component.loaded) || (members ? targets.length === 0 : component.suppressed) || busy}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => (members ? (component.loaded ? assembly.showComponents(targets.map((each) => each.path), event.target.checked) : assembly.reopenComponent(component.path)) : component.loaded ? assembly.setComponentVisible(component.id, event.target.checked) : assembly.reopenComponent(component.path))}
                  className="accent-[var(--required)]"
                />
                <span className={component.loaded ? undefined : "opacity-40"}>
                  <Icon name={component.children.length > 0 ? "assembly" : patternOf(component) !== undefined ? "patternComponent" : "block"} size={13} />
                </span>
                {renaming === component.id ? (
                  <input
                    autoFocus
                    aria-label="Component name"
                    defaultValue={component.name}
                    onFocus={(event) => setName(event.target.value)}
                    onChange={(event) => setName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") finishRename(component.id, true);
                      if (event.key === "Escape") finishRename(component.id, false);
                      event.stopPropagation();
                    }}
                    onBlur={() => finishRename(component.id, true)}
                    className={INPUT}
                  />
                ) : (
                  <span className="truncate" title={component.partName && component.partName !== component.name ? `Part ${component.partName}` : undefined}>
                    {members ? `${component.partName || label(component)} x ${members.length}` : label(component)}
                    {!component.loaded && (missing.has(component.part) ? <span data-missing="true" title={t("Part file not found")}>{" "}{t("(not found)")}</span> : ` ${t("(not loaded)")}`)}
                    {component.deform && <DeformedMark component={component} />}
                  </span>
                )}
                {shownColumns.map((column) => (
                  <ColumnCell key={column.id} column={column.id} component={component} facts={facts.get(component.doc)} members={members} all={facts} />
                ))}
              </li>
            );
          })}
        </ul>
      )}
      </div>
      {includeConstraints && (state?.constraints.length ?? 0) > 0 && <ConstraintsFolder />}
      <ComponentPatternsFolder />
      <AssemblyFeaturesFolder />
      <SectionsFolder />
      <div data-navigator-background className="min-h-2 shrink-0 grow-0" onContextMenu={columnMenu} />
    </aside>
    </div>
  );
}

/** The Constraints folder of Assembly Navigator: each constraint with its check box and its status. */
function ConstraintsFolder() {
  const state = useApp("assembly");
  const busy = useApp("busy");
  const selectedOne = useApp("selectedConstraint");
  const held = useApp("selectedConstraints");
  const selected = (id: number) => selectedOne !== null && held.includes(id);
  const [open, setOpen] = useState(true);
  const inGraphics = useApp("constraintsInGraphics");
  const hidden = useApp("hiddenConstraints");
  const constraints = state?.constraints ?? [];
  const rows = constraints.map((each) => ({ key: String(each.id), id: each.id }));
  return (
    <div className="flex max-h-[45%] shrink-0 flex-col border-t border-[var(--border)]">
      <div
        data-no-dock
        className="flex items-center gap-1 px-2 py-0.5 hover:bg-[var(--hover)]"
        onContextMenu={(event) => {
          event.preventDefault();
          const main = document.querySelector("main")!.getBoundingClientRect();
          store.set({ menu: { x: event.clientX - main.left, y: event.clientY - main.top, items: [{ label: "Display Constraints in Graphics Window", checked: inGraphics, action: () => assembly.setConstraintsInGraphics(!inGraphics) }] } });
        }}
      >
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex flex-1 items-center gap-1 text-left text-[13px] font-medium">
          <span className="w-3 text-[10px]">{open ? "▾" : "▸"}</span>
          <Icon name="constraints" size={13} />
          {t("Constraints")}
        </button>
        <input type="checkbox" aria-label="Display Constraints in Graphics Window" title={t("Display Constraints in Graphics Window")} checked={inGraphics} onChange={(event) => assembly.setConstraintsInGraphics(event.target.checked)} className="accent-[var(--required)]" />
      </div>
      {open && (
        <ul role="tree" aria-label="Constraints" className="min-h-0 overflow-auto pb-0.5 text-[13px]">
          {constraints.map((constraint) => {
            const error = constraintInError(constraint.status);
            const shown = constraint.status === "solved" ? "" : constraintStatusLabel(constraint.status);
            return (
              <li
                key={constraint.id}
                role="treeitem"
                aria-selected={selected(constraint.id)}
                data-constraint-id={constraint.id}
                data-status={constraint.status}
                title={constraint.message || constraintStatusLabel(constraint.status)}
                onClick={(event) => assembly.clickConstraintRow(rows, String(constraint.id), { shift: event.shiftKey, toggle: event.ctrlKey || event.metaKey })}
                onDoubleClick={() => assembly.editConstraint(constraint.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  const main = document.querySelector("main")!.getBoundingClientRect();
                  store.set({ menu: { x: event.clientX - main.left, y: event.clientY - main.top, items: assembly.constraintMenu(constraint.id) } });
                }}
                className={`${ROW_SHAPE} grid grid-cols-[auto_1fr_auto_auto] items-center gap-1.5 py-px pr-2 pl-[22px] ${selected(constraint.id) ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"} ${constraint.suppressed ? "text-[var(--text-dim)] italic" : error ? "text-[var(--error)]" : ""}`}
              >
                <input
                  type="checkbox"
                  aria-label={`Activate ${assembly.constraintLabel(constraint.id)}`}
                  checked={!constraint.suppressed}
                  disabled={busy}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => assembly.setConstraintSuppressed(constraint.id, !event.target.checked)}
                  className="accent-[var(--required)]"
                />
                <span className="truncate">{assembly.constraintLabel(constraint.id)}</span>
                <span className="text-[11px] text-[var(--text-dim)]">{shown}</span>
                <input
                  type="checkbox"
                  aria-label={`Display ${assembly.constraintLabel(constraint.id)} in Graphics Window`}
                  title={t("Display in Graphics Window")}
                  checked={!hidden.includes(constraint.id)}
                  disabled={!inGraphics}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => assembly.setConstraintShown(constraint.id, event.target.checked)}
                  className="accent-[var(--accent)]"
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function SizedNavigator({ children }: { children: ReactNode }) {
  return (
    <div style={{ width: useNavigatorWidth() }} className="relative flex shrink-0">
      <NavigatorGrip />
      {children}
    </div>
  );
}

/** The resource bar: the Part Navigator, and the Assembly Navigator beside it while Assemblies is on, with the Constraint Navigator while an assembly is displayed. */
export function Navigators() {
  const on = useApp("assemblies");
  const pmiOn = useApp("pmiApplication");
  const simulationOn = useApp("simulationApplication");
  const tab = useApp("navigatorTab");
  const right = useApp("preferences").resourceBarSide === "right";
  const drawing = Boolean((useApp("document") as Partial<PartDocumentState> | null)?.drawing);
  const assemblyShown = useApp("assembly") !== null && !drawing;
  const partNavigator = drawing ? <DrawingNavigator /> : <PartNavigator />;
  const pmiShown = pmiOn && !drawing;
  const simulationShown = simulationOn && !drawing;
  if (!on && !pmiShown && !simulationShown) return partNavigator;
  const shownTab = tab === "constraints" && !assemblyShown ? (on ? "assembly" : "part") : tab === "pmi" && !pmiShown ? "part" : tab === "simulation" && !simulationShown ? "part" : (tab === "assembly" || tab === "constraints" || tab === "library") && !on ? "part" : tab;
  // The accessible name is hidden text, not an aria-label: a label equal to the navigator's own would be a second match of `getByLabel("Part Navigator")`.
  const present = { part: true, assembly: on, constraints: on && assemblyShown, library: on, pmi: pmiShown, simulation: simulationShown };
  const tabButton = ({ value, label, icon }: (typeof NAVIGATOR_TABS)[number]) => (
    <button key={value} type="button" role="tab" title={t(label)} aria-selected={shownTab === value} onClick={() => store.set({ navigatorTab: value, renamingConstraint: null })} className={`flex h-7 min-w-0 flex-1 items-center justify-center ${shownTab === value ? "bg-[var(--surface)] text-[var(--text)] shadow-[inset_0_-2px_0_var(--copper)]" : "text-[var(--text-dim)] hover:bg-[var(--hover)]"}`}>
      <Icon name={icon} size={16} />
      <span className="sr-only">{t(label)}</span>
    </button>
  );
  const open = NAVIGATOR_TABS.find(({ value }) => value === shownTab);
  return (
    // The edge is drawn over the navigator rather than beside it, so the graphics window starts where it does without the tabs.
    <div className={`relative flex shrink-0 flex-col after:pointer-events-none after:absolute after:inset-y-0 ${right ? "after:left-0" : "after:right-0"} after:z-10 after:w-px after:bg-[var(--border)] [&>div>aside]:border-x-0`}>
      {/* w-0 min-w-full: the tabs take the navigator's width and never widen the bar beyond it. */}
      <div role="tablist" aria-label="Navigators" className="flex w-0 min-w-full gap-0.5 overflow-hidden bg-[var(--panel)]">
        {NAVIGATOR_TABS.filter(({ value }) => present[value]).map(tabButton)}
      </div>
      {open && (
        <div data-testid="navigator-title" className="truncate border-b border-[var(--border)] bg-[var(--panel)] px-2 py-0.5 text-xs font-medium text-[var(--text)]">
          {t(open.label)}
        </div>
      )}
      <div className="flex min-h-0 flex-1">{shownTab === "part" ? partNavigator : shownTab === "constraints" ? <ConstraintNavigator /> : shownTab === "pmi" ? <SizedNavigator><PmiNavigator /></SizedNavigator> : shownTab === "simulation" ? <SizedNavigator><SimulationNavigator /></SizedNavigator> : shownTab === "library" ? <ReuseLibrary /> : <AssemblyNavigator />}</div>
    </div>
  );
}

function OrientationButton({ icon, label, onClick }: { icon: "reverse" | "rotate" | "reset" | "wcs"; label: string; onClick(): void }) {
  return (
    <button type="button" aria-label={label} title={t(label)} onClick={onClick} className="flex h-6 w-6 items-center justify-center rounded-[var(--radius-button)] border border-[var(--border)] hover:bg-[var(--hover)]">
      <Icon name={icon} size={16} />
    </button>
  );
}

function NewComponent({ dialog }: { dialog: NewComponentDialog }) {
  useApp("assembly");
  const workPart = assembly.workPart() !== null;
  const ok = () => assembly.newComponentApply(true);
  return (
    <Dialog title="New Component" onClose={assembly.closeAssemblyDialog} onSubmit={ok} width={320} footer={<DialogButtons complete={dialog.name.trim() !== ""} onOk={ok} onApply={() => assembly.newComponentApply(false)} failed={Boolean(dialog.error)} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="New Component File">
        <Field label="Name">
          <input aria-label="Name" value={dialog.name} onChange={(event) => assembly.updateNewComponent({ name: event.target.value })} className={INPUT} />
        </Field>
      </Block>
      <Block title="Object">
        <SelectionStep label={dialog.bodies.length > 0 ? `Bodies: ${dialog.bodies.join(", ")}` : "Select Object"} count={dialog.bodies.length} required={false} active={!workPart} />
      </Block>
      <Block title="Settings">
        <Field label="Component Name">
          <input aria-label="Component Name" value={dialog.componentName} placeholder={dialog.name} onChange={(event) => assembly.updateNewComponent({ componentName: event.target.value })} className={INPUT} />
        </Field>
        <Choice
          label="Component Origin"
          value={dialog.origin}
          options={[
            ["wcs", "WCS"],
            ["absolute", "Absolute"],
          ]}
          onChange={(origin) => assembly.updateNewComponent({ origin })}
        />
        {dialog.bodies.length > 0 && <Check label="Delete Original Objects" checked={dialog.deleteOriginal} onChange={(deleteOriginal) => assembly.updateNewComponent({ deleteOriginal })} />}
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

function NewParent({ dialog }: { dialog: NewParentDialog }) {
  return (
    <Dialog title="New Parent" onClose={assembly.closeAssemblyDialog} onSubmit={assembly.newParentApply} width={300} footer={<DialogButtons complete={dialog.name.trim() !== ""} onOk={assembly.newParentApply} failed={Boolean(dialog.error)} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="New Parent File">
        <Field label="Name">
          <input aria-label="Name" value={dialog.name} onChange={(event) => assembly.updateNewParent(event.target.value)} className={INPUT} />
        </Field>
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

function AddComponent({ dialog }: { dialog: AddComponentDialog }) {
  const [parts, setParts] = useState<{ doc: number; name: string; named: boolean }[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  /** The last row clicked without Shift, where a Shift click starts its range. */
  const anchor = useRef<number | null>(null);
  const listParts = () => void assembly.sessionParts().then(setParts, () => setParts([]));
  // Again when parts are chosen: a file dropped on the navigator is loaded after the dialog opens.
  useEffect(listParts, [dialog.parts.length]);
  const chosen = dialog.parts;
  const selectedDocs = chosen.flatMap((each) => (each.kind === "loaded" ? [each.doc] : []));
  const [source, setSource] = useState<"loaded" | "new">(chosen[0]?.kind ?? "loaded");
  const count = addCount(dialog.count);
  const complete = chosen.length > 0 && typeof count === "number";
  const single = chosen.length === 1 && count === 1;
  const pick = (doc: number, event: MouseEvent) => {
    const mode = event.shiftKey ? "range" : event.ctrlKey || event.metaKey ? "toggle" : "replace";
    const docs = listSelection(
      parts.map((each) => each.doc),
      selectedDocs,
      doc,
      mode,
      anchor.current,
    );
    if (mode !== "range") anchor.current = doc;
    assembly.updateAddComponent({ parts: docs.flatMap((each) => parts.filter((part) => part.doc === each).map((part) => ({ kind: "loaded" as const, ...part }))) });
  };
  return (
    <Dialog title="Add Component" onClose={assembly.closeAssemblyDialog} onSubmit={() => assembly.addComponentApply(true)} width={320} footer={<DialogButtons complete={complete} onOk={() => assembly.addComponentApply(true)} onApply={() => assembly.addComponentApply(false)} failed={Boolean(dialog.error)} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="Part to Place">
        <SelectionStep label="Select Part" count={chosen.length} active={chosen.length === 0} />
        <Choice
          label="Source"
          value={source}
          options={[
            ["loaded", "Loaded Parts"],
            ["new", "New Part"],
          ]}
          onChange={(value) => {
            setSource(value);
            assembly.updateAddComponent({ parts: value === "new" ? [{ kind: "new", name: "part1" }] : [], count: "1" });
          }}
        />
        {source === "loaded" && (
          <>
            <ul role="listbox" aria-label="Loaded Parts" aria-multiselectable="true" className="mx-1.5 max-h-28 overflow-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] text-[13px] select-none">
              {parts.length === 0 && <li className="px-1.5 py-0.5 text-[var(--text-dim)]">{t("No other part is open")}</li>}
              {parts.map((each) => {
                const selected = selectedDocs.includes(each.doc);
                return (
                  <li key={each.doc} role="option" aria-selected={selected} onClick={(event) => pick(each.doc, event)} className={`cursor-default px-1.5 py-0.5 ${selected ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
                    {each.name}
                  </li>
                );
              })}
            </ul>
            <Field label="Part File">
              <button type="button" onClick={() => fileInput.current?.click()} className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 text-[13px] hover:bg-[var(--hover)]">
                {t("Open…")}
              </button>
              <input
                ref={fileInput}
                type="file"
                multiple
                accept=".mprt,application/json"
                aria-label="Component file"
                className="hidden"
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = "";
                  void Promise.all(files.map(async (file) => ({ name: file.name.replace(/\.[^.]*$/, ""), content: await file.text() })))
                    .then(assembly.openComponentFiles)
                    .then((opened) => {
                      if (opened) listParts();
                    });
                }}
              />
            </Field>
            <Field label="Count">
              <input aria-label="Count" value={dialog.count} inputMode="numeric" onChange={(event) => assembly.updateAddComponent({ count: event.target.value })} className={`${INPUT} w-16`} />
            </Field>
          </>
        )}
        {source === "new" && chosen[0]?.kind === "new" && (
          <Field label="Part Name">
            <input aria-label="Part Name" value={chosen[0].name} onChange={(event) => assembly.updateAddComponent({ parts: [{ kind: "new", name: event.target.value }] })} className={INPUT} />
          </Field>
        )}
      </Block>
      <Block title="Location">
        <Choice
          label="Assembly Location"
          value={dialog.location}
          options={[
            ["snap", "Snap"],
            ["workPart", "Absolute - Work Part"],
            ["absolute", "Absolute - Displayed Part"],
            ["wcs", "WCS"],
          ]}
          onChange={(location) => assembly.updateAddComponent({ location, point: null, following: true, turn: NO_TURN })}
        />
        {dialog.location === "snap" && (
          <>
            <SelectionStep label={dialog.following ? "Select Point" : `Point: ${dialog.point?.label ?? "Absolute Origin"}`} count={dialog.point ? 1 : 0} required={false} active={dialog.following} onActivate={assembly.followCursor} />
            <Field label="Cycle Orientation">
              <div className="flex gap-0.5">
                <OrientationButton icon="reverse" label="Reverse Z Direction" onClick={() => assembly.cycleOrientation("reverse")} />
                <OrientationButton icon="rotate" label="Rotate 90 Degrees from X to Y" onClick={() => assembly.cycleOrientation("rotate")} />
                <OrientationButton icon="reset" label="Reset to Snapped Orientation" onClick={() => assembly.cycleOrientation("reset")} />
                <OrientationButton icon="wcs" label="Align to WCS" onClick={() => assembly.cycleOrientation("wcs")} />
              </div>
            </Field>
          </>
        )}
      </Block>
      <Block title="Placement">
        <Choice
          label="Placement"
          value={dialog.placement}
          options={[
            ["location", "Location Only"],
            ["move", "Move"],
            ["constrain", "Constrain"],
          ]}
          onChange={(placement) => assembly.updateAddComponent({ placement })}
        />
      </Block>
      <Block title="Settings">
        <Field label="Reference Set">
          <Choice
            label="Reference Set"
            value={dialog.referenceSet}
            options={[["model", "Model"], ["entire", "Entire Part"], ["empty", "Empty"], ...dialog.partSets.map((name): [string, string] => [name, name])]}
            onChange={(referenceSet) => assembly.updateAddComponent({ referenceSet })}
          />
        </Field>
        <Field label="Component Name">
          <input aria-label="Component Name" disabled={!single} value={single ? dialog.name : ""} placeholder={single ? chosen[0]!.name : chosen.length > 0 ? t("Each after its part") : ""} onChange={(event) => assembly.updateAddComponent({ name: event.target.value })} className={INPUT} />
        </Field>
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** The datums of the assembly and its components, for the active step: those of components are not drawn to be picked. */
function ReferenceList({ kinds }: { kinds: ReferenceChoice["kind"][] }) {
  const [choices, setChoices] = useState<ReferenceChoice[]>([]);
  const assemblyState = useApp("assembly");
  useEffect(() => {
    void assembly.referenceChoices().then(setChoices, () => setChoices([]));
  }, [assemblyState]);
  const shown = choices.filter((choice) => kinds.includes(choice.kind));
  return (
    <Field label="Datum">
      <select
        aria-label="Datum List"
        value=""
        disabled={shown.length === 0}
        onChange={(event) => {
          const choice = shown[Number(event.target.value)];
          if (choice) assembly.chooseReference(choice);
        }}
        className={`${INPUT} min-w-0 max-w-[190px]`}
      >
        <option value="">{shown.length === 0 ? t("No datum") : t("Select from list…")}</option>
        {shown.map((choice, index) => (
          <option key={index} value={index}>
            {t(choice.label)}
          </option>
        ))}
      </select>
    </Field>
  );
}

const MOTIONS: [MotionType, string][] = [
  ["dynamic", "Dynamic"],
  ["distance", "Distance"],
  ["angle", "Angle"],
  ["pointToPoint", "Point to Point"],
  ["threePoints", "Rotate by Three Points"],
  ["alignAxis", "Align Axis to Vector"],
  ["csysToCsys", "CSYS to CSYS"],
  ["delta", "Delta XYZ"],
];
/** Edit Explosion moves the drawing of the components: the motions that read no geometry of another component's place. */
const EXPLOSION_MOTIONS = new Set<MotionType>(["dynamic", "distance", "angle", "delta"]);
const COLLISION_ACTIONS: [CollisionAction, string][] = [["none", "None"], ["highlight", "Highlight Collisions"], ["stop", "Stop Before Collision"]];

function CsysList({ label, value, onChange, fallback }: { label: string; value: CsysChoice | null; onChange(choice: CsysChoice): void; fallback?: string }) {
  const [choices, setChoices] = useState<CsysChoice[]>([]);
  const assemblyState = useApp("assembly");
  useEffect(() => {
    void assembly.csysChoices().then(setChoices, () => setChoices([]));
  }, [assemblyState]);
  const index = value ? choices.findIndex((choice) => JSON.stringify(choice.ref) === JSON.stringify(value.ref)) : -1;
  return (
    <Field label={label}>
      <select aria-label={label} value={index < 0 ? "" : String(index)} onChange={(event) => { const choice = choices[Number(event.target.value)]; if (choice) onChange(choice); }} className={`${INPUT} min-w-0 max-w-[190px]`}>
        <option value="">{fallback ?? t("Select from list…")}</option>
        {choices.map((choice, at) => (
          <option key={at} value={at}>
            {t(choice.label)}
          </option>
        ))}
      </select>
    </Field>
  );
}

function MoveComponent({ dialog }: { dialog: MoveComponentDialog }) {
  const spaceMouse = useSpaceMouse().device !== null;
  const spaceMove = useSpaceMove();
  const step = dialog.step;
  const motion = dialog.motion;
  const complete =
    dialog.components.length > 0 &&
    (motion === "dynamic" ? dialog.dragged !== null : motion === "pointToPoint" ? dialog.from !== null && dialog.to !== null : motion === "threePoints" ? dialog.axisPoint !== null && dialog.from !== null && dialog.to !== null : motion === "csysToCsys" ? Boolean(dialog.toCsys) : true);
  const exploding = dialog.explosion !== undefined;
  const delta = dialog.delta ?? ["0", "0", "0"];
  const vectorStep = (label: string, object: string) => (
    <>
      <SelectionStep label={dialog.vectorRef ? `${object}: ${dialog.vectorRef.label}` : `Select Object for ${object}`} required={false} count={dialog.vectorRef ? 1 : 0} active={step === "vector"} onActivate={() => assembly.setMoveStep("vector")} />
      <Choice label={label} value={dialog.vector} options={AXIS_CHOICES} onChange={(vector) => assembly.updateMoveComponent({ vector })} />
      {step === "vector" && <ReferenceList kinds={["axis", "plane"]} />}
    </>
  );
  const pointStep = (which: "axisPoint" | "from" | "to", label: string, prompt: string, required: boolean) => {
    const held = dialog[which];
    return <SelectionStep label={held ? `${label}: ${held.label}` : prompt} required={required} count={held ? 1 : 0} active={step === which} onActivate={() => assembly.setMoveStep(which)} />;
  };
  return (
    <Dialog title={exploding ? "Edit Explosion" : "Move Component"} onClose={assembly.closeAssemblyDialog} onSubmit={() => assembly.moveApply(true)} width={320} footer={<DialogButtons complete={complete} onOk={() => assembly.moveApply(true)} onApply={() => assembly.moveApply(false)} failed={Boolean(dialog.error)} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="Components to Move">
        <SelectionStep label="Select Components" count={dialog.components.length} active={step === "components"} onActivate={() => assembly.setMoveStep("components")} />
        {exploding && (
          <div className="px-1.5">
            <button type="button" title={t("Unexplode")} disabled={dialog.components.length === 0} onClick={() => unexplodeComponents(dialog.components.map((id) => [id]), () => assembly.updateMoveComponent({ dragged: null }))} className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px] enabled:hover:bg-[var(--hover)] disabled:text-[var(--text-dim)]">
              {t("Unexplode")}
            </button>
          </div>
        )}
      </Block>
      <Block title="Transform">
        <Choice label="Motion" value={motion} options={exploding ? MOTIONS.filter(([each]) => EXPLOSION_MOTIONS.has(each)) : MOTIONS} onChange={(next) => assembly.updateMoveComponent({ motion: next })} />
        {motion === "dynamic" && <p className="px-1.5 text-xs text-[var(--text-dim)]">{dialog.dragged ? t("Drag again") : t("Drag")}</p>}
        {motion === "dynamic" && <Check label="Move Handles Only" checked={dialog.handlesOnly ?? false} onChange={(handlesOnly) => assembly.updateMoveComponent({ handlesOnly })} />}
        {spaceMouse && !exploding && (
          <label className="flex items-center gap-1.5 px-1.5 text-[13px]">
            <input type="checkbox" checked={spaceMove} onChange={(event) => setSpaceMove(event.target.checked)} />
            {t("SpaceMouse Move")}
          </label>
        )}
        {(motion === "distance" || motion === "angle" || motion === "threePoints") && vectorStep("Specify Vector", "Vector")}
        {motion === "alignAxis" && vectorStep("From Vector", "From Vector")}
        {motion === "angle" && <SelectionStep label={dialog.axisPoint ? `Axis Point: ${dialog.axisPoint.label}` : "Specify Axis Point (component origin)"} required={false} count={dialog.axisPoint ? 1 : 0} active={step === "axisPoint"} onActivate={() => assembly.setMoveStep("axisPoint")} />}
        {motion === "distance" && <NumberInput label="Distance" value={dialog.distance} onChange={(distance) => assembly.updateMoveComponent({ distance })} />}
        {motion === "angle" && <NumberInput label="Angle" unit="deg" value={dialog.angle} onChange={(angle) => assembly.updateMoveComponent({ angle })} />}
        {motion === "pointToPoint" && (
          <>
            {pointStep("from", "From", "Specify From Point", true)}
            {pointStep("to", "To", "Specify To Point", true)}
          </>
        )}
        {motion === "threePoints" && (
          <>
            {pointStep("axisPoint", "Pivot Point", "Specify Pivot Point", true)}
            {pointStep("from", "Start Point", "Specify Start Point", true)}
            {pointStep("to", "End Point", "Specify End Point", true)}
          </>
        )}
        {motion === "alignAxis" && (
          <>
            {pointStep("axisPoint", "Pivot Point", "Specify Pivot Point (component origin)", false)}
            <SelectionStep label={dialog.toVectorRef ? `To Vector: ${dialog.toVectorRef.label}` : "Select Object for To Vector"} required={false} count={dialog.toVectorRef ? 1 : 0} active={step === "toVector"} onActivate={() => assembly.setMoveStep("toVector")} />
            <Field label="To Vector"><Choice label="To Vector" value={dialog.toVector ?? "+X"} options={AXIS_CHOICES} onChange={(toVector) => assembly.updateMoveComponent({ toVector })} /></Field>
            {step === "toVector" && <ReferenceList kinds={["axis", "plane"]} />}
          </>
        )}
        {motion === "csysToCsys" && (
          <>
            <CsysList label={t("From CSYS")} value={dialog.fromCsys ?? null} fallback="Absolute CSYS of the component" onChange={(fromCsys) => assembly.updateMoveComponent({ fromCsys })} />
            <CsysList label={t("To CSYS")} value={dialog.toCsys ?? null} onChange={(toCsys) => assembly.updateMoveComponent({ toCsys })} />
          </>
        )}
        {motion === "delta" && (
          <>
            <Field label="Reference"><Choice label="Reference" value={dialog.deltaReference ?? "absolute"} options={[["absolute", "Absolute - Displayed Part"], ["wcs", "WCS - Displayed Part"]]} onChange={(deltaReference) => assembly.updateMoveComponent({ deltaReference })} /></Field>
            {(["XC", "YC", "ZC"] as const).map((name, k) => (
              <Field label={name} key={name}><NumberInput label={name} value={delta[k]!} onChange={(value) => assembly.updateMoveComponent({ delta: delta.map((each, at) => (at === k ? value : each)) as [string, string, string] })} /></Field>
            ))}
          </>
        )}
      </Block>
      {!exploding && (
        <Block title="Copy">
          <Field label="Mode"><Choice label="Mode" value={dialog.copyMode ?? "none"} options={[["none", "No Copy"], ["copy", "Copy"]]} onChange={(copyMode) => assembly.updateMoveComponent({ copyMode })} /></Field>
          {dialog.copyMode === "copy" && <Field label="Number of Copies"><NumberInput label="Number of Copies" unit="" value={dialog.copies ?? "1"} onChange={(copies) => assembly.updateMoveComponent({ copies })} /></Field>}
        </Block>
      )}
      {!exploding && dialog.copyMode !== "copy" && (
        <Block title="Collision Detection">
          <Field label="Collision Action"><Choice label="Collision Action" value={dialog.collision ?? "none"} options={COLLISION_ACTIONS} onChange={(collision) => assembly.updateMoveComponent({ collision })} /></Field>
        </Block>
      )}
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

function ResultRows({ rows }: { rows: { pair: string; type: string; value: string }[] }) {
  return (
    <ul aria-label="Results" className="mx-1.5 max-h-40 overflow-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] text-[13px]">
      {rows.map((row, index) => (
        <li key={index} className="grid grid-cols-[1fr_auto] gap-x-2 px-1.5 py-0.5">
          <span className="truncate">{row.pair}</span>
          <span className="font-medium">{row.type}</span>
          <span className="col-span-2 text-xs text-[var(--text-dim)]">{row.value}</span>
        </li>
      ))}
    </ul>
  );
}

/** Simple Interference: a First Body and a Second Body, here each a component with every body under it. */
function SimpleInterference({ dialog }: { dialog: InterferenceDialog }) {
  const complete = dialog.first !== null && dialog.second !== null;
  const ok = () => (dialog.result ? assembly.closeAssemblyDialog() : assembly.interferenceApply());
  return (
    <Dialog title="Simple Interference" onClose={assembly.closeAssemblyDialog} onSubmit={ok} width={320} footer={<DialogButtons complete={complete} onOk={ok} onApply={assembly.interferenceApply} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="First Body">
        <SelectionStep label={dialog.first === null ? "Select Component" : `Component ${assembly.componentLabel(dialog.first)}`} count={dialog.first === null ? 0 : 1} active={dialog.step === "first"} onActivate={() => assembly.setInterferenceStep("first")} />
      </Block>
      <Block title="Second Body">
        <SelectionStep label={dialog.second === null ? "Select Component" : `Component ${assembly.componentLabel(dialog.second)}`} count={dialog.second === null ? 0 : 1} active={dialog.step === "second"} onActivate={() => assembly.setInterferenceStep("second")} />
      </Block>
      {dialog.result && (
        <Block title="Interference Check Results">
          <ResultRows rows={[interferenceText(dialog.result, assembly.pathLabel, store.get().document?.units)]} />
        </Block>
      )}
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** Replace Component: the components to replace, the part they show instead, and what they keep. */
function ReplaceComponent({ dialog }: { dialog: ReplaceComponentDialog }) {
  const [parts, setParts] = useState<{ doc: number; name: string }[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const openParts = useApp("openParts");
  const state = useApp("assembly");
  // Parts open and close while the dialog is up (a window closed, a component's part closed or opened again).
  const opened = [...openParts.map((each) => `${each.doc}:${each.name}`), ...(state?.occurrences ?? []).map((each) => each.doc)].join(",");
  const listParts = () =>
    void assembly.replacementParts().then(
      (listed) => {
        setParts(listed);
        assembly.forgetVanishedReplacement(listed.map((each) => each.doc));
      },
      () => setParts([]),
    );
  useEffect(listParts, [opened]);
  const complete = dialog.components.length > 0 && dialog.part !== null && (dialog.nameRule === "maintain" || dialog.name.trim() !== "");
  const count = assembly.replaceCount(dialog);
  const named = dialog.components.length === 1 ? `Component ${assembly.componentLabel(dialog.components[0]!)}` : `${dialog.components.length} components`;
  return (
    <Dialog title="Replace Component" onClose={assembly.closeAssemblyDialog} onSubmit={() => assembly.replaceComponentApply(true)} width={320} footer={<DialogButtons complete={complete} onOk={() => assembly.replaceComponentApply(true)} onApply={() => assembly.replaceComponentApply(false)} failed={Boolean(dialog.error)} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="Components To Replace">
        <SelectionStep label={dialog.components.length === 0 ? "Select Components" : named} count={dialog.components.length} active={dialog.step === "components"} onActivate={() => assembly.updateReplaceComponent({ step: "components" })} />
      </Block>
      <Block title="Replacement Part">
        <SelectionStep label={dialog.part ? dialog.part.name : "Select Part"} count={dialog.part ? 1 : 0} active={dialog.step === "part"} onActivate={() => assembly.updateReplaceComponent({ step: "part" })} />
        <ul role="listbox" aria-label="Loaded Parts" className="mx-1.5 max-h-28 overflow-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] text-[13px] select-none">
          {parts.length === 0 && <li className="px-1.5 py-0.5 text-[var(--text-dim)]">{t("No other part is open")}</li>}
          {parts.map((each) => {
            const selected = dialog.part?.doc === each.doc;
            return (
              <li key={each.doc} role="option" aria-selected={selected} onClick={() => assembly.updateReplaceComponent({ part: each })} className={`cursor-default px-1.5 py-0.5 ${selected ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
                {each.name}
              </li>
            );
          })}
        </ul>
        <Field label="Part File">
          <button type="button" onClick={() => fileInput.current?.click()} className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 text-[13px] hover:bg-[var(--hover)]">
            {t("Browse…")}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".mprt,application/json"
            aria-label="Replacement part file"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              void file
                .text()
                .then((content) => assembly.openReplacementFile({ name: file.name.replace(/\.[^.]*$/, ""), content }))
                .then((opened) => {
                  if (opened) listParts();
                });
            }}
          />
        </Field>
      </Block>
      <Block title="Settings">
        <Check label="Maintain Relationships" checked={dialog.maintainRelationships} onChange={(maintainRelationships) => assembly.updateReplaceComponent({ maintainRelationships })} />
        <Check label="Replace All Occurrences in Assembly" checked={dialog.all} onChange={(all) => assembly.updateReplaceComponent({ all })} />
        <Field label="Component Name">
          <Choice
            label="Component Name"
            value={dialog.nameRule}
            options={[
              ["maintain", "Maintain"],
              ["specified", "As Specified"],
            ]}
            onChange={(nameRule) => assembly.updateReplaceComponent({ nameRule })}
          />
        </Field>
        {dialog.nameRule === "specified" && (
          <Field label="Name">
            <input aria-label="Name" value={dialog.name} onChange={(event) => assembly.updateReplaceComponent({ name: event.target.value })} className={INPUT} />
          </Field>
        )}
        <Field label="Reference Set">
          <Choice
            label="Reference Set"
            value={dialog.referenceSet}
            options={[
              ["maintain", "Maintain"],
              ["model", "Model"],
              ["entire", "Entire Part"],
              ["empty", "Empty"],
            ]}
            onChange={(referenceSet) => assembly.updateReplaceComponent({ referenceSet })}
          />
        </Field>
        {count > 0 && <p className="px-1.5 text-xs text-[var(--text-dim)]">{`Components: ${count}`}</p>}
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** Make Unique: the components, and the name of the copy each part gets. */
function MakeUnique({ dialog }: { dialog: MakeUniqueDialog }) {
  const state = useApp("assembly");
  const rows = state ? assembly.uniqueCopies(dialog) : [];
  const problem = uniqueNameProblem(rows, dialog.taken ?? []);
  const complete = dialog.taken !== null && dialog.components.length > 0 && problem === null;
  const named = dialog.components.length === 1 ? `Component ${assembly.componentLabel(dialog.components[0]!)}` : `${dialog.components.length} components`;
  return (
    <Dialog title="Make Unique" onClose={assembly.closeAssemblyDialog} onSubmit={() => assembly.makeUniqueApply(true)} width={320} footer={<DialogButtons complete={complete} onOk={() => assembly.makeUniqueApply(true)} onApply={() => assembly.makeUniqueApply(false)} failed={Boolean(dialog.error)} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="Components">
        <SelectionStep label={dialog.components.length === 0 ? "Select Components" : named} count={dialog.components.length} active />
      </Block>
      {rows.length > 0 && (
        <Block title="Name Unique Parts">
          {rows.map((row) => (
            <Field key={row.part} label={row.from}>
              <input aria-label={`Name of the copy of ${row.from}`} value={row.name} onChange={(event) => assembly.updateMakeUnique({ edited: { ...dialog.edited, [row.part]: event.target.value } })} className={INPUT} />
            </Field>
          ))}
          <p className="px-1.5 text-xs text-[var(--text-dim)]">{rows.length === 1 ? t("One new part is made") : `${rows.length} new parts are made`}{" "}{t("for")} {rows.reduce((n, row) => n + row.components.length, 0)} {t("component")}{rows.reduce((n, row) => n + row.components.length, 0) === 1 ? "" : "s"}{t("; the other components keep the original.")}</p>
        </Block>
      )}
      {(dialog.error || (dialog.components.length > 0 && problem)) && <Problem text={dialog.error || problem || ""} />}
    </Dialog>
  );
}

const MIRROR_TYPES: [MirrorType, string][] = [
  ["reuse", "Reuse and Reposition"],
  ["associative", "Associative Mirror"],
  ["nonAssociative", "Non Associative Mirror"],
  ["exclude", "Exclude"],
];

/** Mirror Assembly in one dialog: the components, the mirror plane, the prefix of new parts and the type of each component. */
function MirrorAssembly({ dialog }: { dialog: MirrorAssemblyDialog }) {
  useApp("assembly");
  const rows = assembly.mirrorTable(dialog);
  const problem = assembly.mirrorIssue(dialog);
  const complete = dialog.taken !== null && problem === null;
  const named = dialog.components.length === 1 ? `Component ${assembly.componentLabel(dialog.components[0]!)}` : `${dialog.components.length} components`;
  const label = (type: MirrorType) => MIRROR_TYPES.find(([each]) => each === type)?.[1] ?? type;
  const carried = assembly.mirrorCarry(dialog);
  // A component of a pattern brings that pattern whole, or itself alone.
  const carryRow = (component: number) => {
    const choices = assembly.mirrorCarryChoices(component);
    if (choices.length === 0) return null;
    const value = carried[component] === undefined ? "none" : String(carried[component]);
    return (
      <Field label="Mirror">
        <Choice label={`Mirror with ${assembly.componentLabel(component)}`} value={value} options={choices} onChange={(chosen) => assembly.updateMirrorAssembly({ carry: { ...dialog.carry, [component]: chosen === "none" ? null : Number(chosen) } })} />
      </Field>
    );
  };
  const shown = dialog.error || (dialog.components.length > 0 && dialog.plane !== null && problem && !problem.endsWith("…") ? problem : "");
  return (
    <Dialog title="Mirror Assembly" onClose={assembly.closeAssemblyDialog} onSubmit={() => assembly.mirrorAssemblyApply(true)} width={400} footer={<DialogButtons complete={complete} onOk={() => assembly.mirrorAssemblyApply(true)} onApply={() => assembly.mirrorAssemblyApply(false)} failed={Boolean(dialog.error)} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="Select Components">
        <SelectionStep label={dialog.components.length === 0 ? "Select Components" : named} count={dialog.components.length} active={dialog.step === "components"} onActivate={() => assembly.updateMirrorAssembly({ step: "components" })} />
      </Block>
      <Block title="Select Plane">
        <SelectionStep label={dialog.plane ? dialog.plane.label : "Select Planar Face or Datum Plane"} count={dialog.plane ? 1 : 0} active={dialog.step === "plane"} onActivate={() => assembly.updateMirrorAssembly({ step: "plane" })} />
        <ReferenceList kinds={["plane"]} />
      </Block>
      <Block title="Naming Policy">
        <Field label="Add as Prefix">
          <input aria-label="Prefix" value={dialog.prefix} onChange={(event) => assembly.updateMirrorAssembly({ prefix: event.target.value })} className={INPUT} />
        </Field>
      </Block>
      {rows.length > 0 && (
        <Block title="Mirror Setup">
          <ul aria-label="Mirror Setup" className="flex flex-col gap-1 px-1.5 text-[13px]">
            {rows.map((row) => (
              <li key={row.component} className="flex flex-col gap-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate">{assembly.componentLabel(row.component)}</span>
                  {row.broughtBy !== undefined ? (
                    <span className="text-[var(--text-dim)]">{row.type === null ? t("Looking for symmetry…") : label(row.type)}</span>
                  ) : row.type === null ? (
                    <span className="text-[var(--text-dim)]">{t("Looking for symmetry…")}</span>
                  ) : (
                    <select
                      aria-label={`Mirror type of ${assembly.componentLabel(row.component)}`}
                      value={row.type}
                      onChange={(event) => assembly.updateMirrorAssembly({ types: { ...dialog.types, [row.component]: event.target.value as MirrorType } })}
                      className={`${INPUT} w-[215px]`}
                    >
                      {MIRROR_TYPES.map(([type, text]) => (
                        <option key={type} value={type} disabled={Boolean(row.refused) && type !== "exclude"}>
                          {text}
                          {type === row.proposed ? ` ${t("(default)")}` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                {row.broughtBy === undefined && carryRow(row.component)}
                {row.broughtBy !== undefined && (
                  <span className="text-xs text-[var(--text-dim)]">{`Pattern of ${assembly.componentLabel(row.broughtBy)}${row.newPart !== null ? `, new part ${row.newPart}` : ""}`}</span>
                )}
                {row.error && <span className="text-xs text-[var(--error)]">{row.error}</span>}
                {row.broughtBy !== undefined ? null : row.refused ? (
                  <span className="text-xs text-[var(--text-dim)]">{row.refused}</span>
                ) : row.unconfirmed ? (
                  <span className="text-xs text-[var(--error)]">{t("Symmetry not confirmed")}</span>
                ) : row.newPart !== null ? (
                  <span className="text-xs text-[var(--text-dim)]">{t("New part")} {row.newPart}</span>
                ) : row.type === "reuse" ? (
                  <span className="text-xs text-[var(--text-dim)]">{t("Symmetric")}</span>
                ) : row.type !== null ? (
                  <span className="text-xs text-[var(--text-dim)]">{label(row.type)}{t(": left out")}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </Block>
      )}
      {shown && <Problem text={shown} />}
    </Dialog>
  );
}

const ROW_BUTTON = "rounded-[var(--radius-button)] border border-[var(--border)] px-1 text-[11px] hover:bg-[var(--hover)] disabled:opacity-50";

/** Assembly Clearance: a clearance set (what is analysed, its zone, its exceptions), then the Clearance Browser. */
function AssemblyClearance({ dialog }: { dialog: ClearanceDialog }) {
  const result = dialog.result;
  const units = store.get().document?.units;
  const sets = assembly.clearanceSetsOf(store.get().doc);
  const names = [...new Set([dialog.name, ...sets.map((each) => each.name)])];
  const interfering = result?.pairs.some((pair) => (pair.bodies ?? []).length > 0) ?? false;
  const { consultation } = store.get();
  const bodyRefused = consultation ? consultationReason(consultation) : null;
  return (
    <Dialog title="Assembly Clearance" onClose={assembly.closeAssemblyDialog} onSubmit={assembly.clearanceApply} width={380} footer={<DialogButtons complete onOk={() => (result ? assembly.closeAssemblyDialog() : assembly.clearanceApply())} onApply={assembly.clearanceApply} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="Clearance Set">
        <Field label="Clearance Set">
          <div className="flex gap-1">
            <Choice label="Clearance Set" value={dialog.name} options={names.map((name): [string, string] => [name, name])} onChange={(name) => assembly.chooseClearanceSet(name)} />
            <button type="button" className={ROW_BUTTON} onClick={() => assembly.chooseClearanceSet(null)}>
              {t("New Set")}
            </button>
          </div>
        </Field>
      </Block>
      <Block title="Objects to Analyze">
        <Choice
          label="Collection"
          value={dialog.objects}
          options={[
            ["all", "All Objects"],
            ["selected", "Selected Objects"],
          ]}
          onChange={(objects) => assembly.updateClearance({ objects })}
        />
        {dialog.objects === "selected" && <SelectionStep label={`Select Components (${dialog.components.length})`} count={dialog.components.length} active onActivate={() => {}} />}
      </Block>
      <Block title="Safety Zones">
        <NumberInput label="Default Clearance Zone" value={dialog.zone} onChange={assembly.setClearanceZone} />
      </Block>
      <Block title="Exceptions">
        {dialog.exceptions.length === 0 ? (
          <p className="px-1.5 text-xs text-[var(--text-dim)]">{t("No exceptions")}</p>
        ) : (
          <ul aria-label="Exceptions" className="mx-1.5 rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] text-[13px]">
            {dialog.exceptions.map((exception, index) => (
              <li key={index} className="flex items-center gap-2 px-1.5 py-0.5">
                <span className="flex-1 truncate">
                  {assembly.pathLabel(exception.a)} / {assembly.pathLabel(exception.b)}
                </span>
                <span className="text-xs text-[var(--text-dim)]">{exception.allow === "ignore" ? t("Ignored") : t("Touching allowed")}</span>
                <button type="button" className={ROW_BUTTON} onClick={() => assembly.setClearanceException(exception.a, exception.b, null)}>
                  {t("Remove")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Block>
      {result && (
        <Block title="Clearance Browser">
          {result.pairs.length === 0 ? (
            <p className="px-1.5 text-[13px]">{t("No interference")}</p>
          ) : (
            <ul aria-label="Results" className="mx-1.5 max-h-48 overflow-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] text-[13px]">
              {result.pairs.map((pair, index) => {
                const row = interferenceText(pair, assembly.pathLabel, units);
                const excepted = exceptionOf(dialog.exceptions, pair.a, pair.b);
                return (
                  <li key={index} aria-selected={dialog.row === index} onClick={() => assembly.chooseClearanceRow(dialog.row === index ? null : index)} className={`grid cursor-default grid-cols-[1fr_auto] gap-x-2 px-1.5 py-0.5 ${dialog.row === index ? "bg-[var(--row-selected)]" : ""}`}>
                    <span className="truncate">{row.pair}</span>
                    <span className="font-medium">{t(CLEARANCE_KINDS[pair.type])}</span>
                    <span className="text-xs text-[var(--text-dim)]">{row.value}</span>
                    <span className="flex gap-1" onClick={(event) => event.stopPropagation()}>
                      <button type="button" className={ROW_BUTTON} disabled={excepted?.allow === "ignore"} onClick={() => assembly.setClearanceException(pair.a, pair.b, "ignore")}>
                        {t("Ignore")}
                      </button>
                      {pair.type === "touching" && (
                        <button type="button" className={ROW_BUTTON} disabled={excepted?.allow === "touching"} onClick={() => assembly.setClearanceException(pair.a, pair.b, "touching")}>
                          {t("Allow Touching")}
                        </button>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="px-1.5 text-xs text-[var(--text-dim)]">
            {result.checked + result.apart} {t(result.checked + result.apart === 1 ? "pair analysed" : "pairs analysed")}{result.excepted ? `, ${result.excepted} left out by exceptions` : ""}
            {result.complete ? "" : `; ${result.unchecked.length} not reached in the time allowed`}
          </p>
          <div className="px-1.5">
            <button type="button" className={ROW_BUTTON} disabled={!interfering || bodyRefused !== null} title={bodyRefused ?? undefined} onClick={assembly.createInterferenceBodies}>
              {t("Create Interference Body")}
            </button>
          </div>
        </Block>
      )}
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** Show and Hide Constraints: the constraints of the components chosen, or between them, alone shown. */
function ShowHideConstraints({ dialog }: { dialog: ShowHideConstraintsDialog }) {
  const complete = dialog.components.length > 0 || dialog.constraints.length > 0;
  const chosen = dialog.constraints.length > 0 ? `, ${dialog.constraints.length} constraint${dialog.constraints.length === 1 ? "" : "s"}` : "";
  return (
    <Dialog title="Show and Hide Constraints" onClose={assembly.closeAssemblyDialog} onSubmit={() => assembly.showHideConstraintsApply(true)} width={330} footer={<DialogButtons complete={complete} onOk={() => assembly.showHideConstraintsApply(true)} onApply={() => assembly.showHideConstraintsApply(false)} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="Components or Constraints">
        <SelectionStep label={`Select Components (${dialog.components.length})${chosen}`} count={dialog.components.length + dialog.constraints.length} active onActivate={() => {}} />
      </Block>
      <Block title="Settings">
        <Choice
          label="Visible Constraints"
          value={dialog.scope}
          options={[
            ["between", "Between Components"],
            ["connected", "Connected to Components"],
          ]}
          onChange={(scope) => assembly.updateShowHideConstraints({ scope })}
        />
        <Check label="Change Component Visibility" checked={dialog.changeVisibility} onChange={(changeVisibility) => assembly.updateShowHideConstraints({ changeVisibility })} />
        <div className="flex gap-1 px-1.5">
          <button type="button" className={ROW_BUTTON} onClick={() => assembly.showAllConstraints(true)}>
            {t("Show All")}
          </button>
          <button type="button" className={ROW_BUTTON} onClick={() => assembly.showAllConstraints(false)}>
            {t("Hide All")}
          </button>
        </div>
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** Interpart Link Browser: every reference a part of the session holds to another part, its state, Update and Break. */
function LinkBrowser({ dialog }: { dialog: LinkBrowserDialog }) {
  const rows = assembly.linkRows(dialog);
  const chosen = dialog.row === null ? null : (rows[dialog.row] ?? null);
  const breakable = chosen !== null && !(chosen.kind === "geometry" && chosen.state === "unlinked") && !(chosen.kind === "expression" && chosen.holders.length === 0);
  return (
    <Dialog title="Interpart Link Browser" onClose={assembly.closeAssemblyDialog} onSubmit={assembly.closeAssemblyDialog} width={460} footer={<DialogButtons complete onOk={assembly.closeAssemblyDialog} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="Links to Display">
        <Choice
          label="Links to Display"
          value={dialog.display}
          options={[
            ["session", "All in Session"],
            ["displayed", "In Displayed Part"],
          ]}
          onChange={(display) => assembly.updateLinkBrowser({ display, row: null })}
        />
      </Block>
      <Block title="Links">
        {dialog.links === null ? (
          <p className="px-1.5 text-[13px]">{t("Reading the links…")}</p>
        ) : rows.length === 0 ? (
          <p className="px-1.5 text-[13px]">{t("No link across parts")}</p>
        ) : (
          <table aria-label="Links" className="mx-1.5 w-[calc(100%-12px)] border-collapse text-left text-[12px]">
            <thead className="text-[var(--text-dim)]">
              <tr>
                <th className="px-1 font-normal">{t("Part")}</th>
                <th className="px-1 font-normal">{t("Object")}</th>
                <th className="px-1 font-normal">{t("Source Part")}</th>
                <th className="px-1 font-normal">{t("Status")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((link, index) => (
                <tr key={index} aria-selected={dialog.row === index} title={link.message || undefined} onClick={() => assembly.updateLinkBrowser({ row: dialog.row === index ? null : index })} className={`cursor-default ${dialog.row === index ? "bg-[var(--row-selected)]" : ""}`}>
                  <td className="px-1">{link.part}</td>
                  <td className="px-1">{link.kind === "geometry" ? t("Linked {object} ({feature})", { object: link.object, feature: link.feature }) : t("Expression {name}", { name: link.holders.join(", ") || link.expression })}</td>
                  <td className="px-1">{link.kind === "expression" ? `${link.source}::${link.expression}` : link.source}</td>
                  <td className="px-1">{t(LINK_STATES[link.state])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="flex gap-1 px-1.5">
          <button type="button" className={ROW_BUTTON} onClick={assembly.updateLinks}>
            {t("Update")}
          </button>
          <button type="button" className={ROW_BUTTON} disabled={!breakable} title={t("Break Link")} onClick={() => chosen && assembly.breakInterpartLink(chosen)}>
            {t("Break Link")}
          </button>
        </div>
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** Assembly Constraints: Constraint Type, Geometry to Constrain with its options and two picks, Reverse Last Constraint. */
function AssemblyConstraints({ dialog }: { dialog: ConstraintsDialog }) {
  const complete = typeof constraintInputOf(dialog) !== "string" || (dialog.first === null && dialog.last !== null);
  const reversible = dialog.editing ?? dialog.last;
  const step = (which: ConstraintStep) => {
    const object = dialog[which];
    return <SelectionStep key={which} label={object ? object.label : objectPrompt(dialog.type, which, dialog.subtype)} count={object ? 1 : 0} active={dialog.step === which} onActivate={() => assembly.updateConstraintsDialog({ step: which })} />;
  };
  const more = dialog.more ?? [];
  const [animate, setAnimate] = useState(animateMotionSetting);
  const freedoms = useApp("freedomsShown");
  return (
    <Dialog title="Assembly Constraints" onClose={assembly.closeAssemblyDialog} onSubmit={() => assembly.constraintsApply(true)} width={330} footer={<DialogButtons complete={complete} onOk={() => assembly.constraintsApply(true)} onApply={() => assembly.constraintsApply(false)} failed={Boolean(dialog.error)} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="Constraint Type">
        <div role="radiogroup" aria-label="Constraint Type" className="grid grid-cols-2 gap-0.5 px-1.5">
          {CONSTRAINT_TYPES.map(([type, label]) => (
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={dialog.type === type}
              disabled={dialog.editing !== null && dialog.type !== type}
              onClick={() => assembly.updateConstraintsDialog({ type })}
              className={`rounded-[var(--radius-button)] border px-1.5 py-0.5 text-left text-[13px] disabled:text-[var(--text-dim)] ${dialog.type === type ? "border-[var(--accent)] bg-[var(--active)]" : "border-transparent hover:bg-[var(--hover)]"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </Block>
      <Block title="Geometry to Constrain">
        {dialog.type === "touchAlign" && <Choice label="Orientation" value={dialog.orientation} options={ORIENTATIONS} onChange={(orientation) => assembly.updateConstraintsDialog({ orientation })} />}
        {dialog.type === "center" && <Field label="Subtype"><Choice label="Subtype" value={dialog.subtype ?? "1to2"} options={CENTER_SUBTYPES} onChange={(subtype) => assembly.updateConstraintsDialog({ subtype })} /></Field>}
        {dialog.type === "angle" && <Field label="Subtype"><Choice label="Subtype" value={dialog.angleType ?? "3d"} options={ANGLE_SUBTYPES} onChange={(angleType) => assembly.updateConstraintsDialog({ angleType })} /></Field>}
        {constraintSteps(dialog).map(step)}
        {dialog.type === "bond" && dialog.editing === null && dialog.second && <p className="px-1.5 text-xs text-[var(--text-dim)]">{more.length > 0 ? `Further Components (${more.length}): ${more.map((object) => object.label).join(", ")}` : t("Further Components")}</p>}
        {!takesComponents(dialog.type) && dialog.type !== "concentric" && <ReferenceList kinds={["plane", "axis"]} />}
        {takesValue(dialog.type) && <NumberInput label={dialog.type === "angle" ? "Angle" : "Distance"} unit={dialog.type === "angle" ? "deg" : "mm"} value={dialog.value} onChange={(value) => assembly.updateConstraintsDialog({ value })} />}
        <Field label={dialog.editing !== null ? "Reverse" : "Reverse Last Constraint"}>
          <button type="button" disabled={reversible === null} onClick={() => assembly.reverseConstraint()} className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 text-[13px] hover:bg-[var(--hover)] disabled:text-[var(--text-dim)]">
            {t("Reverse")}
          </button>
        </Field>
        <Field label="Cycle Last Constraint">
          <button type="button" disabled={reversible === null} title={t("Next Solution")} onClick={() => assembly.reverseConstraint(undefined, true)} className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 text-[13px] hover:bg-[var(--hover)] disabled:text-[var(--text-dim)]">
            {t("Cycle")}
          </button>
        </Field>
        <Field label="Show Degrees of Freedom">
          <button type="button" aria-pressed={freedoms.length > 0} onClick={assembly.showDialogFreedoms} className={`rounded-[var(--radius-button)] border px-2 text-[13px] hover:bg-[var(--hover)] ${freedoms.length > 0 ? "border-[var(--accent)] bg-[var(--active)]" : "border-[var(--border)]"}`}>
            {freedoms.length > 0 ? t("Hide") : t("Show")}
          </button>
        </Field>
      </Block>
      <Block title="Settings">
        {dialog.editing === null && <Choice label="Arrangements" value={dialog.arrangements ?? "component"} options={[["component", "Use Component Properties"], ["used", "Apply to Used"]]} onChange={(arrangements) => assembly.updateConstraintsDialog({ arrangements })} />}
        {dialog.editing === null && (
          <label className="flex items-center gap-1.5 px-1.5 text-[13px]" title={t("Off")}>
            <input type="checkbox" checked={dialog.associative !== false} onChange={(event) => assembly.updateConstraintsDialog({ associative: event.target.checked })} />
            {t("Associative")}
          </label>
        )}
        <label className="flex items-center gap-1.5 px-1.5 text-[13px]">
          <input type="checkbox" checked={animate} onChange={(event) => { setAnimate(event.target.checked); setAnimateMotionSetting(event.target.checked); }} />
          {t("Animate Component Motion")}
        </label>
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

export function AssemblyDialogs() {
  const dialog = useApp("assemblyDialog");
  if (dialog?.kind === "constraints") return <AssemblyConstraints dialog={dialog} />;
  if (dialog?.kind === "addComponent") return <AddComponent dialog={dialog} />;
  if (dialog?.kind === "newComponent") return <NewComponent dialog={dialog} />;
  if (dialog?.kind === "newParent") return <NewParent dialog={dialog} />;
  if (dialog?.kind === "moveComponent") return <MoveComponent dialog={dialog} />;
  if (dialog?.kind === "interference") return <SimpleInterference dialog={dialog} />;
  if (dialog?.kind === "clearance") return <AssemblyClearance dialog={dialog} />;
  if (dialog?.kind === "showHideConstraints") return <ShowHideConstraints dialog={dialog} />;
  if (dialog?.kind === "linkBrowser") return <LinkBrowser dialog={dialog} />;
  if (dialog?.kind === "replaceComponent") return <ReplaceComponent dialog={dialog} />;
  if (dialog?.kind === "makeUnique") return <MakeUnique dialog={dialog} />;
  if (dialog?.kind === "componentPattern") return <PatternComponent dialog={dialog} />;
  if (dialog?.kind === "mirrorAssembly") return <MirrorAssembly dialog={dialog} />;
  if (dialog?.kind === "componentProperties") return <ComponentProperties dialog={dialog} />;
  return null;
}
