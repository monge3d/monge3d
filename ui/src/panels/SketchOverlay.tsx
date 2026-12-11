// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";

import * as app from "../app/controller";
import { store, useApp } from "../app/store";
import type { SketchEntity, Vec2 } from "../engine/types";
import { useViewProjection } from "../viewport/viewScene";
import { GLYPH_LAYOUT, screenPlace, ViewFollower, writePlace } from "../sketch/glyphPlacement";
import { CONSTRAINT_LABELS, glyphsOf, offersFor, type ConstraintKind } from "../sketch/constraints";
import { constraintShortcut, withShortcut } from "../sketch/keys";
import { dimensionHandles, draggedValue, formatDimension, formatNumber, isAngular, isDimension, labelOf, measure, proposedValue, shownDecimals, TYPED_DECIMALS, type DimensionHandle } from "../sketch/dimensions";
import { lengthLabel, toUnits, typedFormula } from "../app/units";
import { AXIS_PX, deletable, relaxedIn, type SketchSession } from "../sketch/editor";
import { entityOf, isHidden, originOf, type Constraint } from "../sketch/model";
import { pointAt, polylineOf } from "../sketch/geometry";
import { asConstraints, findRelations, FOUND_ID_BASE, ignoredKey, isFoundId, pertinentRelations, RELAXABLE, type FoundRelation, type FoundType } from "../sketch/relations";
import { SNAP_LABELS, type LineRelation, type SnapType } from "../sketch/snap";
import { Icon, type IconName } from "./icons";
import { MENU_CARD } from "./Dialog";
import { samePick, type PickCandidate, type PickItem } from "../sketch/picking";
import { crossingDrag } from "../sketch/boxSelect";
import type { PointerInfo } from "../viewport/ViewportScene";

/** As far as the viewport lets the pointer move before a press becomes a drag. */
const DRAG_START_PX = 4;

const SNAP_ICONS: Record<SnapType, IconName> = {
  end: "snapEnd",
  mid: "snapMid",
  control: "snapControl",
  centre: "snapCentre",
  quadrant: "snapQuadrant",
  intersection: "snapIntersection",
  existing: "snapExisting",
  tangent: "snapTangent",
  onCurve: "snapOnCurve",
};

const RELATION_ICONS: Record<LineRelation, IconName> = {
  horizontal: "horizontal",
  vertical: "vertical",
  parallel: "parallel",
  perpendicular: "perpendicular",
  collinear: "collinear",
  tangent: "tangent",
};

/** What is typed in the value box, kept while another window is consulted and the box is not drawn. */
let typing: { id: number; text: string } | null = null;

/** The value box of a dimension: its expression name, then the value to type. */
function ValueBox({ constraint, at }: { constraint: Constraint; at: Vec2 }) {
  const length = isAngular(constraint.type) ? undefined : app.context().units;
  const [text, setText] = useState(typing?.id === constraint.id ? typing.text : typeof constraint.value === "number" ? formatNumber(toUnits(constraint.value, length), TYPED_DECIMALS) : typedFormula(String(constraint.value ?? ""), length));
  useEffect(
    () => () => {
      if (!store.get().consultation) typing = null;
    },
    [],
  );
  return (
    <span style={{ left: at[0], top: at[1] }} className="pointer-events-auto absolute z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-[var(--radius-field)] border border-[var(--accent)] bg-[var(--field)] px-1 py-0.5 text-[13px] text-[var(--text)] shadow">
      {constraint.name && <span className="text-[var(--text-dim)]">{constraint.name} =</span>}
      <input
        aria-label="Dimension value"
        autoFocus
        value={text}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setText(event.target.value);
          typing = { id: constraint.id, text: event.target.value };
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          typing = null;
          app.sketchSetDimension(constraint.id, text);
        }}
        className="w-20 bg-[var(--field)] text-right outline-none"
      />
      <span className="text-xs text-[var(--text-dim)]">{isAngular(constraint.type) ? "°" : lengthLabel(length)}</span>
    </span>
  );
}

type PointerSource = { clientX: number; clientY: number; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; currentTarget: HTMLElement };

