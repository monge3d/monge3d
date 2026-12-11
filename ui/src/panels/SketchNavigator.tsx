// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import * as app from "../app/controller";
import { useApp } from "../app/store";
import type { SketchEntity } from "../engine/types";
import { describeConstraint, kindOf } from "../sketch/constraints";
import { copySet } from "../sketch/curves";
import { isDimension } from "../sketch/dimensions";
import { constraintStatus, describeEntity, relaxedIn, type SketchItem, type SketchSession } from "../sketch/editor";
import { drawnEntities, entityOf, isCsysEntity, ownerOf, pointsOf, type Constraint, type IgnoredRelation, type SketchData } from "../sketch/model";
import { findRelations, ignoredKey, type FoundRelation } from "../sketch/relations";
import { CONSTRAINT_LABELS, constraintState, definitionStates, freedomOf, relationsOf, STATE_LABELS, type DefinitionState } from "../sketch/states";
import { ROW_SHAPE } from "../theme";
import { t } from "../i18n/i18n";

/** The colours of the graphics window, so that a row and its curve say the same thing. */
const STATE_COLOURS: Record<DefinitionState, string> = {
  free: "var(--g-curve)",
  partial: "var(--g-curve)",
  full: "var(--g-curveFullyConstrained)",
  over: "var(--g-curveOverConstrained)",
  conflicting: "var(--g-curveConflicting)",
};

type Order = "objects" | "constraints";

const keyOf = (item: SketchItem) => `${item.kind}:${item.id}`;

/** Open circle, half disc, full disc: the status icons of Relations Browser, in the curve colours. */
function StateIcon({ state }: { state: DefinitionState }) {
  const colour = STATE_COLOURS[state];
  return (
    <svg aria-hidden width={11} height={11} viewBox="0 0 11 11" className="shrink-0">
      <circle cx={5.5} cy={5.5} r={4.2} fill={state === "free" || state === "partial" ? "none" : colour} stroke={colour} strokeWidth={1.4} />
      {state === "partial" && <path d="M5.5 1.3 A4.2 4.2 0 0 0 5.5 9.7 Z" fill={colour} />}
      {(state === "over" || state === "conflicting") && <path d="M5.5 3v3.2M5.5 7.6v.4" stroke="var(--panel)" strokeWidth={1.4} strokeLinecap="round" />}
    </svg>
  );
}

function ConstraintIcon({ constraint, state, relaxed }: { constraint: Constraint; state: DefinitionState | null; relaxed: boolean }) {
  const colour = state ? STATE_COLOURS[state] : relaxed ? "var(--g-relaxedRelation)" : isDimension(constraint) ? "var(--g-dimension)" : "var(--g-constraintGlyph)";
  return (
    <svg aria-hidden width={11} height={11} viewBox="0 0 11 11" className="shrink-0">
      {isDimension(constraint) ? <path d="M1 5.5h9M1 3v5M10 3v5" stroke={colour} strokeWidth={1.4} fill="none" /> : <rect x={2} y={2} width={7} height={7} fill="none" stroke={colour} strokeWidth={1.4} />}
    </svg>
  );
}

function valueText(constraint: Constraint): string {
  const value = typeof constraint.value === "number" ? String(Math.round(constraint.value * 1000) / 1000) : (constraint.value ?? "");
  return constraint.name ? `${constraint.name}=${value}` : value;
}

function constraintLabel(data: SketchData, constraint: Constraint): string {
  const reference = data.references.some((candidate) => candidate.id === constraint.id);
  if (isDimension(constraint)) {
    const names = constraint.refs.flatMap((ref) => entityOf(data, ref) ?? []).map((entity) => describeEntity(data, entity));
    return `${reference ? "Reference " : ""}Dimension ${valueText(constraint)} (${names.join(", ")})`;
  }
  const set = constraint.copy === undefined ? null : copySet(data, constraint.copy);
  if (set) {
    const originals = [...new Set(set.constraints.flatMap((member) => (member.type === "equalRadius" ? [] : [ownerOf(data, member.refs[0]!) ?? entityOf(data, member.refs[0]!)])))];
    const names = originals.flatMap((entity) => (entity ? [describeEntity(data, entity)] : []));
    const value = Math.round(set.value * 1000) / 1000;
    return `${set.kind === "offset" ? `Offset ${value}` : `Pattern ${set.count} × ${value}${set.kind === "circular" ? "°" : ""}`}: ${names.join(", ")}`;
  }
  return describeConstraint(data, constraint, (entity) => describeEntity(data, entity));
}

