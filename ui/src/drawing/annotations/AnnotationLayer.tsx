// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createElement, useContext } from "react";

import type { LaidAnnotation, Vec2 } from "../../engine/types";
import { frameElement, SheetPixel } from "../sheet";
import { isHatchKind, movable } from "./annotation";

/** How far around its items an annotation takes the cursor, in sheet millimetres. */
const HIT_MARGIN = 1;

/** One annotation drawn from the items the engine laid out for it, the same the exports write, with a box that takes the cursor. */
export function Annotation({ laid, height, colour, shift, shiftTextOnly = false, interactive, plain = false }: { laid: LaidAnnotation; height: number; colour: string; shift?: Vec2; shiftTextOnly?: boolean; interactive: boolean; plain?: boolean }) {
  const [x0, y0, x1, y1] = laid.box;
  const hatch = isHatchKind(laid.kind);
  const mmPerPixel = useContext(SheetPixel);
  // A hole table's origin and labels stand in the view: a drag of the table leaves them where they are.
  const moved = laid.items.length - Math.min(laid.viewItems ?? 0, laid.items.length);
  const translate = shift ? `translate(${shift[0]} ${-shift[1]})` : undefined;
  // Drawn at the position the engine laid out: what the cursor still went past moves the text and the frames, never a leader or an arrow, whose tip stays on its edge.
  const wholeShift = shiftTextOnly ? undefined : translate;
  const follows = (item: LaidAnnotation["items"][number]) => item.kind === "text" || item.kind === "arc" || item.kind === "ellipse" || ((item.kind === "line" || item.kind === "polyline") && item.closed);
  return (
    <g
      data-annotation={laid.id}
      data-annotation-kind={laid.kind}
      data-state={laid.state}
      data-movable={movable(laid) ? "" : undefined}
      fill="none"
      stroke={colour}
      color={colour}
      strokeLinecap="round"
      fontFamily="osifont, sans-serif"
      className={interactive && movable(laid) ? "cursor-move" : undefined}
    >
      <g transform={wholeShift}>
        {laid.items.slice(0, moved).map((item, index) => {
          const { tag, attrs, text } = frameElement(item, height, plain, mmPerPixel);
          return createElement(tag, { key: index, ...attrs, ...(shiftTextOnly && follows(item) ? { transform: [translate, (attrs as { transform?: string }).transform].filter(Boolean).join(" ") } : {}), "data-item": item.kind }, text);
        })}
        {interactive && !hatch && <rect data-hit transform={shiftTextOnly ? translate : undefined} x={x0 - HIT_MARGIN} y={height - y1 - HIT_MARGIN} width={x1 - x0 + 2 * HIT_MARGIN} height={y1 - y0 + 2 * HIT_MARGIN} fill="transparent" stroke="none" pointerEvents="all" />}
      </g>
      {moved < laid.items.length && (
        // The cursor goes through them to the view: a click on a label or its leader picks the curve under it, never the table.
        <g data-in-view pointerEvents="none">
          {laid.items.slice(moved).map((item, index) => {
            const { tag, attrs, text } = frameElement(item, height, plain, mmPerPixel);
            return createElement(tag, { key: index, ...attrs, "data-item": item.kind }, text);
          })}
        </g>
      )}
      {/* A hatch takes the cursor on its lines only, widened, so that the curves under it stay pickable. */}
      {interactive &&
        hatch &&
        laid.items.map((item, index) => {
          if (item.kind !== "line" && item.kind !== "fill") return null;
          const { tag, attrs } = frameElement(item, height, false, mmPerPixel);
          const hit = item.kind === "line" ? { stroke: "transparent", strokeWidth: Math.max(1.2, 4 * mmPerPixel), pointerEvents: "stroke" } : { fill: "transparent", stroke: "none", pointerEvents: "fill" };
          return createElement(tag, { key: `hit${index}`, ...attrs, ...hit, "data-hit": "", transform: translate });
        })}
    </g>
  );
}

export const annotationUnder = (target: EventTarget | null): number | null => {
  const found = (target as Element | null)?.closest?.("[data-annotation]");
  const id = found?.getAttribute("data-annotation");
  return id ? Number(id) : null;
};
