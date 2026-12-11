// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useState, type MouseEvent } from "react";

import * as assembly from "../app/assembly";
import { componentAt, constraintStatusLabel } from "../app/assemblyModel";
import { branchKeys, constrainedPaths, constraintTree, GROUPINGS, positionMark, statusFolderOf, type ConstraintNode, type ConstraintSort } from "../app/constraintNavigator";
import { constraintGlyph, symbolTone, TONES } from "../app/constraintSymbols";
import { store, useApp, type MenuItem } from "../app/store";
import type { AssemblyConstraint } from "../engine/types";
import { INPUT } from "./Dialog";
import { Icon } from "./icons";
import { NavigatorGrip, useNavigatorWidth } from "./PartNavigator";
import { ROW_SHAPE } from "../theme";
import { t } from "../i18n/i18n";

const openMenu = (event: MouseEvent, items: MenuItem[]) => {
  event.preventDefault();
  event.stopPropagation();
  const main = document.querySelector("main")!.getBoundingClientRect();
  store.set({ menu: { x: event.clientX - main.left, y: event.clientY - main.top, items } });
};

const statusText = (constraint: AssemblyConstraint): string => (constraint.suppressed ? "Suppressed" : constraint.status === "inactive" ? "Inactive" : statusFolderOf(constraint));

