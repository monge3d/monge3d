// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { clampWidth, draggedWidth, MIN_COLUMN_WIDTH, fittedWidth, keepWidths, storedWidths, type ColumnWidths } from "../app/columnWidths";

export interface ColumnResize {
  widths: ColumnWidths;
  /** CSS variables `--col-<id>` for the element holding the header and the rows. */
  vars: CSSProperties;
  border: (id: string) => { onPointerDown: (event: ReactPointerEvent) => void; onDoubleClick: (event: ReactMouseEvent) => void };
}

/**
 * Widths of a navigator's columns, shared by its header and its rows, kept per navigator. Cells carry
 * `data-col="<id>"` or `data-column="<id>"` so that a double click on a border fits the column to its widest cell.
 */
export function useColumnResize(navigator: string, defaults: ColumnWidths, scope: RefObject<HTMLElement | null>): ColumnResize {
  const [widths, setWidths] = useState(() => storedWidths(navigator, defaults));
  const latest = useRef(widths);
  const apply = useCallback((next: ColumnWidths) => {
    latest.current = next;
    setWidths(next);
  }, []);

  const border = (id: string) => ({
    onPointerDown: (event: ReactPointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const start = latest.current[id] ?? defaults[id] ?? MIN_COLUMN_WIDTH;
      const move = (at: PointerEvent) => apply({ ...latest.current, [id]: draggedWidth(start, at.clientX - startX) });
      const end = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        keepWidths(navigator, latest.current);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
    },
    onDoubleClick: (event: ReactMouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const cells = [...(scope.current?.querySelectorAll<HTMLElement>(`[data-col="${id}"], [data-column="${id}"]`) ?? [])];
      const natural = cells.map((cell) => {
        const before = cell.style.width;
        cell.style.width = "max-content";
        const width = cell.scrollWidth;
        cell.style.width = before;
        return width;
      });
      apply({ ...latest.current, [id]: cells.length === 0 ? (defaults[id] ?? MIN_COLUMN_WIDTH) : fittedWidth(natural) });
      keepWidths(navigator, latest.current);
    },
  });

  const vars = Object.fromEntries(Object.entries(widths).map(([id, width]) => [`--col-${id}`, `${clampWidth(width)}px`])) as CSSProperties;
  return { widths, vars, border };
}

/** The draggable border on a column's left edge; the header cell holding it is `relative`. */
export function ColumnBorder({ id, resize, label }: { id: string; resize: ColumnResize; label: string }) {
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      data-column-border={id}
      onClick={(event) => event.stopPropagation()}
      {...resize.border(id)}
      className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize hover:bg-[var(--accent)]/30"
    />
  );
}