/** The pointer over an element drawn on the sketch, and every symbol, dimension text and handle stacked under it. */
function overlayAt(event: PointerSource): [PointerInfo, PickCandidate[]] {
  const bounds = (event.currentTarget.offsetParent ?? event.currentTarget).getBoundingClientRect();
  const pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top, button: 0, shift: event.shiftKey, ctrl: event.ctrlKey, alt: event.altKey };
  const tags = new Set<string>();
  for (const element of document.elementsFromPoint(event.clientX, event.clientY)) {
    const tag = element.closest<HTMLElement>("[data-pick]")?.dataset.pick;
    if (tag) tags.add(tag);
  }
  const overlay = [...tags].map((tag): PickCandidate => {
    const [kind, value, tier] = tag.split(":");
    if (kind === "found") return { item: { kind: "found", key: tag.slice("found:".length) }, tier: "annotation", d: 0 };
    return { item: { kind: "constraint", id: Number(value) }, tier: tier === "hidden" || tier === "box" ? tier : "annotation", d: 0 };
  });
  return [pointer, overlay];
}

const boxedIn = (session: SketchSession, id: number): boolean => session.boxed.some((item) => item.kind === "constraint" && item.id === id);

const isSelected = (item: PickItem) => item.kind !== "found" && (store.get().sketch?.selection.some((other) => samePick(other, item)) ?? false);

/**
 * A click on an element drawn on the sketch goes to what the selection and the step rank first under
 * the cursor: the element itself, which then does what it does, or what lies beside or under it.
 */
function clickOverlay(event: PointerSource, own: PickItem, ownAction: () => void): void {
  const winner = app.sketchOverlayClick(...overlayAt(event));
  if (!winner) return;
  if (samePick(winner, own)) return ownAction();
  if (winner.kind === "found") return app.sketchRelax(winner.key);
  if (winner.kind === "constraint") app.sketchSelect(winner, event.shiftKey && isSelected(winner));
}

/** Whether a press on an element drawn on the sketch is meant for it, rather than for what lies under it. */
const pressAims = (event: PointerSource, own: PickItem): boolean => {
  const winner = app.sketchOverlayWinner(...overlayAt(event));
  return winner !== null && samePick(winner, own);
};

const hoverHandlers = {
  onMouseEnter: (event: PointerSource) => app.sketchOverlayHover(...overlayAt(event)),
  onMouseMove: (event: PointerSource) => app.sketchOverlayHover(...overlayAt(event)),
  onMouseLeave: () => app.sketchOverlayHover(null, []),
};

/** What follows the camera between renders: the symbols and the dimension texts. */
const Follow = createContext<ViewFollower<HTMLElement> | null>(null);

function anchorRef(follower: ViewFollower<HTMLElement> | null, at: Vec2, slot: number | null) {
  return (node: HTMLElement | null) => {
    if (!node || !follower) return;
    follower.set(node, { at, slot });
    return () => follower.set(node, null);
  };
}

/** The mark of a symbol: a square for Coincident, a ring for a point on a curve or a midpoint, else the icon of its kind. */
function GlyphMark({ kind, onPoint, colour, dashed = false }: { kind: ConstraintKind; onPoint: boolean; colour: string; dashed?: boolean }) {
  if (!onPoint) return <span data-glyph-mark="icon" className="block leading-none"><Icon name={kind} size={13} /></span>;
  return <span data-glyph-mark={kind === "coincident" ? "box" : "ring"} data-dashed={dashed || undefined} className="block" style={{ borderColor: colour }} />;
}