/** The Constraint Navigator: the constraints of the displayed assembly, grouped as its Name header chooses. */
export function ConstraintNavigator() {
  const state = useApp("assembly");
  const grouping = useApp("constraintGrouping");
  const sort = useApp("constraintSort");
  const selectedConstraint = useApp("selectedConstraint");
  const selectedConstraints = useApp("selectedConstraints");
  const selection = useApp("selection");
  const renaming = useApp("renamingConstraint");
  const hidden = useApp("hiddenConstraints");
  const busy = useApp("busy");
  const fileName = useApp("fileName");
  const width = useNavigatorWidth();
  // Folders and components open, constraints closed on their components: what was toggled differs.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [name, setName] = useState("");
  const constraints = useMemo(() => state?.constraints ?? [], [state]);
  const components = useMemo(() => state?.components ?? [], [state]);
  const byId = useMemo(() => new Map(constraints.map((constraint) => [constraint.id, constraint])), [constraints]);
  const pathName = (path: readonly number[]): string => {
    if (path.length === 0) return fileName || "the assembly";
    const found = componentAt(components, path);
    return found?.name || found?.partName || `Component ${path[path.length - 1]}`;
  };
  const title = (constraint: AssemblyConstraint) => assembly.constraintLabel(constraint.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- titles and names derive from the assembly state and the file name
  const tree = useMemo(() => constraintTree(constraints, components, grouping, sort, title, pathName), [constraints, components, grouping, sort, fileName]);
  // A constraint shown under two components takes its name in the first row only, and that row is
  // opened: two inputs would take the focus from each other, a closed folder would show none.
  const renameAt = useMemo(() => {
    const find = (nodes: readonly ConstraintNode[], above: string[]): { key: string; above: string[] } | null => {
      for (const node of nodes) {
        if (node.kind === "constraint" && node.id === renaming) return { key: node.key, above };
        const found = find(node.children, [...above, node.key]);
        if (found) return found;
      }
      return null;
    };
    return renaming === null ? null : find(tree, []);
  }, [tree, renaming]);
  useEffect(() => {
    if (renaming !== null && !renameAt) store.set({ renamingConstraint: null });
  }, [renaming, renameAt]);
  const isOpen = (node: ConstraintNode) => renameAt?.above.includes(node.key) || (toggled[node.key] ?? node.kind !== "constraint");
  const rows: { node: ConstraintNode; depth: number }[] = [];
  const walk = (nodes: readonly ConstraintNode[], depth: number) => {
    for (const node of nodes) {
      rows.push({ node, depth });
      if (node.children.length > 0 && isOpen(node)) walk(node.children, depth + 1);
    }
  };
  walk(tree, 0);
  const constraintRows = rows.flatMap(({ node }) => (node.kind === "constraint" ? [{ key: node.key, id: node.id }] : []));
  const finishRename = (id: number, keep: boolean) => {
    if (renameAt) setToggled({ ...toggled, ...Object.fromEntries(renameAt.above.map((key) => [key, true])) });
    store.set({ renamingConstraint: null });
    if (keep && name.trim() !== (byId.get(id)?.name ?? "")) assembly.renameConstraint(id, name.trim());
  };
  const sortBy = (column: Exclude<ConstraintSort, "creation">) => store.set({ constraintSort: sort === column ? "creation" : column, status: sort === column ? "Constraints in creation order" : `Constraints sorted by ${column}` });
  const headerMenu = (): MenuItem[] => [
    ...GROUPINGS.map(([value, label]): MenuItem => ({ label, checked: grouping === value, action: () => store.set({ constraintGrouping: value, menu: null }) })),
    { label: "", separator: true },
    { label: "Sort by Creation Order", checked: sort === "creation", action: () => store.set({ constraintSort: "creation", menu: null }) },
    { label: "Expand All", action: () => setToggled(Object.fromEntries(branchKeys(tree).map((key) => [key, true]))) },
    { label: "Collapse All", action: () => setToggled(Object.fromEntries(branchKeys(tree).map((key) => [key, false]))) },
  ];
  const showItem = (path: readonly number[], label = "Show in Assembly Navigator"): MenuItem => ({ label, action: () => assembly.showInAssemblyNavigator(path) });
  const showItems = (constraint: AssemblyConstraint): MenuItem[] => {
    const paths = constrainedPaths(constraint).filter((path) => path.length > 0);
    if (paths.length === 0) return [{ label: "Show in Assembly Navigator", disabled: true }];
    if (paths.length === 1) return [showItem(paths[0]!)];
    return [{ label: "Show in Assembly Navigator", children: paths.map((path) => showItem(path, pathName(path))) }];
  };
  const groupingLabel = GROUPINGS.find(([value]) => value === grouping)?.[1].replace(/^Group by /, "") ?? "";
  const twisty = (node: ConstraintNode, label: string) =>
    node.children.length === 0 ? (
      <span className="w-3" />
    ) : (
      <button
        type="button"
        aria-label={`${isOpen(node) ? "Collapse" : "Expand"} ${label}`}
        onClick={(event) => {
          event.stopPropagation();
          setToggled({ ...toggled, [node.key]: !isOpen(node) });
        }}
        className="w-3 text-[10px] text-[var(--text-dim)]"
      >
        {isOpen(node) ? "▾" : "▸"}
      </button>
    );

  return (
    <div style={{ width }} className="relative flex shrink-0">
    <NavigatorGrip />
    <aside aria-label="Constraint Navigator" className="flex w-full min-w-0 flex-col overflow-hidden bg-[var(--panel)] text-[var(--text)]">
      <div className="grid grid-cols-[1fr_auto] border-b border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--text-dim)]">
        <button type="button" title={t("Sort by Name")} onClick={() => sortBy("name")} onContextMenu={(event) => openMenu(event, headerMenu())} className="text-left hover:text-[var(--text)]">
          {t("Name")}{sort === "name" ? " ▴" : ""}
        </button>
        <button type="button" title={t("Click to sort by status")} onClick={() => sortBy("status")} className="hover:text-[var(--text)]">
          {t("Status")}{sort === "status" ? " ▴" : ""}
        </button>
      </div>
      <button
        type="button"
        aria-haspopup="menu"
        title={t("Group and Sort")}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const main = document.querySelector("main")!.getBoundingClientRect();
          store.set({ menu: { x: box.left - main.left, y: box.bottom - main.top, items: headerMenu() } });
        }}
        className="flex items-center gap-1 border-b border-[var(--border)] px-2 py-0.5 text-left text-[11px] text-[var(--text-dim)] hover:text-[var(--text)]"
      >
        <span>{t("Group by:")}</span>
        <span data-testid="grouping-label" className="text-[var(--text)]">{groupingLabel}</span>
        <span aria-hidden>▾</span>
      </button>
      {constraints.length === 0 ? (
        <p className="px-3 py-2 text-[13px] text-[var(--text-dim)]">{t("No constraints")}</p>
      ) : (
        <ul role="tree" aria-label="Constraint tree" data-grouping={grouping} className="min-h-0 flex-1 overflow-auto py-0.5 text-[13px]">
          {rows.map(({ node, depth }) => {
            const indent = { paddingLeft: 6 + depth * 14 };
            if (node.kind === "folder") {
              return (
                <li key={node.key} role="treeitem" aria-expanded={isOpen(node)} aria-selected={false} data-folder={node.label} style={indent} className={`${ROW_SHAPE} flex items-center gap-1.5 pr-2 font-medium hover:bg-[var(--hover)]`} onClick={() => setToggled({ ...toggled, [node.key]: !isOpen(node) })}>
                  {twisty(node, node.label)}
                  <span className="truncate">{node.label}</span>
                </li>
              );
            }
            if (node.kind === "component") {
              const found = node.path.length === 0 ? undefined : componentAt(components, node.path);
              const top = node.path.length === 1 ? node.path[0] : undefined;
              const nested = node.path.length > 1 ? found : undefined;
              const selected = top !== undefined && selection.some((target) => target.kind === "component" && target.id === top);
              const label = pathName(node.path);
              return (
                <li
                  key={node.key}
                  role="treeitem"
                  aria-selected={selected}
                  aria-expanded={node.children.length > 0 ? isOpen(node) : undefined}
                  data-component-path={node.path.join("/")}
                  style={indent}
                  onClick={(event) => top !== undefined && assembly.selectComponent(top, event.ctrlKey || event.metaKey)}
                  onContextMenu={(event) => {
                    const target = top ?? nested?.id;
                    if (target === undefined) return;
                    assembly.selectComponent(target, false, node.path);
                    openMenu(event, [...assembly.componentMenu(target, node.path), { label: "", separator: true }, showItem(node.path)]);
                  }}
                  className={`${ROW_SHAPE} grid grid-cols-[auto_auto_1fr_auto] items-center gap-1.5 pr-2 ${selected ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"} ${found?.suppressed ? "text-[var(--text-dim)] italic" : ""}`}
                >
                  {twisty(node, label)}
                  <Icon name={node.path.length === 0 || (found?.children.length ?? 0) > 0 ? "assembly" : "block"} size={13} />
                  <span className="truncate">{label}</span>
                  <span className="text-[11px] text-[var(--text-dim)]">{positionMark(found?.position)}</span>
                </li>
              );
            }
            const constraint = byId.get(node.id);
            if (!constraint) return null;
            const label = title(constraint);
            const tone = symbolTone(constraint.status, constraint.suppressed);
            const selected = selectedConstraint !== null && selectedConstraints.includes(constraint.id);
            return (
              <li
                key={node.key}
                role="treeitem"
                aria-selected={selected}
                aria-expanded={node.children.length > 0 ? isOpen(node) : undefined}
                data-constraint-id={constraint.id}
                data-status={constraint.status}
                title={constraint.message || constraintStatusLabel(constraint.status)}
                style={indent}
                onClick={(event) => assembly.clickConstraintRow(constraintRows, node.key, { shift: event.shiftKey, toggle: event.ctrlKey || event.metaKey })}
                onDoubleClick={() => assembly.editConstraint(constraint.id)}
                onContextMenu={(event) => {
                  if (!selected) assembly.selectConstraint(constraint.id);
                  openMenu(event, [...assembly.constraintMenu(constraint.id), { label: "", separator: true }, ...showItems(constraint)]);
                }}
                className={`${ROW_SHAPE} grid grid-cols-[auto_auto_auto_1fr_auto] items-center gap-1.5 pr-2 ${selected ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"} ${constraint.suppressed ? "text-[var(--text-dim)] italic" : tone === "conflicting" ? "text-[var(--error)]" : ""}`}
              >
                {twisty(node, label)}
                <input
                  type="checkbox"
                  aria-label={`Activate ${label}`}
                  checked={!constraint.suppressed}
                  disabled={busy}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => assembly.setConstraintSuppressed(constraint.id, !event.target.checked)}
                  className="accent-[var(--required)]"
                />
                <span
                  aria-hidden
                  data-glyph
                  title={hidden.includes(constraint.id) ? t("Hidden in the graphics window") : undefined}
                  style={{ color: TONES[tone], borderColor: TONES[tone], opacity: hidden.includes(constraint.id) ? 0.45 : 1 }}
                  className="min-w-[18px] rounded-[var(--radius-field)] border px-0.5 text-center text-[10px] leading-[14px] font-semibold not-italic"
                >
                  {constraintGlyph(constraint)}
                </span>
                {renameAt?.key === node.key ? (
                  <input
                    autoFocus
                    aria-label="Constraint name"
                    defaultValue={constraint.name ?? ""}
                    onFocus={(event) => setName(event.target.value)}
                    onChange={(event) => setName(event.target.value)}
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") finishRename(constraint.id, true);
                      if (event.key === "Escape") finishRename(constraint.id, false);
                      event.stopPropagation();
                    }}
                    onBlur={() => store.get().renamingConstraint === constraint.id && finishRename(constraint.id, true)}
                    className={INPUT}
                  />
                ) : (
                  <span className="truncate">{label}</span>
                )}
                <span className="text-[11px]" data-status-text>
                  {statusText(constraint)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
    </div>
  );
}

