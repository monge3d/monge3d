// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, type DragEvent, type HTMLAttributes, type MouseEvent, type ReactNode } from "react";

import { store, useApp, type MenuItem } from "../app/store";
import type { DrawingSheet, DrawingView, PartDocumentState, StandardSheetSize } from "../engine/types";
import { NavigatorGrip, useNavigatorWidth } from "../panels/PartNavigator";
import { Block, BUTTON_SECONDARY, Choice, CloseButton, Dialog, DialogButtons, Field, INPUT, Problem, SelectionStep } from "../panels/Dialog";
import { STANDARD_VIEWS } from "../viewport/views";
import { ViewAlignDialog } from "./ViewAlignDialog";
import { canCopyAll, clickViewNode, copyViews, cutViews, removeViews, startViewAlignment, viewsForMenu } from "./viewArrange";
import {
  applyBorders,
  applySheet,
  applyTitleBlock,
  openBordersDialog,
  openTitleBlockDialog,
  type BordersDialog,
  type TitleBlockDialog,
  closeCommand,
  drawingUi,
  openBaseViewFiles,
  openSheet,
  openSheetDialog,
  removeSheet,
  removeDimension,
  removeView,
  moveSheet,
  moveViewToSheet,
  copyViewToSheet,
  openMoveViewDialog,
  type MoveViewDialog,
  setDimensionMethod,
  setDimensionSet,
  renameSheet,
  renameView,
  shownSheet,
  startBaseView,
  startProjectedView,
  startDetailView,
  startSectionView,
  detailScale,
  applyDetailEdit,
  applySectionEdit,
  cancelSectionEdit,
  lineHandles,
  editDetailView,
  editProjectedView,
  applyProjectedEdit,
  editSectionView,
  pointsNeeded,
  pointsForMethod,
  updateCommand,
  chosenBase,
  useDrawingUi,
  outOfDateOf,
  displayedDrawing,
  dimensionsKey,
  updateViews,
  type BaseViewCommand,
  type DetailViewCommand,
  type SectionViewCommand,
  type DimensionCommand,
  type ProjectedViewCommand,
  type SheetDialog,
} from "./drawing";
import type { BaseChoice } from "./basePart";
import { COMMAND_METHODS, METHOD_LABELS, SET_LINEAR_METHODS, SET_METHODS, type CurvePick } from "./dimension";
import { canCopyView, isApart, moveCopyTargets, otherSheets, SCALES, scaleLabel, sheetDropPlace, sheetStep, viewNodeLabel } from "./sheet";
import { AnnotationDialog, DimensionEditDialogView } from "./annotations/AnnotationDialogs";
import { annotationLabel, DUAL_PLACEMENTS } from "./annotations/annotation";
import { isTableKind } from "./tables/tables";
import { openDimensionEdit, removeAnnotation } from "./annotations/commands";
import { dimensionNode } from "./dimension";
import { BreakDialog } from "./breaks/BreakDialogs";
import { breakEntries, breakMenuItems } from "./breaks/navigator";
import { ReassociateDialog } from "./ReassociateDialog";
import { reassociableMode, RETAINED as RETAINED_MARK } from "./reassociate";
import { openReassociate } from "./reassociateCommands";
import { ROW_SHAPE } from "../theme";
import { Icon, ICON_NAMES, type IconName } from "../panels/icons";
import { t } from "../i18n/i18n";

/** A view's node takes the icon of the command that makes it; an annotation the icon of its kind where there is one. */
const VIEW_ICONS: Record<DrawingView["type"], IconName> = { base: "front", projected: "right", section: "section", detail: "zoomIn" };
const annotationIcon = (kind: string): IconName => ((ICON_NAMES as string[]).includes(kind) ? (kind as IconName) : "note");

/** The drawing of the displayed part, re-rendering with it. */
function useDrawing() {
  const document = useApp("document") as Partial<PartDocumentState> | null;
  const doc = useApp("doc");
  useDrawingUi("sheetOf");
  return doc !== null && document?.drawing ? { doc, drawing: document.drawing } : null;
}

function openMenuAt(event: MouseEvent, items: MenuItem[]): void {
  event.preventDefault();
  const main = document.querySelector("main")!.getBoundingClientRect();
  store.set({ menu: { x: Math.max(0, event.clientX - main.left), y: Math.max(0, event.clientY - main.top), items } });
}

function Rename({ label, value, onDone }: { label: string; value: string; onDone(name: string): void }) {
  return (
    <input
      aria-label={label}
      autoFocus
      defaultValue={value}
      onFocus={(event) => event.target.select()}
      onBlur={(event) => {
        drawingUi.set({ renaming: null });
        const name = event.target.value.trim();
        if (name !== "" && name !== value) onDone(name);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          event.currentTarget.value = value;
          event.currentTarget.blur();
        }
      }}
      className="min-w-0 flex-1 border border-[var(--accent)] bg-[var(--field)] px-1 outline-none"
    />
  );
}