/** A dimension's text: the proposed one becomes real when it is clicked or dragged. */
function DimensionText({ session, constraint, reference, proposed = false }: { session: SketchSession; constraint: Constraint; reference: boolean; proposed?: boolean }) {
  const drag = useRef<{ offset: Vec2; moved: boolean } | null>(null);
  const forwarded = useRef(false);
  const pass = usePassThrough();
  const view = useViewProjection();
  const { entities } = session.data;
  const label = labelOf(entities, constraint);
  const anchor = anchorRef(useContext(Follow), label, null);
  const at = view.sketchToScreen(label);
  if (!at) return null;
  const item = { kind: "constraint" as const, id: constraint.id };
  const selected = session.selection.some((other) => other.kind === "constraint" && other.id === constraint.id);
  const hovered = (session.hover?.kind === "constraint" && session.hover.id === constraint.id) || boxedIn(session, constraint.id);
  const placing = constraint.id < 0 && !proposed;
  const units = app.context().units;
  const measured = measure(entities, constraint.type, constraint.refs, constraint.sector);
  const value = proposed ? proposedValue(constraint.type, measured, units) : reference || placing || typeof constraint.value !== "number" ? measured : constraint.value;
  const relaxed = !reference && relaxedIn(session).constraints.has(constraint.id);
  const text = relaxed
    ? `≈ ${formatDimension(constraint, measured, "value", units)}`
    : formatDimension(constraint, value, reference ? "value" : session.settings.labelMode, units);
  if (session.editing === constraint.id && !view.passive) return <ValueBox constraint={constraint} at={at} />;

  const failed = session.failed.includes(constraint.id);
  const redundant = session.redundant.includes(constraint.id);
  const colour = proposed
    ? "var(--g-rubber)"
    : selected
    ? "var(--g-selection)"
    : hovered
      ? "var(--g-preselection)"
      : failed
        ? "var(--g-curveConflicting)"
        : redundant
          ? "var(--g-curveOverConstrained)"
          : relaxed
            ? "var(--g-relaxedRelation)"
            : reference
            ? "var(--g-referenceDimension)"
            : "var(--g-dimension)";
  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || session.tool !== "select") return;
    forwarded.current = !proposed && !pressAims(event, item);
    if (forwarded.current) return pass.onPointerDown(event);
    const position = app.screenToSketch(event.clientX - event.currentTarget.offsetParent!.getBoundingClientRect().left, event.clientY - event.currentTarget.offsetParent!.getBoundingClientRect().top);
    if (!position) return;
    drag.current = { offset: [label[0] - position[0], label[1] - position[1]], moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (forwarded.current) return pass.onPointerMove(event);
    if (!drag.current) return;
    const bounds = event.currentTarget.offsetParent!.getBoundingClientRect();
    const position = app.screenToSketch(event.clientX - bounds.left, event.clientY - bounds.top);
    if (!position) return;
    drag.current.moved = true;
    app.sketchMoveLabel(constraint.id, [position[0] + drag.current.offset[0], position[1] + drag.current.offset[1]]);
  };
  return (
    <button
      ref={anchor}
      type="button"
      aria-label={`${proposed ? "Proposed Dimension" : reference ? "Reference Dimension" : relaxed ? "Relaxed Dimension" : "Dimension"} ${formatNumber(isAngular(constraint.type) ? value : toUnits(value, units), shownDecimals(constraint, value))}`}
      data-measured={proposed ? measured : undefined}
      aria-pressed={selected}
      title={proposed ? t("Click or drag to create this dimension") : session.tool === "select" ? t("Double-click to edit, drag to move") : undefined}
      data-pick={proposed || placing ? undefined : `constraint:${constraint.id}`}
      style={{ left: at[0], top: at[1], color: colour, pointerEvents: placing || session.tool !== "select" ? "none" : "auto" }}
      className={`absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer whitespace-nowrap rounded-[var(--radius-button)] bg-[var(--g-sketchBackground)] px-1 text-[13px] leading-4 ${proposed ? "border border-dashed border-current italic" : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => {
        const moved = drag.current?.moved;
        drag.current = null;
        if (forwarded.current) {
          forwarded.current = false;
          if (!pass.onPointerUp(event) && event.button === 0) clickOverlay(event, item, () => undefined);
        } else if (proposed) {
          if (event.button === 0) app.sketchAcceptProposal();
        } else if (!moved && event.button === 0) clickOverlay(event, item, () => app.sketchSelect(item, event.shiftKey));
      }}
      onDoubleClick={() => (proposed ? undefined : reference ? app.sketchEditReference() : app.sketchEditDimension(constraint.id))}
      {...(proposed ? {} : hoverHandlers)}
      onContextMenu={(event) => {
        event.preventDefault();
        if (proposed) return;
        const bounds = event.currentTarget.offsetParent!.getBoundingClientRect();
        app.sketchItemMenu(item, event.clientX - bounds.left, event.clientY - bounds.top, overlayAt(event)[1]);
      }}
    >
      {reference ? `(${text})` : text}
    </button>
  );
}

/** The arrowheads of a driving dimension's new sketcher: dragging one changes the value. */
function DimensionHandles({ session, constraint }: { session: SketchSession; constraint: Constraint }) {
  const drag = useRef<{ handle: DimensionHandle; start: number; from: Vec2; moved: boolean } | null>(null);
  const forwarded = useRef(false);
  const pass = usePassThrough();
  const [dragging, setDragging] = useState(false);
  const origin = originOf(session.data);
  const [a, b] = [app.sketchToScreen(origin), app.sketchToScreen([origin[0] + 1, origin[1]])];
  if (!a || !b || typeof constraint.value !== "number") return null;
  const px = 1 / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
  const item = { kind: "constraint" as const, id: constraint.id };
  const shown = dragging || session.selection.some((other) => other.kind === "constraint" && other.id === constraint.id) || (session.hover?.kind === "constraint" && session.hover.id === constraint.id);
  const sketchAt = (event: ReactPointerEvent<HTMLElement>): Vec2 | null => {
    const bounds = event.currentTarget.offsetParent!.getBoundingClientRect();
    return app.screenToSketch(event.clientX - bounds.left, event.clientY - bounds.top);
  };
  return (
    <>
      {dimensionHandles(session.data.entities, constraint, 3 * px).map((handle, index) => {
        const at = app.sketchToScreen(handle.tip);
        if (!at) return null;
        return (
          <span
            key={index}
            role="slider"
            aria-label={`Dimension Handle ${constraint.id}.${index}`}
            aria-valuenow={constraint.value as number}
            title={t("Drag to change the value")}
            data-pick={`constraint:${constraint.id}${shown ? "" : ":hidden"}`}
            style={{ left: at[0], top: at[1], pointerEvents: "auto", cursor: shown ? "grab" : undefined }}
            className="absolute flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
            onPointerDown={(event) => {
              // A handle is drawn only with its dimension preselected: hidden, it lets what lies under it be pressed.
              forwarded.current = event.button === 0 && !pressAims(event, item);
              if (forwarded.current) return void (event.stopPropagation(), pass.onPointerDown(event));
              const from = event.button === 0 ? sketchAt(event) : null;
              if (!from) return;
              event.stopPropagation();
              drag.current = { handle, start: constraint.value as number, from, moved: false };
              setDragging(true);
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (forwarded.current) return pass.onPointerMove(event);
              const held = drag.current;
              const to = held && sketchAt(event);
              if (!held || !to) return;
              held.moved = true;
              app.sketchDragDimension(constraint.id, draggedValue(held.handle, held.start, held.from, to));
            }}
            onPointerUp={(event) => {
              if (forwarded.current) {
                forwarded.current = false;
                if (!pass.onPointerUp(event) && event.button === 0) clickOverlay(event, item, () => app.sketchSelect(item, event.shiftKey));
                return;
              }
              const moved = drag.current?.moved;
              drag.current = null;
              setDragging(false);
              if (moved) app.sketchEndDimensionDrag();
              else if (event.button === 0) app.sketchSelect(item, event.shiftKey);
            }}
            onMouseEnter={hoverHandlers.onMouseEnter}
            onMouseMove={(event) => !dragging && hoverHandlers.onMouseMove(event)}
            onMouseLeave={() => !dragging && app.sketchOverlayHover(null, [])}
          >
            {shown && <span className="block h-2 w-2 rounded-full border border-[var(--g-sketchBackground)] bg-[var(--g-preselection)]" />}
          </span>
        );
      })}
    </>
  );
}

/** The symbols of the geometric constraints, beside what they constrain. */
/**
 * A glyph drawn on a point covers it: pressing on it and moving forwards the gesture to the sketch,
 * so the point under it is dragged as if the glyph were not there; a click goes to what `rankPicks` puts first.
 */
function usePassThrough() {
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  const info = (event: ReactPointerEvent<HTMLElement>) => {
    const bounds = event.currentTarget.offsetParent!.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top, button: 0, shift: event.shiftKey, ctrl: event.ctrlKey, alt: event.altKey };
  };
  return {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      const at = info(event);
      press.current = { x: at.x, y: at.y, dragging: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const held = press.current;
      if (!held) return;
      const at = info(event);
      if (!held.dragging) {
        if (Math.hypot(at.x - held.x, at.y - held.y) < DRAG_START_PX) return;
        held.dragging = true;
        app.sketchPointer("down", { ...at, x: held.x, y: held.y, shift: false });
      }
      app.sketchPointer("move", at);
    },
    /** Whether the press was a drag, which then must not count as a click. */
    onPointerUp: (event: ReactPointerEvent<HTMLElement>): boolean => {
      const dragged = press.current?.dragging ?? false;
      press.current = null;
      if (dragged) app.sketchPointer("up", info(event));
      return dragged;
    },
  };
}

/** The found relations Monge3D shows: those of the objects selected for an edit. */
function useShownFound(session: SketchSession): { found: FoundRelation[]; ignored: FoundRelation[] } {
  const { data, selection, tool } = session;
  const all = useMemo(() => findRelations(data, session.settings.finder), [data, session.settings.finder]);
  const ids = selection.filter((item) => item.kind === "entity").map((item) => item.id);
  if (tool !== "select" || ids.length === 0) return { found: [], ignored: [] };
  const ignored = (data.ignored ?? []).map((relation) => ({ key: ignoredKey(relation), type: relation.type as FoundType, refs: relation.refs }));
  return { found: pertinentRelations(data, all, ids), ignored: pertinentRelations(data, ignored, ids) };
}

/** Renders when the session changes; the camera moves it through `Follow`. */
const Glyphs = memo(function Glyphs({ session }: { session: SketchSession }) {
  const { found, ignored } = useShownFound(session);
  const shown = relaxedIn(session);
  const glyphs = glyphsOf(session.data, session.settings.showConstraints, asConstraints([...found, ...ignored])).filter((glyph) => isFoundId(glyph.constraint) || !isHidden(session.data, glyph.constraint));
  const pass = usePassThrough();
  const dragged = useRef(false);
  const view = useViewProjection();
  const follower = useContext(Follow);
  return (
    <>
      {glyphs.map((glyph, index) => {
        const projected = view.sketchToScreen(glyph.at);
        if (!projected) return null;
        const slot = glyph.onPoint ? null : glyph.slot;
        const [left, top] = screenPlace(projected, slot, GLYPH_LAYOUT);
        const anchor = anchorRef(follower, glyph.at, slot);
        const label = CONSTRAINT_LABELS[glyph.kind].replace("Make ", "");
        const shownLabel = t(label);
        if (isFoundId(glyph.constraint) && glyph.constraint - FOUND_ID_BASE >= found.length) {
          const relation = ignored[glyph.constraint - FOUND_ID_BASE - found.length]!;
          const openMenu = (event: ReactMouseEvent<HTMLElement>) => {
            event.preventDefault();
            const bounds = event.currentTarget.offsetParent!.getBoundingClientRect();
            app.sketchIgnoredMenu(relation.key, event.clientX - bounds.left, event.clientY - bounds.top);
          };
          return (
            <button
              key={`ignored-${relation.key}-${index}`}
              type="button"
              aria-label={`Ignored ${label} relation`}
              ref={anchor}
              data-glyph=""
              data-ignored={relation.key}
              title={t("Ignored Relation: {label}", { label: shownLabel })}
              style={{ left, top, color: "var(--g-foundRelation)", pointerEvents: "auto" }}
              className="absolute flex -translate-x-1/2 -translate-y-1/2 cursor-pointer items-start"
              onClick={openMenu}
              onContextMenu={openMenu}
            >
              <GlyphMark kind={glyph.kind} onPoint={glyph.onPoint} colour="var(--g-foundRelation)" dashed />
              <span className="text-[12px] font-bold leading-none">*</span>
            </button>
          );
        }
        if (isFoundId(glyph.constraint)) {
          const relation = found[glyph.constraint - FOUND_ID_BASE]!;
          const relaxed = shown.found.has(relation.key);
          const colour = relaxed ? "var(--g-relaxedRelation)" : "var(--g-foundRelation)";
          return (
            <button
              key={`found-${relation.key}-${index}`}
              type="button"
              aria-label={`${relaxed ? "Relaxed" : "Found"} ${label} relation`}
              aria-pressed={relaxed}
              ref={anchor}
              data-glyph=""
              data-strong={relaxed || undefined}
              data-found={relation.key}
              data-pick={`found:${relation.key}`}
              title={t(relaxed ? "Found relation: {label}. Click to honour it again; MB3 to convert it to a persistent relation" : "Found relation: {label}. Click to relax it, so that the edit may break it; MB3 to convert it to a persistent relation", { label: shownLabel })}
              style={{ left, top, color: colour, pointerEvents: "auto" }}
              className="absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer"
              onClick={(event) => clickOverlay(event, { kind: "found", key: relation.key }, () => app.sketchRelax(relation.key))}
              {...hoverHandlers}
              onContextMenu={(event) => {
                event.preventDefault();
                const bounds = event.currentTarget.offsetParent!.getBoundingClientRect();
                app.sketchFoundMenu(relation.key, event.clientX - bounds.left, event.clientY - bounds.top);
              }}
            >
              <GlyphMark kind={glyph.kind} onPoint={glyph.onPoint} colour={colour} dashed />
            </button>
          );
        }
        const item = { kind: "constraint" as const, id: glyph.constraint };
        const selected = session.selection.some((other) => other.kind === "constraint" && other.id === glyph.constraint);
        const hovered = (session.hover?.kind === "constraint" && session.hover.id === glyph.constraint) || boxedIn(session, glyph.constraint);
        const relaxed = shown.constraints.has(glyph.constraint);
        // A connection's box sits on the point it joins: relaxing it goes through its menu.
        const relaxes = !glyph.onPoint && RELAXABLE.has(session.data.constraints.find((constraint) => constraint.id === glyph.constraint)?.type ?? "");
        const wrong = session.failed.includes(glyph.constraint) ? "var(--g-curveConflicting)" : session.redundant.includes(glyph.constraint) ? "var(--g-curveOverConstrained)" : null;
        const colour = selected ? "var(--g-selection)" : hovered ? "var(--g-preselection)" : (wrong ?? (relaxed ? "var(--g-relaxedRelation)" : "var(--g-constraintGlyph)"));
        return (
          <button
            key={`${glyph.constraint}-${index}`}
            ref={anchor}
            data-glyph=""
            data-strong={selected || hovered || wrong !== null || relaxed || undefined}
            type="button"
            aria-label={`${relaxed ? "Relaxed " : ""}${label} constraint`}
            aria-pressed={selected}
            data-relaxed={relaxed}
            data-pick={`constraint:${glyph.constraint}${glyph.onPoint ? ":box" : ""}`}
            title={t(relaxes ? (relaxed ? "Persistent relation: {label}. Click to select it and honour it again; Delete removes it" : "Persistent relation: {label}. Click to select it and relax it, so that the next drag may break it; Delete removes it") : glyph.onPoint ? "Persistent relation: {label}. Select it and press Delete to remove it; relax it from its right-click menu" : "Persistent relation: {label}. Select it and press Delete to remove it", { label: shownLabel })}
            style={{ left, top, color: colour, pointerEvents: session.tool === "select" ? "auto" : "none" }}
            className="absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer"
            onPointerDown={glyph.onPoint ? pass.onPointerDown : undefined}
            onPointerMove={glyph.onPoint ? pass.onPointerMove : undefined}
            onPointerUp={glyph.onPoint ? (event) => void (dragged.current = pass.onPointerUp(event)) : undefined}
            onClick={(event) => {
              if (dragged.current) return void (dragged.current = false);
              clickOverlay(event, item, () => {
                // Shift+click on any persistent symbol adds it to the selection, or takes it out.
                if (event.shiftKey) app.sketchSelect(item, selected);
                else {
                  // Selected as well as relaxed, so that Delete reaches it as the reference's Delete does.
                  app.sketchSelect(item, false);
                  if (relaxes) app.sketchRelaxConstraint(glyph.constraint);
                }
              });
            }}
            {...hoverHandlers}
            onContextMenu={(event) => {
              event.preventDefault();
              const bounds = event.currentTarget.offsetParent!.getBoundingClientRect();
              app.sketchItemMenu(item, event.clientX - bounds.left, event.clientY - bounds.top, overlayAt(event)[1]);
            }}
          >
            <GlyphMark kind={glyph.kind} onPoint={glyph.onPoint} colour={colour} />
          </button>
        );
      })}
    </>
  );
});

/** The toolbar Monge3D shows beside a selection: only the constraints these objects can receive. */
function ShortcutToolbar({ session }: { session: SketchSession }) {
  const at = useApp("shortcutAt");
  const view = useViewProjection();
  const bar = useRef<HTMLDivElement>(null);
  // Kept inside the graphics window, whose right edge would cut the last icons of a selection near it.
  useLayoutEffect(() => {
    const element = bar.current;
    const window = element?.offsetParent;
    if (!element || !(window instanceof HTMLElement)) return;
    const most = window.clientWidth - element.offsetWidth - 4;
    if (element.offsetLeft > most) element.style.left = `${Math.max(4, most)}px`;
  });
  const ids = session.selection.filter((item) => item.kind === "entity").map((item) => item.id);
  if (!at || session.tool !== "select" || ids.length === 0 || session.box) return null;
  // Above the selection's screen box, clear of the symbols drawn beside its curves, which a click may be meant for; below it when there is no room above.
  const ys = ids.flatMap((id) => {
    const entity = entityOf(session.data, id);
    const points = !entity ? [] : entity.type === "point" ? [pointAt(session.data.entities, id)] : polylineOf(session.data.entities, entity, session.data.constraints);
    return points.flatMap((point) => view.sketchToScreen(point)?.[1] ?? []);
  });
  const clear = 28;
  const height = 34;
  const above = ys.length > 0 ? Math.min(...ys) - clear - height : at.y - 48;
  const top = above >= 4 ? above : ys.length > 0 ? Math.max(...ys) + clear : 4;
  const offers = offersFor(session.data, ids);
  const button = "rounded-[var(--radius-button)] p-1 enabled:hover:bg-[var(--hover)] disabled:text-[var(--text-dim)] disabled:opacity-45";
  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label="Shortcut toolbar"
      style={{ left: at.x + 16, top }}
      className={`pointer-events-auto absolute z-10 flex items-center gap-0.5 px-1 py-0.5 ${MENU_CARD}`}
    >
      {offers.map((offer) => (
        <button
          key={offer.kind}
          type="button"
          aria-label={CONSTRAINT_LABELS[offer.kind]}
          title={offer.exists ? t("{label}: already applied", { label: t(CONSTRAINT_LABELS[offer.kind]) }) : withShortcut(t(CONSTRAINT_LABELS[offer.kind]), constraintShortcut(offer.kind))}
          disabled={offer.exists}
          onClick={() => app.sketchConstrain(offer.kind as ConstraintKind)}
          className={button}
        >
          <Icon name={offer.kind} size={18} />
        </button>
      ))}
      {offers.length > 0 && <span className="mx-0.5 h-5 w-px bg-[var(--border)]" />}
      <button type="button" aria-label="Convert To/From Reference" title={t("Convert To/From Reference")} onClick={() => app.sketchToggleReference()} className={button}>
        <Icon name="reference" size={18} />
      </button>
      {deletable(session.data, session.selection) && (
        <button type="button" aria-label="Delete" title={t("Delete")} onClick={() => app.sketchDelete()} className={button}>
          <Icon name="delete" size={18} />
        </button>
      )}
    </div>
  );
}

/**
 * What is shown over the sketch being edited and is not geometry: the texts of the dimensions,
 * the symbols of the constraints, the labels of the axes, the snap point about to be used, the
 * on-screen input boxes and the shortcut toolbar of the selection.
 */
export function SketchOverlay() {
  const session = useApp("sketch");
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const view = useViewProjection();
  // Positions are projections: they follow the camera, which React knows nothing about.
  const active = session !== null;
  useEffect(() => view.onViewChange(redraw), [active]);
  const [follower] = useState(() => new ViewFollower<HTMLElement>());
  // Written at each change of view, before the next frame is drawn: a render of the overlay may come only after the motion.
  useEffect(() => view.onViewChange(() => follower.place(view.sketchToScreen, writePlace)), [active]);
  if (!session) return null;
  const { passive, sketchToScreen } = view;

  const { data } = session;
  const origin = originOf(data);
  const axisTip = (direction: Vec2): Vec2 | null => {
    const [from, to] = [sketchToScreen(origin), sketchToScreen([origin[0] + direction[0], origin[1] + direction[1]])];
    if (!from || !to) return null;
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
    return [from[0] + ((to[0] - from[0]) / length) * (AXIS_PX + 12), from[1] + ((to[1] - from[1]) / length) * (AXIS_PX + 12)];
  };
  const [xTip, yTip] = [axisTip([1, 0]), axisTip([0, 1])];
  // A view that is not the Work View shows what the sketch holds, not what the pointer is doing in the Work View.
  const snapAt = passive ? null : session.snap && sketchToScreen(session.snap.at);
  const relationAt = passive ? null : session.relation && sketchToScreen(session.relation.at);
  const equalAt = passive ? null : session.equal && sketchToScreen(session.equal.at);
  const inputAt = passive ? null : session.input && sketchToScreen(session.input.at);
  const box = passive ? null : session.box && [sketchToScreen(session.box[0]), sketchToScreen(session.box[1])];

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-label="Sketch annotations" data-sketch-annotations="" data-sketch-geometry={passive ? undefined : geometryProbe(session.data.entities)}>
      {xTip && <span style={{ left: xTip[0], top: xTip[1], color: "var(--g-axisX)" }} className="absolute -translate-x-1/2 -translate-y-1/2 text-xs font-semibold">{t("XC")}</span>}
      {yTip && <span style={{ left: yTip[0], top: yTip[1], color: "var(--g-axisY)" }} className="absolute -translate-x-1/2 -translate-y-1/2 text-xs font-semibold">{t("YC")}</span>}
      <Follow.Provider value={follower}>
        <Glyphs session={session} />
        {data.constraints.filter((constraint) => isDimension(constraint) && !isHidden(data, constraint.id)).map((constraint) => (
          <DimensionText key={constraint.id} session={session} constraint={constraint} reference={false} />
        ))}
      {!passive &&
        session.tool === "select" &&
        session.editing === null &&
        data.constraints.filter((constraint) => isDimension(constraint) && !isHidden(data, constraint.id)).map((constraint) => <DimensionHandles key={`handles-${constraint.id}`} session={session} constraint={constraint} />)}
        {data.references.filter((constraint) => !isHidden(data, constraint.id)).map((constraint) => (
          <DimensionText key={constraint.id} session={session} constraint={constraint} reference />
        ))}
      </Follow.Provider>
      {session.placing && <DimensionText session={session} constraint={session.placing} reference={session.options.dimensionReference} />}
      {session.proposed && <DimensionText key="proposed" session={session} constraint={session.proposed} reference={false} proposed />}
      {box?.[0] && box[1] && (
        <span
          aria-label={crossingDrag(box[0], box[1]) ? "Crossing selection rectangle" : "Selection rectangle"}
          style={{ left: Math.min(box[0][0], box[1][0]), top: Math.min(box[0][1], box[1][1]), width: Math.abs(box[1][0] - box[0][0]), height: Math.abs(box[1][1] - box[0][1]) }}
          className={`absolute border border-[var(--text)] ${crossingDrag(box[0], box[1]) ? "border-dashed" : "border-solid"} bg-white/10`}
        />
      )}
      {equalAt && session.equal && (
        <span role="status" aria-label={`Inferred: ${session.equal.type === "equal" ? "equal length" : "equal radius"}`} style={{ left: equalAt[0] + 14, top: equalAt[1] + 14, color: "var(--g-constraintGlyph)" }} className="absolute -translate-x-1/2 -translate-y-1/2">
          <Icon name={session.equal.type === "equal" ? "equalLength" : "equalRadius"} size={15} />
        </span>
      )}
      {relationAt && session.relation && (
        <span role="status" aria-label={`Inferred: ${session.relation.type}`} style={{ left: relationAt[0] + 14, top: relationAt[1] - 14, color: "var(--g-constraintGlyph)" }} className="absolute -translate-x-1/2 -translate-y-1/2">
          <Icon name={RELATION_ICONS[session.relation.type]} size={15} />
        </span>
      )}
      {snapAt && session.snap && (
        <span role="status" aria-label={`Snap: ${SNAP_LABELS[session.snap.type]}`} style={{ left: snapAt[0] + 16, top: snapAt[1] + 16, color: "var(--g-snapGlyph)" }} className="absolute rounded-[var(--radius-field)] bg-[var(--field)]/80 p-0.5">
          <Icon name={SNAP_ICONS[session.snap.type]} size={16} />
        </span>
      )}
      {inputAt && session.input && (
        <div aria-label="On-screen input" style={{ left: `min(${inputAt[0] + 22}px, calc(100% - 10.5rem))`, top: `min(${inputAt[1] + 36}px, calc(100% - ${1.5 * session.input.fields.length + 0.5}rem))` }} className="absolute flex flex-col gap-0.5 text-xs text-[var(--text)]">
          {session.input.fields.map((field, index) => (
            <span key={field.label} className="flex items-center gap-1">
              <span className="w-20 rounded-[var(--radius-field)] bg-[var(--field)]/70 px-1 text-right">{t(field.label)}</span>
              <span
                role="textbox"
                aria-label={field.label}
                aria-readonly={!field.locked}
                data-active={index === session.input!.active}
                className={`w-16 rounded-[var(--radius-field)] border px-1 text-right ${index === session.input!.active ? "border-[var(--accent)] bg-[var(--field)]" : "border-[var(--border)] bg-[var(--field)]/80"} ${field.locked ? "font-semibold" : ""}`}
              >
                {field.text || " "}
              </span>
            </span>
          ))}
        </div>
      )}
      {!passive && <ShortcutToolbar session={session} />}
    </div>
  );
}

/** The points, lines and circles of the sketch, for automation to read what a change moved; never shown. */
function geometryProbe(entities: readonly SketchEntity[]): string {
  const round = (value: number | undefined) => Number((value ?? 0).toFixed(4));
  const probe: { points: Record<number, number[]>; lines: Record<number, number[]>; rounds: Record<number, number[]> } = { points: {}, lines: {}, rounds: {} };
  for (const entity of entities) {
    if (entity.type === "point") probe.points[entity.id] = [round(entity.x), round(entity.y)];
    else if (entity.type === "line") probe.lines[entity.id] = [entity.p1!, entity.p2!];
    else if (entity.type === "circle" || entity.type === "arc") probe.rounds[entity.id] = [entity.center!, round(entity.radius), ...(entity.type === "arc" ? [entity.p1!, entity.p2!] : [])];
  }
  return JSON.stringify(probe);
}
