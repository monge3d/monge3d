// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useContext, useEffect, useReducer, useState, type ReactNode } from "react";

import * as assembly from "../app/assembly";
import * as app from "../app/controller";
import { symbolPlace, type ConstraintSymbol, type FreedomMarks, type SymbolTone } from "../app/constraintSymbols";
import { store, useApp } from "../app/store";
import type { Vec2, Vec3 } from "../engine/types";
import { ScreenFollower, type PlaceWriter } from "../viewport/screenFollower";
import { useViewProjection, ViewScene } from "../viewport/viewScene";

const FREEDOM = "#e0301e";
const ICON = 12;

/** The colours of the theme for each status: the sketch's constraint colour when solved, its over-constrained red when failing. */
const SYMBOL_TONES: Record<SymbolTone, string> = { solved: "var(--g-constraintGlyph)", redundant: "#d08a00", conflicting: "var(--g-curveOverConstrained)", inactive: "var(--g-referenceCurve)" };

/** Thin strokes on a 24 grid, drawn at `ICON` pixels; letters where the type has no shape of its own. */
const MARKS: Record<string, string> = {
  T: "M4 4h16M12 4v16",
  A: "M4 20 12 4l8 16M7 14h10",
  AL: "M2 20 7.5 4 13 20M4.2 14h6.6M16 4v16h6",
  Fit: "M2 20V4h7M2 12h6M12 10v10M12 5v.5M17 5v15h4M15 10h6",
  B: "M6 12V4h7a4 4 0 0 1 0 8H6v8h8a4 4 0 0 0 0-8",
  D: "M3 5v14M21 5v14M4 12h16M7.5 9 4.5 12l3 3M16.5 9l3 3-3 3",
  F: "M12 3v10M3 13h18M4 20l4-7M10 20l4-7M16 20l4-7",
  "∥": "M4 20 12 4M12 20 20 4",
  "⊥": "M3 20h18M12 20V4",
  "∠": "M3 20h18M3 20 17 4M12 20A9 9 0 0 0 9 13.3",
};

function Mark({ glyph }: { glyph: string }) {
  const scale = ICON / 24;
  if (glyph === "◎")
    return (
      <g transform={`translate(${-ICON / 2} ${-ICON / 2}) scale(${scale})`} data-mark="◎">
        <circle cx={12} cy={12} r={9} vectorEffect="non-scaling-stroke" />
        <circle cx={12} cy={12} r={4} vectorEffect="non-scaling-stroke" />
      </g>
    );
  const path = MARKS[glyph];
  if (!path)
    return (
      <text data-mark={glyph} fill="currentColor" stroke="none" fontSize={10} textAnchor="middle" dominantBaseline="central">
        {glyph}
      </text>
    );
  return <path data-mark={glyph} transform={`translate(${-ICON / 2} ${-ICON / 2}) scale(${scale})`} d={path} vectorEffect="non-scaling-stroke" />;
}

function head(from: Vec2, to: Vec2, size = 8): string {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const n = Math.hypot(dx, dy) || 1;
  const [ux, uy] = [dx / n, dy / n];
  return `${to[0]},${to[1]} ${to[0] - ux * size - uy * size * 0.5},${to[1] - uy * size + ux * size * 0.5} ${to[0] - ux * size + uy * size * 0.5},${to[1] - uy * size - ux * size * 0.5}`;
}

const hide = (element: Element, hidden: boolean) => (hidden ? element.setAttribute("visibility", "hidden") : element.removeAttribute("visibility"));

/** A symbol at the mean of its objects, a dashed leader to each. */
const placeSymbol =
  (symbol: ConstraintSymbol): PlaceWriter<SVGGElement> =>
  (node, [centre, ...ends]) => {
    hide(node, !centre);
    if (!centre) return;
    const [x, y] = symbolPlace(centre, symbol.slot, symbol.group);
    node.querySelector("[data-mark-at]")?.setAttribute("transform", `translate(${x} ${y})`);
    node.querySelectorAll("[data-leader]").forEach((line, k) => {
      const end = ends[k];
      hide(line, !end);
      if (!end) return;
      line.setAttribute("x1", `${x}`);
      line.setAttribute("y1", `${y}`);
      line.setAttribute("x2", `${end[0]}`);
      line.setAttribute("y2", `${end[1]}`);
    });
  };

/** Show Degrees of Freedom: a double arrow for each translation, an arc with its head for each rotation. */
const placeFreedoms =
  (marks: FreedomMarks): PlaceWriter<SVGGElement> =>
  (node, screens) => {
    const at = (k: number): Vec2 => screens[k] ?? [0, 0];
    node.querySelectorAll("[data-translation]").forEach((mark, k) => {
      const [p, q] = [at(2 * k), at(2 * k + 1)];
      const short = Math.hypot(q[0] - p[0], q[1] - p[1]) < 4;
      const [dot, line, one, two] = [...mark.children];
      hide(dot!, !short);
      for (const each of [line!, one!, two!]) hide(each, short);
      dot!.setAttribute("cx", `${p[0]}`);
      dot!.setAttribute("cy", `${p[1]}`);
      line!.setAttribute("x1", `${p[0]}`);
      line!.setAttribute("y1", `${p[1]}`);
      line!.setAttribute("x2", `${q[0]}`);
      line!.setAttribute("y2", `${q[1]}`);
      one!.setAttribute("points", head(p, q));
      two!.setAttribute("points", head(q, p));
    });
    let base = marks.translations.length * 2;
    node.querySelectorAll("[data-rotation]").forEach((mark, k) => {
      const count = marks.rotations[k]!.length;
      const points = Array.from({ length: count }, (_, i) => at(base + i));
      base += count;
      const [arc, tip] = [...mark.children];
      arc!.setAttribute("points", points.map((p) => p.join(",")).join(" "));
      tip!.setAttribute("points", head(points[count - 2]!, points[count - 1]!));
    });
  };