/** What the browser lists: the sketch axes' own fixing constraints are not the user's; an associative copy is one row. */
const listed = (data: SketchData, constraint: Constraint) =>
  constraint.copy !== undefined
    ? data.constraints.find((candidate) => candidate.copy === constraint.copy) === constraint
    : isDimension(constraint) || (kindOf(constraint.type) !== null && !(constraint.type === "fixed" && isCsysEntity(data, constraint.refs[0]!)));

function Row({ session, item, label, level, icon, state, caption, expanded, onToggle, children }: { session: SketchSession; item: SketchItem; label: string; level: number; icon: ReactNode; state?: string; caption?: string; expanded?: boolean; onToggle?(): void; children?: ReactNode }) {
  const selected = session.selection.some((other) => other.kind === item.kind && other.id === item.id);
  const hovered = session.hover?.kind === item.kind && session.hover.id === item.id;
  const click = (event: MouseEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) app.sketchSelect(item, selected);
    else app.sketchSelectOnly(item);
  };
  return (
    <li role="none">
      <div
        role="treeitem"
        aria-level={level}
        aria-selected={selected}
        aria-expanded={onToggle ? expanded : undefined}
        aria-label={label}
        data-item={keyOf(item)}
        data-state={state}
        tabIndex={-1}
        onClick={click}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const bounds = document.querySelector("main")!.getBoundingClientRect();
          app.sketchItemMenu(item, Math.max(4, event.clientX - bounds.left), event.clientY - bounds.top);
        }}
        onMouseEnter={() => app.sketchHover(item)}
        onMouseLeave={() => app.sketchHover(null)}
        style={{ paddingLeft: 4 + (level - 1) * 14 }}
        className={`${ROW_SHAPE} flex cursor-default items-center gap-1 py-px pr-1 text-[13px] ${selected ? "bg-[var(--row-selected)]" : hovered ? "bg-[var(--row-preselected)]" : "hover:bg-[var(--hover)]"}`}
      >
        <span
          aria-hidden
          className="inline-block w-3 text-[10px] text-[var(--text-dim)]"
          onClick={(event) => {
            if (!onToggle) return;
            event.stopPropagation();
            onToggle();
          }}
        >
          {onToggle ? (expanded ? "▾" : "▸") : ""}
        </span>
        {icon}
        {/* The name takes at least the room of a usual one, so that the states of a level start in one column. */}
        <span className={`truncate ${state ? "min-w-[4.5rem] shrink-0 max-w-[60%]" : "flex-1"}`}>{label}</span>
        {state && <span className="min-w-0 flex-1 truncate text-left text-[11px] text-[var(--text-dim)]">{t(caption ?? STATE_LABELS[state as DefinitionState])}</span>}
      </div>
      {expanded && children && <ul role="group">{children}</ul>}
    </li>
  );
}