function Row({ depth, label, icon, selected, onClick, onDoubleClick, onMenu, drag, state, children }: { depth: number; label: string; icon: IconName; selected: boolean; onClick?(event: MouseEvent): void; onDoubleClick?(): void; onMenu?(event: MouseEvent): void; drag?: HTMLAttributes<HTMLDivElement>; state?: string; children?: ReactNode }) {
  return (
    <div
      {...drag}
      data-state={state}
      role="treeitem"
      aria-label={label}
      aria-selected={selected}
      aria-level={depth + 1}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onMenu}
      style={{ paddingLeft: 6 + 14 * depth }}
      className={`${ROW_SHAPE} flex h-[22px] cursor-default items-center gap-1 pr-2 text-[13px] ${selected ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}
    >
      <span className="shrink-0 text-[var(--accent)]">
        <Icon name={icon} size={15} />
      </span>
      {children ?? <span className="truncate">{label}</span>}
    </div>
  );
}

/** Part Navigator for a drawing: the Drawing node, its sheets, under each sheet its views. */
export function DrawingNavigator() {
  const right = useApp("preferences").resourceBarSide === "right";
  const width = useNavigatorWidth();
  const shown = useDrawing();
  const selected = useDrawingUi("selected");
  const alsoViews = useDrawingUi("alsoViews");
  useDrawingUi("outOfDate");
  const renaming = useDrawingUi("renaming");
  const laidLists = useDrawingUi("annotations");
  const dimensionLists = useDrawingUi("dimensions");
  const sketchViews = useDrawingUi("sketchView");
  /** The live listing names a table or a balloon by what it shows now; the stored annotation before the first listing. */
  const liveOf = (id: number) => Object.values(laidLists).flatMap((list) => list.annotations).find((each) => each.id === id);
  if (!shown) return null;
  const { doc, drawing } = shown;
  const work = shownSheet(doc, drawing);
  const revision = displayedDrawing()?.revision ?? 0;
  const late = outOfDateOf(doc, revision);
  const sheetMenu = (sheet: DrawingSheet): MenuItem[] => [
    { label: "Open", primary: true, action: () => openSheet(sheet.id) },
    { label: "Edit Sheet…", action: () => openSheetDialog(sheet.id) },
    { label: "Borders and Zones…", action: () => (openSheet(sheet.id), openBordersDialog(sheet.id)) },
    { label: "Populate Title Block…", action: () => (openSheet(sheet.id), openTitleBlockDialog()) },
    { label: "Add Base View…", action: () => (openSheet(sheet.id), startBaseView()) },
    { label: "Update", action: () => updateViews(drawing.views.filter((view) => view.sheet === sheet.id).map((view) => view.id)) },
    ...([["Move Up", -1], ["Move Down", 1]] as const).flatMap(([label, step]) => {
      const to = sheetStep(drawing.sheets, sheet.id, step);
      return to === null ? [] : [{ label, action: () => moveSheet(sheet.id, to) }];
    }),
    { label: "Rename", icon: "rename", action: () => drawingUi.set({ renaming: { kind: "sheet", id: sheet.id } }) },
    { label: "Delete", icon: "delete", action: () => removeSheet(sheet.id) },
  ];
  /** Monge3D drags a view node onto a sheet node to move it there; a sheet node dragged onto another takes its place. */
  const dragged = (event: DragEvent, kind: "view" | "sheet"): number | null => {
    const value = event.dataTransfer.getData(`application/x-monge3d-${kind}`);
    return value === "" ? null : Number(value);
  };
  const carries = (event: DragEvent) => event.dataTransfer.types.some((type) => type.startsWith("application/x-monge3d-"));
  const sheetDrag = (sheet: DrawingSheet): HTMLAttributes<HTMLDivElement> => ({
    draggable: true,
    onDragStart: (event) => event.dataTransfer.setData("application/x-monge3d-sheet", String(sheet.id)),
    onDragOver: (event) => carries(event) && event.preventDefault(),
    onDrop: (event) => {
      event.preventDefault();
      const view = dragged(event, "view");
      const moved = dragged(event, "sheet");
      if (view !== null) {
        if (drawing.views.find((each) => each.id === view)?.sheet !== sheet.id) moveViewToSheet(view, sheet.id);
      } else if (moved !== null) {
        const to = sheetDropPlace(drawing.sheets, moved, sheet.id);
        if (to !== null) moveSheet(moved, to);
      }
    },
  });
  const viewDrag = (view: DrawingView): HTMLAttributes<HTMLDivElement> => ({
    draggable: true,
    onDragStart: (event) => event.dataTransfer.setData("application/x-monge3d-view", String(view.id)),
  });
  const viewMenu = (view: DrawingView): MenuItem[] => {
    const chosen = viewsForMenu(view.id);
    if (chosen.length > 1) {
      return [
        { label: "View Alignment…", action: () => startViewAlignment(chosen) },
        { label: "Update", action: () => updateViews(chosen) },
        { label: "Cut", shortcut: "Ctrl+X", action: () => cutViews(chosen) },
        ...(canCopyAll(drawing.views, chosen) ? [{ label: "Copy", shortcut: "Ctrl+C", action: () => copyViews(chosen) }] : []),
        { label: "Delete", icon: "delete", action: () => removeViews(chosen) },
      ];
    }
    return [
    ...(view.type === "section" && !isApart(view) ? [{ label: "Edit…", action: () => (openSheet(view.sheet), editSectionView(view.id)) }] : []),
    ...(view.type === "projected" && !isApart(view) && view.direction ? [{ label: "Edit…", action: () => (openSheet(view.sheet), editProjectedView(view.id)) }] : []),
    ...(view.type === "detail" ? [{ label: "Edit…", action: () => (openSheet(view.sheet), editDetailView(view.id)) }] : []),
    ...(view.type === "detail"
      ? []
      : [
          { label: "Add Projected View", action: () => (openSheet(view.sheet), startProjectedView(view.id)) },
          { label: "Add Detail View", action: () => (openSheet(view.sheet), startDetailView(view.id)) },
          { label: "Add Section View", action: () => (openSheet(view.sheet), startSectionView(view.id)) },
          { label: "Add Half Section View", action: () => (openSheet(view.sheet), startSectionView(view.id, "half")) },
        ]),
    ...breakMenuItems(view, () => openSheet(view.sheet)),
    ...(otherSheets(drawing.sheets, view).length > 0 ? [{ label: "Move to Sheet…", action: () => openMoveViewDialog(view.id) }] : []),
    ...(canCopyView(view) ? [{ label: "Copy View…", action: () => openMoveViewDialog(view.id, true) }] : []),
    { label: "View Alignment…", action: () => (work?.id !== view.sheet && openSheet(view.sheet), startViewAlignment([view.id])) },
    { label: "Update", action: () => updateViews([view.id]) },
    { label: "Cut", shortcut: "Ctrl+X", action: () => cutViews([view.id]) },
    ...(canCopyView(view) ? [{ label: "Copy", shortcut: "Ctrl+C", action: () => copyViews([view.id]) }] : []),
    { label: "Rename", icon: "rename", action: () => drawingUi.set({ renaming: { kind: "view", id: view.id } }) },
    { label: "Delete", icon: "delete", action: () => removeView(view.id) },
  ];
  };
  const selectView = (view: DrawingView) => {
    if (work?.id !== view.sheet) openSheet(view.sheet);
    drawingUi.set({ selected: { kind: "view", id: view.id } });
  };
  return (
    <aside aria-label="Part Navigator" style={{ width }} className={`relative flex shrink-0 flex-col ${right ? "border-l" : "border-r"} border-[var(--border)] bg-[var(--panel)]`}>
      <NavigatorGrip />
      <div role="tree" aria-label="Drawing" className="min-h-0 flex-1 overflow-y-auto py-1">
        <Row depth={0} icon="drawing" label={late.views.length > 0 ? `${t("Drawing")} ${t("(Out of Date)")}` : t("Drawing")} selected={false} onMenu={(event) => openMenuAt(event, [{ label: "Insert Sheet…", action: () => openSheetDialog(null) }, { label: "Update Views", action: () => updateViews() }])} />
        {drawing.sheets.map((sheet) => (
          <div key={sheet.id} role="group">
            <Row
              depth={1}
              icon="sheet"
              label={sheet.name}
              selected={selected?.kind === "sheet" && selected.id === sheet.id}
              onClick={() => drawingUi.set({ selected: { kind: "sheet", id: sheet.id } })}
              onDoubleClick={() => openSheet(sheet.id)}
              onMenu={(event) => openMenuAt(event, sheetMenu(sheet))}
              drag={renaming?.kind === "sheet" && renaming.id === sheet.id ? undefined : sheetDrag(sheet)}
            >
              {renaming?.kind === "sheet" && renaming.id === sheet.id ? (
                <Rename label="Sheet name" value={sheet.name} onDone={(name) => renameSheet(sheet.id, name)} />
              ) : (
                <span className="truncate">
                  {sheet.name}
                  {work?.id === sheet.id && <span className="text-[var(--text-dim)]"> {t("(Work-Active)")}</span>}
                  {late.sheets.includes(sheet.id) && <span className="text-[var(--error)]"> {t("(Out of Date)")}</span>}
                </span>
              )}
            </Row>
            {drawing.views
              .filter((view) => view.sheet === sheet.id)
              .flatMap((view) => [
                <Row key={view.id} depth={2} icon={VIEW_ICONS[view.type]} label={`${viewNodeLabel(view)}${sketchViews[doc] === view.id ? ` ${t("(Active)")}` : ""}${late.views.includes(view.id) ? ` ${t("(Out of Date)")}` : ""}`} selected={(selected?.kind === "view" && selected.id === view.id) || alsoViews.includes(view.id)} onClick={(event) => clickViewNode(view.id, event.shiftKey ? "range" : event.ctrlKey || event.metaKey ? "toggle" : "replace")} onMenu={(event) => (work?.id !== view.sheet && openSheet(view.sheet), openMenuAt(event, viewMenu(view)))} drag={renaming?.kind === "view" && renaming.id === view.id ? undefined : viewDrag(view)}>
                  {renaming?.kind === "view" && renaming.id === view.id ? <Rename label="View name" value={view.name} onDone={(name) => renameView(view.id, name)} /> : undefined}
                </Row>,
                ...breakEntries(view).map((entry) => (
                  <Row key={`${view.id}${entry.key}`} depth={3} icon="splitBody" label={entry.label} selected={false} onClick={() => selectView(view)} onMenu={(event) => (selectView(view), openMenuAt(event, entry.menu))} />
                )),
              ])}
            {(drawing.annotations ?? [])
              .filter((annotation) => (annotation.view !== undefined ? drawing.views.find((view) => view.id === annotation.view)?.sheet : annotation.sheet) === sheet.id)
              .map((annotation) => {
                const name = annotationLabel((annotation.kind === "balloon" || annotation.kind === "note" || isTableKind(annotation.kind) ? liveOf(annotation.id) : undefined) ?? annotation);
                // The listing of the revision shown: an older one may still hold the annotation with its former state.
                const retained = laidLists[dimensionsKey(doc, sheet.id, revision)]?.annotations.find((each) => each.id === annotation.id)?.state === "retained";
                const reassociable = retained && reassociableMode(annotation.kind, annotation.attach !== undefined) !== null;
                return (
                  <Row
                    key={`a${annotation.id}`}
                    depth={2}
                    icon={annotationIcon(annotation.kind)}
                    label={retained ? `${name} ${t("(Retained)")}` : name}
                    state={retained ? "retained" : undefined}
                    selected={selected?.kind === "annotation" && selected.id === annotation.id}
                    onClick={() => (work?.id !== sheet.id && openSheet(sheet.id), drawingUi.set({ selected: { kind: "annotation", id: annotation.id } }))}
                    onMenu={(event) =>
                      (drawingUi.set({ selected: { kind: "annotation", id: annotation.id } }),
                      openMenuAt(event, [
                        ...(reassociable ? [{ label: "Reassociate…", action: () => (work?.id !== sheet.id && openSheet(sheet.id), openReassociate("annotation", annotation.id)) }] : []),
                        { label: "Delete", icon: "delete" as const, action: () => removeAnnotation(annotation.id) },
                      ]))
                    }
                  >
                    {retained ? (
                      <span className="truncate">
                        {name}
                        <span style={selected?.kind === "annotation" && selected.id === annotation.id ? undefined : { color: RETAINED_MARK }}> {t("(Retained)")}</span>
                      </span>
                    ) : undefined}
                  </Row>
                );
              })}
            {(drawing.dimensions ?? [])
              .filter((dimension) => drawing.views.find((view) => view.id === dimension.view)?.sheet === sheet.id)
              .map((dimension) => {
                const laid = (dimensionLists[dimensionsKey(doc, sheet.id, revision)]?.dimensions ?? []).filter((each) => each.id === dimension.id);
                const node = dimensionNode(dimension.set, laid.map((each) => each.text));
                const label = `${t(node.kind)}${node.text ? ` ${node.text}` : ""}`;
                const first = laid[0];
                const select = () => (work?.id !== sheet.id && openSheet(sheet.id), drawingUi.set({ selected: { kind: "dimension", id: dimension.id } }));
                const editable = first && first.set === undefined && first.type !== "chamfer" && first.state !== "retained";
                return (
                  <Row
                    key={`d${dimension.id}`}
                    depth={2}
                    icon="dimension"
                    label={label}
                    selected={selected?.kind === "dimension" && selected.id === dimension.id}
                    onClick={select}
                    onDoubleClick={editable ? () => (select(), openDimensionEdit(first)) : undefined}
                    onMenu={(event) =>
                      (select(),
                      openMenuAt(event, [
                        ...(editable ? [{ label: "Edit…", action: () => openDimensionEdit(first) }] : []),
                        { label: "Delete", icon: "delete" as const, action: () => removeDimension(dimension.id) },
                      ]))
                    }
                  />
                );
              })}
          </div>
        ))}
      </div>
    </aside>
  );
}

/** Move/Copy View, method To Another Drawing: the destination sheet picked from the list, the view moved or, with Copy, copied there. */
function MoveViewDialogView({ dialog, sheets, views }: { dialog: MoveViewDialog; sheets: DrawingSheet[]; views: DrawingView[] }) {
  const view = views.find((each) => each.id === dialog.view);
  // Undo or redo can take the view away while the dialog is open.
  useEffect(() => {
    if (!view) closeCommand();
  }, [view]);
  if (!view) return null;
  const targets = moveCopyTargets(sheets, view, dialog.copy);
  const target = targets.find((sheet) => sheet.id === dialog.sheet);
  const send = (sheet: number) => (dialog.copy ? copyViewToSheet(view.id, sheet, dialog) : moveViewToSheet(view.id, sheet, dialog));
  const apply = () => (target ? send(target.id) : updateCommand({ error: dialog.copy ? "Select the destination sheet" : "Select the destination sheet" }));
  const toggleCopy = (copy: boolean) => updateCommand({ copy, sheet: copy ? (dialog.sheet ?? view.sheet) : (otherSheets(sheets, view).find((sheet) => sheet.id === dialog.sheet) ?? otherSheets(sheets, view)[0])?.id ?? null, error: "" });
  return (
    <Dialog title="Move/Copy View" onClose={closeCommand} onSubmit={apply} footer={<DialogButtons complete onOk={apply} onCancel={closeCommand} />}>
      <Block title="View">
        <div className="px-1.5 text-[13px]">{viewNodeLabel(view)}</div>
      </Block>
      <Block title="Settings">
        <Check label="Copy" checked={dialog.copy} disabled={!canCopyView(view)} onChange={toggleCopy} />
        {!canCopyView(view) && <p className="px-1.5 text-[12px] text-[var(--text-dim)]">{t("Not available")}</p>}
      </Block>
      <Block title="To Another Drawing">
        <div role="listbox" aria-label="Destination sheet" className="mx-1.5 border border-[var(--border)]">
          {targets.map((sheet) => (
            <div
              key={sheet.id}
              role="option"
              aria-selected={target?.id === sheet.id}
              onClick={() => updateCommand({ sheet: sheet.id, error: "" })}
              onDoubleClick={() => send(sheet.id)}
              className={`${ROW_SHAPE} cursor-default px-1.5 text-[13px] ${target?.id === sheet.id ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}
            >
              {sheet.name}
            </div>
          ))}
        </div>
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