function Followed({ follower, points, write, children }: { follower: ScreenFollower<SVGGElement>; points: readonly Vec3[]; write: PlaceWriter<SVGGElement>; children: (ref: (node: SVGGElement | null) => () => void) => ReactNode }) {
  return children((node) => {
    if (node) follower.follow(node, points, write);
    return () => node && follower.forget(node);
  });
}

function ConstraintMark({ symbol, selected, follower }: { symbol: ConstraintSymbol; selected: boolean; follower: ScreenFollower<SVGGElement> }) {
  const strong = selected || symbol.tone === "conflicting" || symbol.tone === "redundant";
  return (
    <Followed follower={follower} points={[symbol.at, ...(symbol.ends.length > 1 ? symbol.ends : [])]} write={placeSymbol(symbol)}>
      {(ref) => (
        <g ref={ref} data-constraint-symbol={symbol.id} data-tone={symbol.tone} data-selected={selected ? "true" : undefined} data-strong={strong || undefined} style={{ ["--symbol-tone" as string]: SYMBOL_TONES[symbol.tone] }}>
          {symbol.ends.length > 1 && symbol.ends.map((_, k) => <line key={k} data-leader="" stroke="currentColor" strokeWidth={1} strokeDasharray="2 3" />)}
          <g
            data-mark-at=""
            className="pointer-events-auto cursor-pointer"
            role="button"
            aria-label={`Constraint symbol ${assembly.constraintLabel(symbol.id)}`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              assembly.selectConstraint(symbol.id);
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              assembly.editConstraint(symbol.id);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const main = document.querySelector("main")!.getBoundingClientRect();
              assembly.selectConstraint(symbol.id);
              store.set({ menu: { x: event.clientX - main.left, y: event.clientY - main.top, items: assembly.constraintMenu(symbol.id) } });
            }}
          >
            <title>{assembly.constraintLabel(symbol.id)}</title>
            <rect x={-8} y={-8} width={16} height={16} fill="transparent" stroke="none" pointerEvents="all" />
            <g fill="none" stroke="var(--symbol-halo)" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" data-halo="">
              <Mark glyph={symbol.glyph} />
            </g>
            <g fill="none" stroke="currentColor" strokeWidth={strong ? 1.5 : 1.25} strokeLinecap="round" strokeLinejoin="round">
              <Mark glyph={symbol.glyph} />
            </g>
          </g>
        </g>
      )}
    </Followed>
  );
}

function Freedoms({ marks, follower }: { marks: FreedomMarks; follower: ScreenFollower<SVGGElement> }) {
  const points = [...marks.translations.flat(), ...marks.rotations.flat()];
  return (
    <Followed follower={follower} points={points} write={placeFreedoms(marks)}>
      {(ref) => (
        <g ref={ref} data-freedoms={`${marks.translations.length},${marks.rotations.length}`} stroke={FREEDOM} fill={FREEDOM} strokeWidth={2}>
          {marks.translations.map((_, k) => (
            <g key={k} data-translation="">
              <circle r={4} />
              <line />
              <polygon stroke="none" />
              <polygon stroke="none" />
            </g>
          ))}
          {marks.rotations.map((_, k) => (
            <g key={`r${k}`} data-rotation="">
              <polyline fill="none" />
              <polygon stroke="none" />
            </g>
          ))}
        </g>
      )}
    </Followed>
  );
}

/**
 * Constraint symbols and Show Degrees of Freedom, written over the graphics window. They render when
 * the assembly or the drawing of its components changes; the camera moves them through a `ScreenFollower`.
 */
export function ConstraintSymbols() {
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const view = useViewProjection();
  const scene = useContext(ViewScene);
  const [follower] = useState(() => new ScreenFollower<SVGGElement>((at) => (scene ? app.projectPoint(at, scene) : app.projectPoint(at))));
  // The graphics window may be attached, or replaced, after this mounts: a listener on none would leave the symbols where the last render put them.
  useEffect(() => {
    const listen = () => view.onViewChange(() => follower.place());
    let off = listen();
    const detach = app.onViewportAttached(() => {
      off();
      off = listen();
      follower.place();
    });
    return () => {
      detach();
      off();
    };
  }, []);
  useEffect(() => assembly.onComponentsDrawn(redraw), []);
  useApp("assembly");
  useApp("hiddenConstraints");
  useApp("constraintsInGraphics");
  useApp("freedomsShown");
  useApp("explodedView");
  const selected = useApp("selectedConstraint");
  const symbols = assembly.constraintSymbolsNow();
  const freedoms = assembly.freedomMarksNow();
  if (symbols.length === 0 && freedoms.length === 0) return null;
  return (
    <svg aria-label="Constraint symbols" className="pointer-events-none absolute inset-0 h-full w-full overflow-hidden">
      {freedoms.map((marks, index) => (
        <Freedoms key={`dof${index}`} marks={marks} follower={follower} />
      ))}
      {symbols.map((symbol) => (
        <ConstraintMark key={symbol.id} symbol={symbol} selected={selected === symbol.id} follower={follower} />
      ))}
    </svg>
  );
}
