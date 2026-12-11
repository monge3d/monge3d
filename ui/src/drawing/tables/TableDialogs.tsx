// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Fragment, useState } from "react";
import { store } from "../../app/store";
import type { BalloonShape, BalloonStackDirection, LaidPart, PartsListColumn, PartsListScope, Revision, TableContent } from "../../engine/types";
import { Block, Check, Choice, Field, INPUT, NumberInput } from "../../panels/Dialog";
import { useDrawingUi } from "../drawing";
import type { AnnotationCommand } from "../annotations/annotation";
import { setAnnotationFields, setBalloonStacking } from "../annotations/commands";
import { addRevision, defineTitleBlock } from "./commands";
import type { PartsListSort } from "./tables";
import { cellAt, columnName, defaultColumns, editRevision, mergeCells, moveColumn, newTable, PARTS_COLUMNS, removeColumn, resizeTable, SCOPES, setCellText, unmergeCell } from "./tables";
import { t } from "../../i18n/i18n";

const HINT = "px-1.5 text-[12px] text-[var(--text-dim)]";
const CELL = `${INPUT} w-full min-w-0`;

/** The rows a parts list shows now, as the engine laid it out last. */
function useLaidParts(id: number | null): LaidPart[] {
  const lists = useDrawingUi("annotations");
  for (const list of Object.values(lists)) {
    const found = list.annotations.find((each) => each.id === id);
    if (found?.parts) return found.parts;
  }
  return [];
}

/** Parts List dialog reduced to what the engine does: its Scope, and the Description cells typed by part. */
export function PartsListBlock({ command }: { command: AnnotationCommand }) {
  const parts = useLaidParts(command.id);
  const descriptions = command.fields.descriptions ?? {};
  return (
    <>
      <Block title="Contents">
        <Field label="Scope">
          <Choice label="Scope" value={command.fields.scope ?? "allLevels"} options={SCOPES} onChange={(scope: PartsListScope) => setAnnotationFields({ scope })} />
        </Field>
      </Block>
      <ColumnsBlock command={command} parts={parts} />
      <Block title="Description">
        {parts.length === 0 && <p className={HINT}>{t("The list has no row.")}</p>}
        {parts.map((row) => (
          <Field key={row.part} label={`${row.item}  ${row.name}`}>
            <input
              aria-label={`Description of ${row.name}`}
              data-description={row.item}
              value={descriptions[row.part] ?? row.description}
              onChange={(event) => setAnnotationFields({ descriptions: { ...descriptions, [row.part]: event.target.value } })}
              className={`${INPUT} w-36`}
            />
          </Field>
        ))}
      </Block>
    </>
  );
}

/** The rows of a revision table, edited in place; Add Revision gives the next letter and today's date. */
export function RevisionTableBlock({ command }: { command: AnnotationCommand }) {
  const rows = command.fields.revisions ?? [];
  const set = (index: number, key: keyof Revision, value: string) => setAnnotationFields({ revisions: editRevision(rows, index, key, value) });
  return (
    <Block title="Revisions">
      {rows.length === 0 && <p className={HINT}>{t("No revision yet.")}</p>}
      {rows.length > 0 && (
        <div className="grid grid-cols-[2.5rem_1fr_5.5rem_3.5rem] gap-1 px-1.5 text-[12px]" data-revision-rows={rows.length}>
          <span>{t("Rev")}</span>
          <span>{t("Description")}</span>
          <span>{t("Date")}</span>
          <span>{t("Approved")}</span>
          {rows.map((row, index) => (
            <Row key={index} row={row} index={index} set={set} />
          ))}
        </div>
      )}
      <div className="px-1.5 pt-1">
        <button type="button" className="h-6 rounded-[var(--radius-button)] border border-[var(--border)] px-2 text-[12px] hover:bg-[var(--hover)]" onClick={() => addRevision()}>
          {t("Add Revision")}
        </button>
      </div>
    </Block>
  );
}

function Row({ row, index, set }: { row: Revision; index: number; set: (index: number, key: keyof Revision, value: string) => void }) {
  return (
    <>
      <input aria-label={`Revision ${index + 1}`} value={row.rev} onChange={(event) => set(index, "rev", event.target.value)} className={CELL} />
      <input aria-label={`Description of revision ${index + 1}`} value={row.description} onChange={(event) => set(index, "description", event.target.value)} className={CELL} />
      <input aria-label={`Date of revision ${index + 1}`} value={row.date} onChange={(event) => set(index, "date", event.target.value)} className={CELL} />
      <input aria-label={`Approval of revision ${index + 1}`} value={row.approved} onChange={(event) => set(index, "approved", event.target.value)} className={CELL} />
    </>
  );
}