const SIZES: [StandardSheetSize | "custom", string][] = [["A0", "A0 - 841 x 1189"], ["A1", "A1 - 594 x 841"], ["A2", "A2 - 420 x 594"], ["A3", "A3 - 297 x 420"], ["A4", "A4 - 210 x 297"], ["custom", "Custom Size"]];

function SheetDialogView({ dialog }: { dialog: SheetDialog }) {
  const set = (patch: Partial<SheetDialog>) => updateCommand({ ...patch, error: "" });
  const titleBlocks = (displayedDrawing()?.drawing.titleBlocks ?? []).map((each) => each.name);
  return (
    <Dialog
      title={dialog.id === null ? "Sheet" : "Edit Sheet"}
      onClose={closeCommand}
      onSubmit={() => applySheet(dialog, true)}
      footer={<DialogButtons complete onOk={() => applySheet(dialog, true)} onApply={() => applySheet(dialog, false)} failed={Boolean(dialog.error)} onCancel={closeCommand} />}
    >
      <Block title="Size">
        <Choice label="Standard Size" value={dialog.size} options={SIZES} onChange={(size) => set({ size })} />
        {dialog.size === "custom" ? (
          <>
            <Field label="Height">
              <input aria-label="Height" value={dialog.height} onChange={(event) => set({ height: event.target.value })} className={INPUT} />
            </Field>
            <Field label="Length">
              <input aria-label="Length" value={dialog.width} onChange={(event) => set({ width: event.target.value })} className={INPUT} />
            </Field>
          </>
        ) : (
          <Choice label="Orientation" value={dialog.orientation} options={[["landscape", "Landscape"], ["portrait", "Portrait"]]} onChange={(orientation) => set({ orientation })} />
        )}
        <Field label="Scale">
          <input aria-label="Sheet scale" list="drawing-scales" value={dialog.scale} onChange={(event) => set({ scale: event.target.value })} className={INPUT} />
        </Field>
      </Block>
      <Block title="Name">
        <Field label="Drawing Sheet Name">
          <input aria-label="Drawing Sheet Name" placeholder={t("Sheet n")} value={dialog.name} onChange={(event) => set({ name: event.target.value })} className={INPUT} />
        </Field>
      </Block>
      {dialog.id === null && titleBlocks.length > 0 && (
        <Block title="Title Block">
          <Choice label="Title Block" value={dialog.titleBlock} options={[["", "Standard (ISO 7200)"], ...titleBlocks.map((name): [string, string] => [name, name])]} onChange={(titleBlock) => set({ titleBlock })} />
        </Block>
      )}
      <Block title="Settings">
        <Choice label="Projection" value={dialog.projection} options={[["first", "1st Angle Projection"], ["third", "3rd Angle Projection"]]} onChange={(projection) => set({ projection })} />
      </Block>
      <Block title="Dimension Units">
        <Choice label="Units" value={dialog.units} options={[["mm", "Millimeters"], ["in", "Inches"]]} onChange={(units) => set({ units })} />
        <Choice label="Dual Dimensions" value={dialog.dual} options={DUAL_PLACEMENTS} onChange={(dual) => set({ dual })} />
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
      <datalist id="drawing-scales">
        {SCALES.map((scale) => (
          <option key={scale} value={scale} />
        ))}
      </datalist>
    </Dialog>
  );
}