export function SketchNavigator() {
  const session = useApp("sketch");
  const [order, setOrder] = useState<Order>("objects");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const tree = useRef<HTMLUListElement>(null);
  const last = session?.selection.at(-1);
  const lastKey = last ? keyOf(last) : "";
  useEffect(() => {
    if (lastKey) tree.current?.querySelector(`[data-item="${lastKey}"]`)?.scrollIntoView({ block: "nearest" });
  }, [lastKey]);
  if (!session) return null;
  const { data } = session;
  const states = definitionStates(session);
  const toggle = (key: string) => {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    setOpen(next);
  };
  const lost = new Set(session.lost ?? []);
  const entityRow = (entity: SketchEntity, level: number, children?: ReactNode[]): ReactNode => {
    const item: SketchItem = { kind: "entity", id: entity.id };
    const state = states.get(entity.id) ?? "free";
    const freedom = freedomOf(session, entity.id);
    const key = `${level}:${keyOf(item)}`;
    const hasChildren = children !== undefined && children.length > 0;
    return (
      <Row key={key} session={session} item={item} label={describeEntity(data, entity)} level={level} icon={<StateIcon state={state} />} state={state} caption={lost.has(entity.id) ? "Object lost" : freedom === null ? undefined : `${STATE_LABELS[state]}, ${freedom} DOF`} expanded={open.has(key)} onToggle={hasChildren ? () => toggle(key) : undefined}>
        {children}
      </Row>
    );
  };
  const shownRelaxed = relaxedIn(session);
  const constraintRow = (constraint: Constraint, level: number, children?: ReactNode[]): ReactNode => {
    const item: SketchItem = { kind: "constraint", id: constraint.id };
    const state = constraintState(session, constraint.id);
    const relaxed = shownRelaxed.constraints.has(constraint.id);
    const key = `${level}:${keyOf(item)}`;
    return (
      <Row key={key} session={session} item={item} label={constraintLabel(data, constraint)} level={level} icon={<ConstraintIcon constraint={constraint} state={state} relaxed={relaxed} />} state={state ?? (relaxed ? "relaxed" : undefined)} caption={state ? CONSTRAINT_LABELS[state] : relaxed ? t("Relaxed") : undefined} expanded={open.has(key)} onToggle={children?.length ? () => toggle(key) : undefined}>
        {children}
      </Row>
    );
  };
  const objects = drawnEntities(data).filter((entity) => entity.type !== "point" || !ownerOf(data, entity.id));
  const all = [...data.constraints, ...data.references].filter((constraint) => listed(data, constraint));
  const counts = objects.reduce<Partial<Record<DefinitionState, number>>>((sum, entity) => {
    const state = states.get(entity.id) ?? "free";
    return { ...sum, [state]: (sum[state] ?? 0) + 1 };
  }, {});
  const overall: DefinitionState = !session.solved ? "conflicting" : session.redundant.length > 0 ? "over" : session.dof === 0 && objects.length > 0 ? "full" : "partial";
  const group = (key: string, title: string, rows: ReactNode[]) => (
    <li key={key} role="none">
      <div role="treeitem" aria-level={1} aria-expanded={!open.has(key)} aria-selected={false} tabIndex={-1} onClick={() => toggle(key)} className="flex cursor-default items-center gap-1 px-1 pt-1 text-[13px] font-medium hover:bg-[var(--hover)]">
        <span aria-hidden className="inline-block w-3 text-[10px] text-[var(--text-dim)]">{open.has(key) ? "▸" : "▾"}</span>
        {t(title)}
        <span className="text-[11px] font-normal text-[var(--text-dim)]">({rows.length})</span>
      </div>
      {!open.has(key) && <ul role="group">{rows.length > 0 ? rows : <li className="pl-6 text-xs text-[var(--text-dim)]">{t("none")}</li>}</ul>}
    </li>
  );
  const byObject = () => [
    group(
      "objects",
      "Curves and Points",
      objects.map((entity) => {
        const points = pointsOf(entity).flatMap((id) => entityOf(data, id) ?? []);
        const relations = relationsOf(data, entity.id).filter((constraint) => listed(data, constraint));
        return entityRow(entity, 2, [...points.map((point) => entityRow(point, 3)), ...relations.map((constraint) => constraintRow(constraint, 3))]);
      }),
    ),
  ];
  const byConstraint = () => {
    const rowOf = (constraint: Constraint) =>
      constraintRow(
        constraint,
        2,
        constraint.refs.flatMap((ref) => (isCsysEntity(data, ref) && ref !== data.csys.x && ref !== data.csys.y && ref !== data.csys.origin ? [] : (entityOf(data, ref) ?? []))).map((entity) => entityRow(entity, 3)),
      );
    const foundRow = (relation: FoundRelation) => {
      const relaxed = shownRelaxed.found.has(relation.key);
      const label = describeConstraint(data, { id: 0, type: relation.type, refs: relation.refs }, (entity) => describeEntity(data, entity));
      return (
        <li key={relation.key} role="none">
          <div
            role="treeitem"
            aria-level={2}
            aria-selected={false}
            aria-label={label}
            data-found={relation.key}
            data-state={relaxed ? "relaxed" : "found"}
            tabIndex={-1}
            title={t("A found relation is not stored")}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const bounds = document.querySelector("main")!.getBoundingClientRect();
              app.sketchFoundMenu(relation.key, Math.max(4, event.clientX - bounds.left), event.clientY - bounds.top);
            }}
            style={{ paddingLeft: 18 }}
            className="flex cursor-default items-center gap-1 py-px pr-1 text-[13px] hover:bg-[var(--hover)]"
          >
            <span aria-hidden className="inline-block w-3" />
            <svg aria-hidden width={11} height={11} viewBox="0 0 11 11" className="shrink-0">
              <rect x={2} y={2} width={7} height={7} fill="none" stroke={relaxed ? "var(--g-relaxedRelation)" : "var(--g-foundRelation)"} strokeWidth={1.4} strokeDasharray="2 1.5" />
            </svg>
            <span className="flex-1 truncate">{label}</span>
            <span className="shrink-0 text-[11px] text-[var(--text-dim)]">{relaxed ? t("Relaxed") : t("Found")}</span>
          </div>
        </li>
      );
    };
    const ignoredRow = (relation: IgnoredRelation) => {
      const key = ignoredKey(relation);
      const label = describeConstraint(data, { id: 0, type: relation.type, refs: relation.refs }, (entity) => describeEntity(data, entity));
      return (
        <li key={`ignored-${key}`} role="none">
          <div
            role="treeitem"
            aria-level={2}
            aria-selected={false}
            aria-label={label}
            data-ignored={key}
            data-state="ignored"
            tabIndex={-1}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const bounds = document.querySelector("main")!.getBoundingClientRect();
              app.sketchIgnoredMenu(key, Math.max(4, event.clientX - bounds.left), event.clientY - bounds.top);
            }}
            style={{ paddingLeft: 18 }}
            className="flex cursor-default items-center gap-1 py-px pr-1 text-[13px] hover:bg-[var(--hover)]"
          >
            <span aria-hidden className="inline-block w-3" />
            <span aria-hidden className="inline-block w-[11px] shrink-0 text-center text-[12px] font-bold leading-none text-[var(--g-foundRelation)]">*</span>
            <span className="flex-1 truncate">{label}</span>
            <span className="shrink-0 text-[11px] text-[var(--text-dim)]">{t("Ignored")}</span>
          </div>
        </li>
      );
    };
    return [
      group("dimensions", "Dimensions", all.filter(isDimension).map(rowOf)),
      group("constraints", "Persistent Relations", all.filter((constraint) => !isDimension(constraint)).map(rowOf)),
      group("found", "Found Relations", [...findRelations(data, session.settings.finder).map(foundRow), ...(data.ignored ?? []).map(ignoredRow)]),
    ];
  };
  return (
    <section aria-label="Sketch Navigator" className="flex min-h-0 flex-[3] flex-col border-b border-[var(--border)]">
      <div className="flex items-center gap-1 border-b border-[var(--border)] bg-[var(--chrome)] px-2 py-0.5 text-xs font-medium">
        <span className="flex-1">{t("Sketch Navigator")}</span>
        <label className="flex items-center gap-1 font-normal text-[var(--text-dim)]">
          {t("Top Level")}
          <select aria-label="Top Level Node Objects" value={order} onChange={(event) => setOrder(event.target.value as Order)} className="rounded-[var(--radius-field)] border border-[var(--border)] bg-[var(--field)] px-0.5 text-xs text-[var(--text)]">
            <option value="objects">{t("Curves")}</option>
            <option value="constraints">{t("Relations")}</option>
          </select>
        </label>
      </div>
      <div role="status" aria-label="Sketch State" data-state={overall} className="flex items-start gap-1.5 border-b border-[var(--border)] px-2 py-1 text-xs">
        <span className="pt-0.5">
          <StateIcon state={overall} />
        </span>
        <span className="flex-1">
          <span className="block font-medium">{constraintStatus(session)}</span>
          <span className="block text-[var(--text-dim)]">
            {session.solved ? `${session.dof} degree${session.dof === 1 ? "" : "s"} of freedom left` : t("Not solved")}
            {(["full", "partial", "free", "over", "conflicting"] as const).flatMap((state) => (counts[state] ? [`, ${counts[state]} ${STATE_LABELS[state].toLowerCase()}`] : [])).join("")}
          </span>
        </span>
      </div>
      <ul
        ref={tree}
        role="tree"
        aria-label="Sketch Objects"
        aria-multiselectable
        className="min-h-0 flex-1 overflow-y-auto pb-1"
        onKeyDown={(event) => {
          // Delete reaches the window's key handler, which deletes the sketch selection.
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            event.stopPropagation();
            const rows = [...(tree.current?.querySelectorAll<HTMLElement>("[data-item]") ?? [])];
            const at = rows.findIndex((row) => row === document.activeElement);
            const next = rows[Math.max(0, Math.min(rows.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))];
            next?.focus();
            next?.click();
          }
        }}
      >
        {order === "objects" ? byObject() : byConstraint()}
      </ul>
    </section>
  );
}