export function BalloonHint({ command }: { command: AnnotationCommand }) {
  return (
    <>
      <Block title="Origin">
        <p className={HINT}>{command.id !== null ? t("Drag to move") : command.stacking ? t("Select Balloon") : t("Select Object")}</p>
        {command.id === null && <Check label="Stack" checked={command.stacking === true} onChange={setBalloonStacking} />}
      </Block>
      <Block title="Settings">
        <Choice label="Shape" value={command.fields.shape ?? "circle"} options={BALLOON_SHAPES} onChange={(shape: BalloonShape) => setAnnotationFields({ shape })} />
        <Choice label="Stack Direction" value={command.fields.stackDirection ?? "right"} options={STACK_DIRECTIONS} onChange={(stackDirection: BalloonStackDirection) => setAnnotationFields({ stackDirection })} />
        <NumberInput label="Stack Spacing" value={command.fields.stackSpacing === undefined ? "0" : String(command.fields.stackSpacing)} onChange={(value) => setAnnotationFields({ stackSpacing: spacingOf(value) })} />
      </Block>
    </>
  );
}

const SMALL = "h-6 rounded-[var(--radius-button)] border border-[var(--border)] px-1.5 text-[12px] hover:bg-[var(--hover)] disabled:opacity-40";

/** Columns of a parts list: in their order, moved, taken away, one of ISO 7573 added back or one of the user's, typed by part. */
function ColumnsBlock({ command, parts }: { command: AnnotationCommand; parts: LaidPart[] }) {
  const columns = command.fields.columns ?? defaultColumns();
  const sort = command.fields.sort;
  const missing = PARTS_COLUMNS.filter(([key]) => !columns.some((column) => column.key === key));
  const set = (next: { columns: PartsListColumn[]; sort?: PartsListSort }) => setAnnotationFields({ columns: next.columns, sort: next.sort });
  const retitle = (index: number, title: string) => set({ columns: columns.map((column, at) => (at === index ? ({ ...column, title } as PartsListColumn) : column)), sort });
  return (
    <Block title="Columns">
      <div className="grid grid-cols-[1fr_auto] gap-1 px-1.5" data-parts-columns={columns.length}>
        {columns.map((column, index) => (
          <Fragment key={index}>
            <input aria-label={`Title of column ${index + 1}`} value={column.title ?? ""} placeholder={columnName(column)} onChange={(event) => retitle(index, event.target.value)} className={CELL} />
            <span className="flex gap-0.5">
              <button type="button" aria-label={`Move column ${index + 1} up`} className={SMALL} disabled={index === 0} onClick={() => set(moveColumn(columns, sort, index, -1))}>
                ↑
              </button>
              <button type="button" aria-label={`Move column ${index + 1} down`} className={SMALL} disabled={index === columns.length - 1} onClick={() => set(moveColumn(columns, sort, index, 1))}>
                ↓
              </button>
              <button type="button" aria-label={`Remove column ${index + 1}`} className={SMALL} disabled={columns.length === 1} onClick={() => set(removeColumn(columns, sort, index))}>
                ✕
              </button>
            </span>
          </Fragment>
        ))}
      </div>
      <div className="flex flex-wrap gap-1 px-1.5 pt-1">
        {missing.map(([key, name]) => (
          <button key={key} type="button" className={SMALL} onClick={() => set({ columns: [...columns, { key }], sort })}>
            {t("Add")} {name}
          </button>
        ))}
        <button type="button" className={SMALL} onClick={() => set({ columns: [...columns, { title: `COLUMN ${columns.length + 1}` }], sort })}>
          {t("Add User Column")}
        </button>
      </div>
      {columns.map((column, index) =>
        column.key === undefined ? (
          <div key={`values-${index}`} className="px-1.5 pt-1">
            <p className={HINT}>{column.title}{t(", by part")}</p>
            {parts.map((row) => (
              <Field key={row.part} label={`${row.item}  ${row.name}`}>
                <input
                  aria-label={`${column.title} of ${row.name}`}
                  value={column.values?.[row.part] ?? ""}
                  onChange={(event) => {
                    const values = { ...(column.values ?? {}), [row.part]: event.target.value };
                    if (event.target.value === "") delete values[row.part];
                    set({ columns: columns.map((each, at) => (at === index ? { ...column, values } : each)), sort });
                  }}
                  className={`${INPUT} w-36`}
                />
              </Field>
            ))}
          </div>
        ) : null,
      )}
      <Field label="Sort By">
        <Choice
          label="Sort By"
          value={sort ? String(sort.column) : ""}
          options={[["", "Item order"], ...columns.map((column, index): [string, string] => [String(index), columnName(column)])]}
          onChange={(value: string) => setAnnotationFields({ sort: value === "" ? undefined : { column: Number(value), ...(sort?.descending ? { descending: true } : {}) } })}
        />
      </Field>
      {sort && (
        <Field label="Descending">
          <input type="checkbox" aria-label="Descending" checked={sort.descending === true} onChange={(event) => setAnnotationFields({ sort: { column: sort.column, ...(event.target.checked ? { descending: true } : {}) } })} />
        </Field>
      )}
    </Block>
  );
}