function Check({ label, checked, onChange, disabled = false }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`flex items-center gap-1.5 px-1.5 py-0.5 text-[13px] ${disabled ? "text-[var(--text-dim)]" : ""}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      {t(label)}
    </label>
  );
}

/** Borders and Zones, method Standard: the margins (10 mm on every side, the frame centred on the sheet) are fixed. */
function BordersDialogView({ dialog }: { dialog: BordersDialog }) {
  const set = (patch: Partial<BordersDialog["settings"]>) => updateCommand({ settings: { ...dialog.settings, ...patch }, error: "" });
  const { settings } = dialog;
  return (
    <Dialog
      title="Borders and Zones"
      onClose={closeCommand}
      onSubmit={() => applyBorders(dialog, true)}
      footer={<DialogButtons complete onOk={() => applyBorders(dialog, true)} onApply={() => applyBorders(dialog, false)} failed={Boolean(dialog.error)} onCancel={closeCommand} />}
    >
      <Block title="Borders">
        <Check label="Display Sheet Size in Border" checked={settings.sizeInBorder} onChange={(sizeInBorder) => set({ sizeInBorder })} />
      </Block>
      <Block title="Centering Marks">
        <Check label="Create Centering Marks" checked={settings.centringMarks} onChange={(centringMarks) => set({ centringMarks })} />
      </Block>
      <Block title="Trimming Marks">
        <Check label="Create Trimming Marks" checked={settings.trimmingMarks} onChange={(trimmingMarks) => set({ trimmingMarks })} />
      </Block>
      <Block title="Zones">
        <Check label="Create Zones" checked={settings.zones} onChange={(zones) => set({ zones })} />
        <Field label="Zone Size">
          <input aria-label="Zone Size" value={dialog.zoneSize} disabled={!settings.zones} onChange={(event) => updateCommand({ zoneSize: event.target.value, error: "" })} className={INPUT} />
        </Field>
      </Block>
      <Block title="Title Block">
        <Check label="Show Title Block" checked={settings.titleBlock} onChange={(titleBlock) => set({ titleBlock })} />
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** Shown as the tooltip of each cell's name. */
const ORIGIN_LABELS: Record<string, string> = { model: "From the model", sheet: "From the sheet", system: "From the system", preference: "Default", typed: "Typed" };

/** Populate Title Block: every cell, those that come from the model or the sheet locked. */
function TitleBlockDialogView({ dialog }: { dialog: TitleBlockDialog }) {
  const label = (key: string) => dialog.fields.find((field) => field.key === key)?.label || "Supplementary title";
  const setValue = (key: string, value: string) => updateCommand({ values: { ...dialog.values, [key]: value }, error: "" });
  return (
    <Dialog
      title="Populate Title Block"
      onClose={closeCommand}
      onSubmit={() => applyTitleBlock(dialog, true)}
      footer={<DialogButtons complete onOk={() => applyTitleBlock(dialog, true)} onApply={() => applyTitleBlock(dialog, false)} failed={Boolean(dialog.error)} onCancel={closeCommand} />}
    >
      <Block title="Cells">
        <table aria-label="Title block cells" className="mx-1.5 text-[13px]">
          <tbody>
            {dialog.fields.map((field) => (
              <tr key={field.key} data-field={field.key}>
                <td className={`pr-2 whitespace-nowrap ${field.editable ? "" : "text-[var(--text-dim)]"}`} title={t(ORIGIN_LABELS[field.origin] ?? "") || undefined}>
                  {label(field.key)}
                </td>
                <td>
                  {field.key === "language" ? (
                    <select aria-label={label(field.key)} value={dialog.values.language} onChange={(event) => setValue("language", event.target.value)} className={`${INPUT} w-32`}>
                      <option value="en">{t("English (en)")}</option>
                      <option value="fr">{t("Français (fr)")}</option>
                    </select>
                  ) : field.key === "supplementaryTitle" ? (
                    // Two lines, typed on one with a bar between them.
                    <input aria-label={label(field.key)} maxLength={67} value={(dialog.values[field.key] ?? "").replace(/\n/g, " | ")} placeholder={t("line 1 | line 2")} onChange={(event) => setValue(field.key, event.target.value.replace(/\s*\|\s*/g, "\n"))} className={`${INPUT} w-32`} />
                  ) : (
                    <input aria-label={label(field.key)} maxLength={64} value={field.editable ? (dialog.values[field.key] ?? "") : field.value} disabled={!field.editable} onChange={(event) => setValue(field.key, event.target.value)} className={`${INPUT} w-32`} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

function BaseViewDialog({ command, sheet }: { command: BaseViewCommand; sheet: DrawingSheet | undefined }) {
  const sheetScale = sheet ? scaleLabel(sheet.scale) : "1:1";
  const fileInput = useRef<HTMLInputElement>(null);
  const patterns = command.flatPatterns[chosenBase(command)?.doc ?? -1] ?? [];
  const modelViewOptions: [string, string][] = [...STANDARD_VIEWS.map(({ view, label }) => [view, label.toUpperCase()] as [string, string]), ...patterns.map(({ view }) => [view, view] as [string, string])];
  const row = (choice: BaseChoice) => (
    <li key={choice.key} role="option" aria-selected={command.chosen === choice.key} onClick={() => updateCommand({ chosen: choice.key, error: "", ...(command.orientation.startsWith("FLAT-PATTERN#") ? { orientation: "front" } : {}) })} className={`cursor-default px-1.5 py-0.5 ${command.chosen === choice.key ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
      {choice.name}
      {choice.kind === "part" && <span className="text-[var(--text-dim)]"> {t("(not in the drawing yet)")}</span>}
    </li>
  );
  return (
    <Dialog
      title="Base View"
      icon={VIEW_ICONS.base}
      subtitle={sheet?.name}
      onReset={() => updateCommand({ orientation: "front", scale: "", hidden: false, smooth: false, error: "" })}
      onClose={closeCommand}
      footer={<CloseButton onClose={closeCommand} />}
    >
      <Block title="Part">
        <ul role="listbox" aria-label="Loaded Parts" className="mx-1.5 max-h-28 min-h-[3.5rem] shrink-0 overflow-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] text-[13px] select-none">
          {command.choices.length === 0 && <li className="px-1.5 py-0.5 text-[var(--text-dim)]">{t("No part is loaded")}</li>}
          {command.choices.map(row)}
        </ul>
        <Field label="Part File">
          <button type="button" onClick={() => fileInput.current?.click()} className={BUTTON_SECONDARY}>
            {t("Open…")}
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept=".mprt,application/json"
            aria-label="Part file"
            className="hidden"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              void Promise.all(files.map(async (file) => ({ name: file.name.replace(/\.[^.]*$/, ""), content: await file.text() }))).then(openBaseViewFiles);
            }}
          />
        </Field>
      </Block>
      <Block title="View Origin">
        <SelectionStep label="Specify Location" active />
      </Block>
      <Block title="Model View">
        <Choice label="Model View to Use" value={command.orientation} options={modelViewOptions} onChange={(orientation) => updateCommand({ orientation, error: "" })} />
      </Block>
      <Block title="Scale">
        <Choice label="Scale" value={command.scale} options={[["", t("Sheet Scale ({scale})", { scale: sheetScale })], ...SCALES.map((scale) => [scale, scale] as [string, string])]} onChange={(scale) => updateCommand({ scale, error: "" })} />
      </Block>
      <Block title="Settings">
        <Choice
          label="Hidden Lines"
          value={command.hidden ? "dashed" : "invisible"}
          options={[
            ["invisible", "Invisible"],
            ["dashed", "Dashed"],
          ]}
          onChange={(value) => updateCommand({ hidden: value === "dashed" })}
        />
        <Check label="Show Smooth Edges" checked={command.smooth} onChange={(smooth) => updateCommand({ smooth })} />
      </Block>
      {command.error && <Problem text={command.error} />}
    </Dialog>
  );
}

