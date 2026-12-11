// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { BODY_ROW_HEIGHT, BODY_ROWS_SHOWN, bodyWindow, scrollToRow, type BodyRow } from "../app/bodyList";
import { Icon } from "./icons";
import { ROW_SHAPE } from "../theme";
import { t } from "../i18n/i18n";

interface Props {
  rows: readonly BodyRow[];
  indent: number;
  onSelect(row: BodyRow, index: number, event: MouseEvent): void;
  onToggle(row: BodyRow, index: number): void;
  onHover?(index: number | null): void;
  onMenu?(row: BodyRow, event: MouseEvent): void;
}

/**
 * The bodies of a part under its node: a box of its own that scrolls, building only the rows in sight,
 * so that a part of hundreds of bodies opens at once.
 */
export function BodyList({ rows, indent, onSelect, onToggle, onHover, onMenu }: Props) {
  const box = useRef<HTMLUListElement>(null);
  const [top, setTop] = useState(0);
  const first = rows.findIndex((row) => row.selected);
  useEffect(() => {
    const held = box.current;
    if (first < 0 || !held) return;
    const next = scrollToRow(first, held.scrollTop);
    if (next === null) return;
    held.scrollTop = next;
    setTop(next);
  }, [first]);
  const { start, end } = bodyWindow(rows.length, top);
  return (
    <ul ref={box} role="group" aria-label="Bodies" data-body-count={rows.length} onScroll={(event) => setTop(event.currentTarget.scrollTop)} onMouseLeave={() => onHover?.(null)} style={{ maxHeight: BODY_ROWS_SHOWN * BODY_ROW_HEIGHT }} className="overflow-y-auto">
      <li role="presentation" style={{ height: start * BODY_ROW_HEIGHT }} />
      {rows.slice(start, end).map((row, offset) => {
        const index = start + offset;
        return (
          <li
            key={row.name}
            role="treeitem"
            aria-selected={row.selected}
            data-body-row={row.name}
            onClick={(event) => {
              event.stopPropagation();
              onSelect(row, index, event);
            }}
            onContextMenu={(event) => {
              if (!onMenu) return;
              event.preventDefault();
              event.stopPropagation();
              onMenu(row, event);
            }}
            onMouseEnter={() => onHover?.(index)}
            style={{ height: BODY_ROW_HEIGHT, paddingLeft: indent }}
            className={`${ROW_SHAPE} flex cursor-default items-center gap-1 pr-1 text-[13px] ${row.selected ? "bg-[var(--row-selected)]" : "hover:bg-[var(--hover)]"} ${row.hidden ? "text-[var(--text-dim)]" : ""}`}
          >
            <button
              type="button"
              aria-label={`${row.hidden ? "Show" : "Hide"} ${row.label}`}
              title={row.hidden ? t("Show") : t("Hide")}
              onClick={(event) => {
                event.stopPropagation();
                onToggle(row, index);
              }}
              className="text-[var(--text-dim)] hover:text-[var(--text)]"
            >
              <Icon name={row.hidden ? "suppress" : "show"} size={13} />
            </button>
            <Icon name="body" size={13} />
            <span className="min-w-0 flex-1 truncate" title={row.label}>
              {row.label}
            </span>
          </li>
        );
      })}
      <li role="presentation" style={{ height: (rows.length - end) * BODY_ROW_HEIGHT }} />
    </ul>
  );
}

/** The expander of a node that holds bodies. */
export function BodiesExpander({ of, open, onToggle }: { of: string; open: boolean; onToggle(): void }) {
  return (
    <button
      type="button"
      aria-label={`${open ? "Collapse" : "Expand"} Bodies of ${of}`}
      aria-expanded={open}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[var(--text-dim)] hover:text-[var(--text)]"
    >
      <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true" fill="currentColor">
        <path d={open ? "M0 2 L8 2 L4 7 Z" : "M2 0 L7 4 L2 8 Z"} />
      </svg>
    </button>
  );
}