const STACK_DIRECTIONS: [BalloonStackDirection, string][] = [
  ["right", "Right"],
  ["left", "Left"],
  ["up", "Above"],
  ["down", "Below"],
];

const spacingOf = (typed: string): number | undefined => {
  const value = Number(typed.trim());
  return typed.trim() !== "" && Number.isFinite(value) && value >= 0 ? value : undefined;
};

export const BALLOON_SHAPES: [BalloonShape, string][] = [
  ["circle", "Circle"],
  ["dividedCircle", "Divided Circle"],
  ["square", "Square"],
  ["hexagon", "Hexagon"],
  ["triangle", "Triangle"],
];

/** A tabular note: its size, its cells typed in place, a block of cells merged or split. */
export function TabularNoteBlock({ command }: { command: AnnotationCommand }) {
  const table = command.fields.table ?? newTable();
  const [anchor, setAnchor] = useState<[number, number] | null>(null);
  const [corner, setCorner] = useState<[number, number] | null>(null);
  const [name, setName] = useState("");
  const set = (next: TableContent) => setAnnotationFields({ table: next });
  const pick = (row: number, column: number, extend: boolean) => {
    if (extend && anchor) setCorner([row, column]);
    else {
      setAnchor([row, column]);
      setCorner(null);
    }
  };
  const chosen = (row: number, column: number) => {
    if (!anchor) return false;
    const to = corner ?? anchor;
    return row >= Math.min(anchor[0], to[0]) && row <= Math.max(anchor[0], to[0]) && column >= Math.min(anchor[1], to[1]) && column <= Math.max(anchor[1], to[1]);
  };
  const merge = () => {
    if (!anchor) return;
    const merged = mergeCells(table, anchor, corner ?? anchor);
    if (typeof merged === "string") return store.set({ status: merged });
    set(merged);
    setCorner(null);
  };
  const count = (value: string, most: number) => Math.max(1, Math.min(most, Math.round(Number(value)) || 1));
  return (
    <>
      <Block title="Size">
        <Field label="Rows">
          <input aria-label="Rows" type="number" min={1} max={20} value={table.rows.length} onChange={(event) => set(resizeTable(table, count(event.target.value, 20), table.columns.length))} className={`${INPUT} w-16`} />
        </Field>
        <Field label="Columns">
          <input aria-label="Columns" type="number" min={1} max={10} value={table.columns.length} onChange={(event) => set(resizeTable(table, table.rows.length, count(event.target.value, 10)))} className={`${INPUT} w-16`} />
        </Field>
      </Block>
      <Block title="Cells">
        <p className={HINT}>{t("Click a cell, Shift+click another to choose a block. References such as <W@title> are read on the sheet.")}</p>
        <div className="grid gap-0.5 px-1.5" style={{ gridTemplateColumns: `repeat(${table.columns.length}, minmax(0, 1fr))` }} data-table-cells>
          {table.rows.flatMap((_, row) =>
            table.columns.map((__, column) => {
              const owner = cellAt(table, row, column);
              if (owner && (owner.row !== row || owner.column !== column)) return null;
              return (
                <input
                  key={`${row}-${column}`}
                  aria-label={`Cell ${row + 1}, ${column + 1}`}
                  data-chosen={chosen(row, column) || undefined}
                  style={{ gridColumn: `${column + 1} / span ${owner?.columns ?? 1}`, gridRow: `${row + 1} / span ${owner?.rows ?? 1}` }}
                  value={owner?.text ?? ""}
                  onMouseDown={(event) => pick(row, column, event.shiftKey)}
                  onChange={(event) => set(setCellText(table, row, column, event.target.value))}
                  className={`${CELL} ${chosen(row, column) ? "border-[var(--copper)]" : ""}`}
                />
              );
            }),
          )}
        </div>
        <div className="flex gap-1 px-1.5 pt-1">
          <button type="button" className={SMALL} disabled={!anchor || !corner} onClick={merge}>
            {t("Merge Cells")}
          </button>
          <button type="button" className={SMALL} disabled={!anchor} onClick={() => anchor && set(unmergeCell(table, anchor[0], anchor[1]))}>
            {t("Unmerge")}
          </button>
        </div>
      </Block>
      {command.id !== null && (
        <Block title="Title Block">
          <Field label="Name">
            <input aria-label="Title Block Name" value={name} onChange={(event) => setName(event.target.value)} className={`${INPUT} w-36`} />
          </Field>
          <div className="px-1.5 pt-1">
            <button type="button" className={SMALL} disabled={!name.trim()} onClick={() => command.id !== null && defineTitleBlock(command.id, name)}>
              {t("Define Title Block")}
            </button>
          </div>
          <p className={HINT}>{t("Kept by the drawing as it was last applied; New Sheet offers it in place of the standard title block.")}</p>
        </Block>
      )}
    </>
  );
}