/** Projected View: Parent View, Hinge Line (Inferred in 45 degree steps, or Defined by an angle or an edge), View Origin; reopened on an auxiliary view to change its hinge. */
function ProjectedViewDialog({ command, views }: { command: ProjectedViewCommand; views: DrawingView[] }) {
  const parent = views.find((view) => view.id === command.parent);
  const editing = (command.editing ?? null) !== null;
  const footer = editing ? <DialogButtons complete onOk={() => applyProjectedEdit(command)} onCancel={closeCommand} /> : <CloseButton onClose={closeCommand} />;
  const hinge = command.hinge ?? "inferred";
  return (
    <Dialog title="Projected View" icon={VIEW_ICONS.projected} onClose={closeCommand} footer={footer}>
      <Block title="Parent View">
        <Field label="Select View">
          <span data-parent-view className="text-[13px]">{parent ? parent.name : t("Click a view on the sheet")}</span>
        </Field>
      </Block>
      <Block title="Hinge Line">
        <Choice
          label="Vector Option"
          value={hinge}
          options={editing ? [["defined", "Defined"]] : [["inferred", "Inferred"], ["defined", "Defined"]]}
          onChange={(value) => updateCommand({ hinge: value, error: "" })}
        />
        {hinge === "defined" && (
          <Field label="Angle (deg)">
            <input
              data-hinge-angle
              className={INPUT}
              type="number"
              step="any"
              value={command.angle ?? 45}
              onChange={(event) => {
                const angle = Number(event.target.value);
                if (event.target.value !== "" && Number.isFinite(angle)) updateCommand({ angle, error: "" });
              }}
            />
          </Field>
        )}
        <p className="px-1.5 text-[12px] text-[var(--text-dim)]">
          {hinge === "defined" ? t("Select Edge") : t("Specify Vector")}
        </p>
      </Block>
      {!editing && (
        <Block title="View Origin">
          <p className="px-1.5 text-[12px] text-[var(--text-dim)]">{t("Specify Location")}</p>
        </Block>
      )}
      {command.error && <Problem text={command.error} />}
    </Dialog>
  );
}

/** Section View dialog, dynamic section line, methods Simple, Stepped, Half and Revolved; reopened on a section view to edit it. */
function SectionViewDialog({ command, views }: { command: SectionViewCommand; views: DrawingView[] }) {
  const parent = views.find((view) => view.id === command.parent);
  const pointsText = command.points.length === 0 ? (command.method === "revolved" ? "Pick the rotation point" : "Pick on the parent view") : command.method === "revolved" && command.points.length === 1 ? "Pick a point of the second leg" : `${command.points.length} point${command.points.length > 1 ? "s" : ""}`;
  const editing = command.editing !== null;
  const footer = editing ? (
    <DialogButtons complete={command.points.length >= pointsNeeded(command.method)} onOk={() => applySectionEdit(command)} onCancel={() => cancelSectionEdit(command)} />
  ) : (
    <CloseButton onClose={closeCommand} />
  );
  return (
    <Dialog title="Section View" icon={VIEW_ICONS.section} onClose={closeCommand} footer={footer}>
      <Block title="Section Line">
        <Choice label="Definition" value="dynamic" options={[["dynamic", "Dynamic"]]} onChange={() => {}} disabled />
        <Choice
          label="Method"
          value={command.method}
          options={[
            ["simple", "Simple"],
            ["stepped", "Stepped"],
            ["half", "Half"],
            ["revolved", "Revolved"],
            ["pointToPoint", "Point to Point"],
          ]}
          onChange={(method) => updateCommand({ method, points: pointsForMethod(command, method), error: "" })}
        />
        {command.method === "half" && (
          <Choice
            label="Sectioned Half"
            value={command.half}
            options={[
              ["low", "Left or Lower"],
              ["high", "Right or Upper"],
            ]}
            onChange={(half) => updateCommand({ half, error: "" })}
          />
        )}
      </Block>
      <Block title="Hinge Line">
        <Field label="Orientation">
          <span className="text-[13px]">{t("Inferred from the cursor")}</span>
        </Field>
        <label className="flex items-center gap-2 px-1.5 text-[13px]">
          <input type="checkbox" aria-label="Reverse Cut Direction" checked={command.reversed} onChange={(event) => updateCommand({ reversed: event.currentTarget.checked })} />
          {t("Reverse Cut Direction")}
        </label>
      </Block>
      <Block title="Section Line Segments">
        <Field label="Specify Location">
          <span data-section-points className="text-[13px]">{pointsText}</span>
        </Field>
        {lineHandles(command) && (
          <Choice
            label="Segments"
            value={command.segment ?? "move"}
            options={[
              ["move", "Move"],
              ["add", "Add Segment"],
              ["remove", "Delete Segment"],
            ]}
            onChange={(segment) => updateCommand({ segment, error: "" })}
          />
        )}
        {command.points.length > 0 && !lineHandles(command) && (
          <button type="button" className="mx-1.5 rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[12px] hover:bg-[var(--hover)]" onClick={() => updateCommand({ points: command.points.slice(0, -1) })}>
            {t("Remove Last Point")}
          </button>
        )}
      </Block>
      <Block title="Parent View">
        <Field label="Select View">
          <span data-parent-view className="text-[13px]">{parent ? parent.name : t("Click a view on the sheet")}</span>
        </Field>
      </Block>
      <Block title="View Origin">
        <p className="px-1.5 text-[12px] text-[var(--text-dim)]">
          {editing
            ? t("View keeps its place")
            : command.method === "stepped"
              ? t("Specify Cut Points")
              : command.method === "revolved"
                ? t("Specify Rotation Point")
                : command.method === "half" && command.points.length === 1
                  ? t("Specify Bend Point or Location")
                  : command.method === "half" && command.points.length === 2
                    ? t("Specify Location")
                    : t("Specify Cut Point")}
        </p>
      </Block>
      {command.error && <Problem text={command.error} />}
    </Dialog>
  );
}

/** Detail View dialog, types Circular, Rectangle by Corners and Rectangle by Center and Corner; reopened on a detail view to edit it. */
function DetailViewDialog({ command, views }: { command: DetailViewCommand; views: DrawingView[] }) {
  const parent = views.find((view) => view.id === command.parent);
  const extent = command.type === "circular" ? command.radius : command.size;
  const first = command.type === "corners" ? "Pick a corner on a view" : "Pick the centre on a view";
  const second = command.type === "circular" ? "Pick a point of the boundary" : command.type === "corners" ? "Pick the opposite corner" : "Pick a corner";
  const editing = command.editing !== null;
  const step = command.center === null ? (editing ? "Pick the boundary again, or OK" : first) : extent === null ? second : editing ? "OK applies the boundary" : "Click where the view goes";
  const footer = editing ? <DialogButtons complete={command.center === null || extent !== null} onOk={() => applyDetailEdit(command)} onCancel={closeCommand} /> : <CloseButton onClose={closeCommand} />;
  return (
    <Dialog title="Detail View" icon={VIEW_ICONS.detail} onClose={closeCommand} footer={footer}>
      <Block title="Type">
        <Choice
          label="Type"
          value={command.type}
          options={[
            ["circular", "Circular"],
            ["corners", "Rectangle by Corners"],
            ["centerCorner", "Rectangle by Center and Corner"],
          ]}
          onChange={(type) => updateCommand({ type, center: null, radius: null, size: null, error: "" })}
        />
      </Block>
      <Block title="Boundary">
        <Field label="Parent View">
          <span data-parent-view className="text-[13px]">{parent ? parent.name : "-"}</span>
        </Field>
        <Field label="Next">
          <span data-detail-step className="text-[13px]">{step}</span>
        </Field>
      </Block>
      <Block title="Scale">
        <Choice
          label="Scale"
          value={command.scale}
          options={[["", parent ? t("One Step Larger ({scale})", { scale: scaleLabel(detailScale(command, parent)) }) : "One Step Larger"], ...SCALES.map((scale) => [scale, scale] as [string, string])]}
          onChange={(scale) => updateCommand({ scale, error: "" })}
        />
      </Block>
      {command.error && <Problem text={command.error} />}
    </Dialog>
  );
}

function pickLabel(pick: CurvePick | undefined, views: DrawingView[]): string {
  if (!pick) return "";
  const view = views.find((each) => each.id === pick.view)?.name ?? "";
  const curve = pick.curve;
  const what = pick.snap ? (pick.snap.kind === "center" ? "Centre" : "End point") : curve.type === "circle" ? (curve.endAngle - curve.startAngle >= 360 ? "Circle" : "Arc") : curve.type === "line" ? "Line" : "Curve";
  return `${what} in ${view}`;
}

/** Dimension dialog, reduced to what the engine does: the objects picked and the measurement method. */
function DimensionDialog({ command, views }: { command: DimensionCommand; views: DrawingView[] }) {
  const { title } = COMMAND_METHODS[command.name];
  const methods = command.name === "linear" && command.set !== "none" ? SET_LINEAR_METHODS : COMMAND_METHODS[command.name].methods;
  const set = command.set !== "none";
  return (
    <Dialog title={title} onClose={closeCommand} footer={<CloseButton onClose={closeCommand} />}>
      {set ? (
        <Block title={command.set === "ordinate" ? "Origin and Points" : "Points"}>
          <Field label={command.set === "chain" ? "First Point" : command.set === "baseline" ? "Base Point" : "Origin"}>
            <span data-first-object className="text-[13px]">{pickLabel(command.picks[0], views) || t("End or centre")}</span>
          </Field>
          <Field label="Points Selected">
            <span data-set-count className="text-[13px]">{Math.max(0, command.picks.length - 1)}</span>
          </Field>
        </Block>
      ) : (
        <Block title="References">
          <Field label={command.name === "chamfer" ? "Select Chamfer" : command.name === "arcLength" ? "Select Object" : "Select First Object"}>
            <span data-first-object className="text-[13px]">
              {pickLabel(command.picks[0], views) || (command.name === "chamfer" ? t("Line of a 45° chamfer") : command.name === "arcLength" ? t("Arc") : command.name === "thickness" ? t("Curve, at the point measured from") : t("Curve, end or centre"))}
            </span>
          </Field>
          {command.name !== "arcLength" && (
            <Field label={command.name === "chamfer" ? "Select Reference Line" : "Select Second Object"}>
              <span data-second-object className="text-[13px]">{pickLabel(command.picks[1], views) || (command.picks.length === 1 ? (command.name === "thickness" ? t("Curve") : t("Optional")) : "")}</span>
            </Field>
          )}
        </Block>
      )}
      <Block title="Measurement">
        <Choice label="Method" value={command.method} options={methods.map((method) => [method, METHOD_LABELS[method]] as [typeof method, string])} onChange={setDimensionMethod} disabled={methods.length === 1} />
      </Block>
      {command.name === "linear" && (
        <Block title="Dimension Set">
          <Choice label="Method" value={command.set} options={SET_METHODS} onChange={setDimensionSet} />
        </Block>
      )}
      <Block title="Origin">
        <p className="px-1.5 text-[12px] text-[var(--text-dim)]">{t("Specify Location")}</p>
      </Block>
      {command.error && <Problem text={command.error} />}
    </Dialog>
  );
}

export function DrawingDialogs() {
  const shown = useDrawing();
  const command = useDrawingUi("command");
  if (!shown || !command) return null;
  const sheet = shownSheet(shown.doc, shown.drawing);
  if (command.kind === "sheet") return <SheetDialogView dialog={command} />;
  if (command.kind === "align") return <ViewAlignDialog command={command} views={shown.drawing.views} />;
  if (command.kind === "moveView") return <MoveViewDialogView dialog={command} sheets={shown.drawing.sheets} views={shown.drawing.views} />;
  if (command.kind === "borders") return <BordersDialogView dialog={command} />;
  if (command.kind === "titleBlock") return <TitleBlockDialogView dialog={command} />;
  if (command.kind === "base") return <BaseViewDialog command={command} sheet={sheet} />;
  if (command.kind === "dimension") return <DimensionDialog command={command} views={shown.drawing.views} />;
  if (command.kind === "annotation") return <AnnotationDialog command={command} views={shown.drawing.views} />;
  if (command.kind === "dimensionEdit") return <DimensionEditDialogView dialog={command} />;
  if (command.kind === "reassociate") return <ReassociateDialog command={command} drawing={shown.drawing} />;
  if (command.kind === "section") return <SectionViewDialog command={command} views={shown.drawing.views} />;
  if (command.kind === "detail") return <DetailViewDialog command={command} views={shown.drawing.views} />;
  if (command.kind === "viewSettings" || command.kind === "breakOut" || command.kind === "viewBreak") return <BreakDialog command={command} views={shown.drawing.views} />;
  return <ProjectedViewDialog command={command} views={shown.drawing.views} />;
}
