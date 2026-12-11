// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { workPartLabel } from "../app/assembly";
import * as app from "../app/controller";
import { workPartTitle } from "../app/assemblyModel";
import { cellOf, separatorsOf, shownName, splits, viewNames } from "../app/layouts";
import { OPEN_ACCEPT } from "../app/openFile";
import { openFromDisk, openRecentPart } from "../app/partFiles";
import { clearRecent, refreshRecent, removeRecent, useRecent } from "../app/recentParts";
import { desktop } from "../desktop";
import { chooseWindow, chooseWorkView, keptWindows, dockTab, dragTab, floatTab, moveTab, requestClose, resizeViews, resizeWindows, restoreMaximized, tabMenuItems, viewPopupApplies } from "../app/partWindows";
import { canFloat, menuOrigin } from "../app/floating";
import { store, useApp } from "../app/store";
import { allGroups, docOfWindow, floatsOf, frameOfWindow, groupsOf, partIcon, windowLabel, type DockSide, type OpenPart, type Pane, type TabGroup } from "../app/windows";
import { ContextMenu } from "../panels/Popups";
import { FloatHost } from "./FloatWindows";
import { Icon } from "../panels/icons";
import { SavedPictureView } from "./SavedPictureView";
import { Viewport } from "./Viewport";
import { DrawingSheetWindow } from "../drawing/DrawingSheet";
import { isDrawingDoc, useDrawingUi } from "../drawing/drawing";
import { t } from "../i18n/i18n";

const TAB_DATA = "application/x-monge3d-tab";
const draggedWindow = (event: ReactDragEvent): number | null => {
  const id = Number(event.dataTransfer.getData(TAB_DATA));
  return event.dataTransfer.getData(TAB_DATA) !== "" && Number.isInteger(id) ? id : null;
};
const isTabDrag = (event: ReactDragEvent): boolean => event.dataTransfer.types.includes(TAB_DATA);

const partTitle = (part: OpenPart): string => `${isDrawingDoc(part.doc) ? "Drawing" : part.components ? "Assembly" : "Part"} ${part.name}${part.dirty ? ", changed since it was saved" : ""}`;

/** A menu at the pointer or under an element, never above the graphics area of the frame `from` lies in. */
function openMenuAt(x: number, y: number, items: ReturnType<typeof tabMenuItems>, from: Element): void {
  const { frame, element } = menuOrigin(from);
  const main = element?.getBoundingClientRect();
  store.set({ menu: { x: Math.max(0, x - (main?.left ?? 0)), y: Math.max(0, y - (main?.top ?? 0)), items, ...(frame === null ? {} : { frame }) } });
}

function openTabMenu(event: ReactMouseEvent, id: number, busy: boolean): void {
  event.preventDefault();
  if (!busy) openMenuAt(event.clientX, event.clientY, tabMenuItems(id), event.currentTarget);
}

/** A tab dropped outside every window of the application floats, where it was dropped. */
function droppedOutside(event: ReactDragEvent, id: number): void {
  if (!canFloat() || event.dataTransfer.dropEffect !== "none") return;
  const view = (event.currentTarget as Element).ownerDocument.defaultView ?? window;
  const { screenX: x, screenY: y } = event;
  if (x >= view.screenX && y >= view.screenY && x <= view.screenX + view.outerWidth && y <= view.screenY + view.outerHeight) return;
  floatTab(id, { x: Math.round(x - 120), y: Math.round(y - 16), width: 960, height: 680 });
}

/**
 * The tab strip of a tabbed group, on its top edge: one tab per window of the group, the shown one
 * raised. A click shows a window and makes it active, the cross or a middle click closes it, MB3
 * opens its menu, a drag moves it to another place, another group, or an edge of a group. Tabs that
 * do not fit go to the More Windows list.
 */
function TabStrip({ group, index, holdsActive }: { group: TabGroup; index: number; holdsActive: boolean }) {
  const layout = useApp("windowLayout");
  const parts = useApp("openParts");
  const displayed = useApp("doc");
  const busy = useApp("busy");
  useApp("assembly");
  useDrawingUi("kept");
  const work = workPartLabel();
  const stripRef = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<number[]>([]);
  const [width, setWidth] = useState(0);
  const labels = group.tabs.map((id) => windowLabel(layout, parts, id)).join("|");

  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const observer = new (strip.ownerDocument.defaultView ?? window).ResizeObserver(() => setWidth(strip.clientWidth));
    observer.observe(strip);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const widths = new Map([...strip.querySelectorAll<HTMLElement>("[data-tab-window]")].map((tab) => [Number(tab.dataset.tabWindow), tab.offsetWidth + 1]));
    const room = strip.clientWidth - 8;
    const total = group.tabs.reduce((sum, id) => sum + (widths.get(id) ?? 0), 0);
    let next: number[] = [];
    if (total > room) {
      // The shown tab always keeps its place in the strip; the More Windows button takes the room of about one tab.
      let left = room - 150 - (widths.get(group.active) ?? 0);
      next = group.tabs.filter((id) => {
        if (id === group.active) return false;
        left -= widths.get(id) ?? 0;
        return left < 0;
      });
    }
    if (next.join() !== hidden.join()) setHidden(next);
  }, [group.tabs, group.active, labels, width, hidden]);

  return (
    <div
      ref={stripRef}
      role="tablist"
      aria-label={holdsActive ? "Open parts" : `Tabbed group ${index + 1}`}
      aria-busy={busy}
      data-group={group.id}
      onDragOver={(event) => isTabDrag(event) && event.preventDefault()}
      onDrop={(event) => {
        const id = draggedWindow(event);
        if (id !== null) moveTab(id, group.id);
      }}
      className="flex h-7 shrink-0 items-stretch overflow-hidden bg-[var(--dialog-footer)] bg-[image:linear-gradient(var(--hairline),var(--hairline))] bg-[length:100%_1px] bg-[position:bottom] bg-no-repeat font-[family-name:var(--font-ui)] text-xs"
    >
      {group.tabs.map((id) => {
        const doc = docOfWindow(layout, id);
        const part = parts.find((each) => each.doc === doc);
        if (!part) return null;
        const shown = id === group.active;
        const current = id === layout.active && doc === displayed;
        const away = hidden.includes(id);
        return (
          <div
            key={id}
            role="tab"
            aria-selected={shown}
            aria-label={windowLabel(layout, parts, id)}
            aria-hidden={away || undefined}
            data-doc={doc}
            data-window={id}
            data-tab-window={id}
            data-icon={partIcon(part, isDrawingDoc(part.doc))}
            data-current={current}
            title={partTitle(part)}
            onClick={() => !busy && chooseWindow(id)}
            onAuxClick={(event) => event.button === 1 && !busy && requestClose(id)}
            onContextMenu={(event) => openTabMenu(event, id, busy)}
            draggable={!busy}
            onDragStart={(event) => {
              event.dataTransfer.setData(TAB_DATA, String(id));
              event.dataTransfer.effectAllowed = "move";
              dragTab(id);
            }}
            onDragEnd={(event) => {
              dragTab(null);
              droppedOutside(event, id);
            }}
            onDragOver={(event) => isTabDrag(event) && event.preventDefault()}
            onDrop={(event) => {
              event.stopPropagation();
              const dragged = draggedWindow(event);
              if (dragged !== null && dragged !== id) moveTab(dragged, group.id, id);
              else dragTab(null);
            }}
            style={away ? { order: 2, visibility: "hidden" } : undefined}
            className={`group flex h-full max-w-52 shrink-0 cursor-default items-center gap-1.5 border-r border-[var(--hairline)] px-2.5 ${shown ? `border-b border-b-transparent bg-[var(--dialog)] text-[var(--text)] ${current ? "font-semibold shadow-[inset_0_2px_0_var(--copper)]" : ""}` : "border-b border-b-[var(--hairline)] text-[var(--dim)] hover:bg-[var(--chip)] hover:text-[var(--text)]"}`}
          >
            <Icon name={partIcon(part, isDrawingDoc(part.doc))} size={14} />
            <span className="truncate" data-work-part={current && work ? work : undefined}>
              {current && work ? workPartTitle(windowLabel(layout, parts, id), work) : windowLabel(layout, parts, id)}
            </span>
            <button
              type="button"
              aria-label={`Close ${part.name}`}
              disabled={busy}
              onClick={(event) => {
                event.stopPropagation();
                requestClose(id);
              }}
              className={`ml-1 rounded-[var(--radius-button)] px-0.5 leading-none text-[var(--dim)] hover:bg-[var(--chip)] hover:text-[var(--text)] ${shown ? "" : "invisible group-hover:visible"}`}
            >
              ×
            </button>
          </div>
        );
      })}
      {hidden.length > 0 && (
        <button
          type="button"
          aria-label={`More Windows (${hidden.length})`}
          title={t("More Windows")}
          style={{ order: 1 }}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            openMenuAt(box.left, box.bottom, hidden.map((id) => ({ label: windowLabel(layout, parts, id), icon: partIcon(parts.find((part) => part.doc === docOfWindow(layout, id)), isDrawingDoc(docOfWindow(layout, id))), action: () => chooseWindow(id) })), event.currentTarget);
          }}
          className="ml-auto flex h-full shrink-0 items-center gap-1 border-b border-[var(--hairline)] px-2 text-[var(--dim)] hover:bg-[var(--chip)] hover:text-[var(--text)]"
        >
          {t("More Windows")} ({hidden.length}) ▾
        </button>
      )}
    </div>
  );
}

const ZONES: { side: DockSide | "center"; zone: string; preview: string }[] = [
  { side: "left", zone: "inset-y-0 left-0 w-1/4", preview: "inset-y-0 left-0 w-1/2" },
  { side: "right", zone: "inset-y-0 right-0 w-1/4", preview: "inset-y-0 right-0 w-1/2" },
  { side: "top", zone: "inset-x-1/4 top-0 h-1/4", preview: "inset-x-0 top-0 h-1/2" },
  { side: "bottom", zone: "inset-x-1/4 bottom-0 h-1/4", preview: "inset-x-0 bottom-0 h-1/2" },
  { side: "center", zone: "inset-1/4", preview: "inset-0" },
];

/**
 * Docking control over a group while a tab is dragged: an edge splits the group and puts the
 * window in a new group on that side, the centre adds it as a tab; the area it would take is
 * highlighted. The zones stay in the page, inert, while no tab is dragged, so that automation
 * finds them where the drag will end.
 */
function DockZones({ group }: { group: number }) {
  const dragging = useApp("draggingWindow");
  const [over, setOver] = useState<string | null>(null);
  return (
    <div aria-hidden={dragging === null || undefined} className={`absolute inset-0 z-20 ${dragging === null ? "pointer-events-none" : ""}`}>
      {dragging !== null && over && <div className={`pointer-events-none absolute border-2 border-[var(--accent)] bg-[var(--accent)] opacity-25 ${ZONES.find((each) => each.side === over)?.preview ?? ""}`} />}
      {ZONES.map(({ side, zone }) => (
        <div
          key={side}
          data-dock={side}
          aria-label={`Dock ${side === "center" ? "as a tab" : side}`}
          onDragOver={(event) => {
            if (!isTabDrag(event)) return;
            event.preventDefault();
            setOver(side);
          }}
          onDragLeave={() => setOver((now) => (now === side ? null : now))}
          onDrop={(event) => {
            event.preventDefault();
            setOver(null);
            const id = draggedWindow(event);
            if (id === null) return dragTab(null);
            if (side === "center") moveTab(id, group);
            else dockTab(id, group, side);
          }}
          className={`absolute ${zone}`}
        />
      ))}
    </div>
  );
}

/**
 * A tabbed group: its tab strip on its top edge and the window of its shown tab. The group of the
 * active window is outlined while there are several. A click in a window that is not the active
 * one makes it active first.
 */
function GroupView({ group, index, share, several, overlay, annotations }: { group: TabGroup; index: number; share: number; several: boolean; overlay: ReactNode; annotations: ReactNode }) {
  const layout = useApp("windowLayout");
  const displayed = useApp("doc");
  const busy = useApp("busy");
  const id = group.active;
  const doc = docOfWindow(layout, id);
  const holdsActive = group.tabs.includes(layout.active ?? -1);
  const current = id === layout.active && doc === displayed;
  const kept = keptWindows();
  const mounted = group.tabs.filter((tab) => tab === id || kept.includes(tab));
  return (
    <section
      aria-label={`Tabbed group ${index + 1}`}
      data-group={group.id}
      data-window={id}
      data-window-doc={doc ?? undefined}
      data-active={current}
      style={{ flexGrow: share, flexBasis: 0 }}
      className={`relative flex min-h-0 min-w-0 flex-col ${several ? `border-2 ${current ? "border-[var(--accent)]" : "border-[var(--border)]"}` : ""}`}
    >
      <TabStrip group={group} index={index} holdsActive={holdsActive} />
      <div
        className="relative min-h-0 flex-1"
        onPointerDownCapture={(event) => {
          if (current || busy) return;
          event.stopPropagation();
          event.preventDefault();
          chooseWindow(id);
        }}
      >
        {mounted.map((tab) => {
          const tabDoc = docOfWindow(layout, tab);
          if (tabDoc === null) return null;
          if (tab === id) return <div key={tab} className="absolute inset-0"><PartWindow doc={tabDoc} window={tab} active={current} overlay={overlay} annotations={annotations} /></div>;
          return (
            <div key={tab} aria-hidden inert data-kept-window={tab} className="pointer-events-none invisible absolute inset-0">
              <PartWindow doc={tabDoc} window={tab} active={false} kept overlay={null} annotations={null} />
            </div>
          );
        })}
        <DockZones group={group.id} />
      </div>
    </section>
  );
}

const paneKey = (pane: Pane): string => ("group" in pane ? `g${pane.group.id}` : `s${groupsOf(pane)[0]?.id ?? 0}`);

/** Groups side by side or one above the other, with a separator between each two that resizes them; `frame` the floating frame, null the main one. */
function PaneView({ pane, path, frame = null, share, several, overlay, annotations }: { pane: Pane; path: number[]; frame?: number | null; share: number; several: boolean; overlay: ReactNode; annotations: ReactNode }) {
  const areaRef = useRef<HTMLDivElement>(null);
  const layout = useApp("windowLayout");
  if ("group" in pane) {
    const index = allGroups(layout).findIndex((group) => group.id === pane.group.id);
    return <GroupView group={pane.group} index={index} share={share} several={several} overlay={overlay} annotations={annotations} />;
  }
  const row = pane.split === "row";
  const drag = (index: number) => (event: ReactPointerEvent<HTMLDivElement>) => {
    const area = areaRef.current;
    if (area) separatorDrag(event, row ? area.clientWidth : area.clientHeight, row, (delta) => resizeWindows(path, index, delta, frame));
  };
  return (
    <div ref={areaRef} data-split={pane.split} style={{ flexGrow: share, flexBasis: 0 }} className={`flex min-h-0 min-w-0 ${row ? "flex-row" : "flex-col"}`}>
      {pane.children.map((child, index) => (
        <Fragment key={paneKey(child)}>
          {index > 0 && (
            <div
              role="separator"
              aria-orientation={row ? "vertical" : "horizontal"}
              aria-label={`Separator ${[...path, index].join(".")}`}
              onPointerDown={drag(index - 1)}
              className={`shrink-0 bg-[var(--border)] hover:bg-[var(--accent)] ${row ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize"}`}
            />
          )}
          <PaneView pane={child} path={[...path, index]} frame={frame} share={pane.sizes[index] ?? 1 / pane.children.length} several={several} overlay={overlay} annotations={annotations} />
        </Fragment>
      ))}
    </div>
  );
}

/**
 * The graphics area, as document area: tabbed groups, each with its own tab strip, side by
 * side or one above the other; or the active window alone once maximized, with Restore at the
 * upper right. What is placed over a window (sketch labels, the view triad, popups at the cursor)
 * goes over the active window only.
 */
export function GraphicsWindows({ overlay, annotations }: { overlay: ReactNode; annotations: ReactNode }) {
  const layout = useApp("windowLayout");
  const displayed = useApp("doc");
  const several = allGroups(layout).length > 1;
  // Maximize belongs to the main frame: while the active window floats, the main frame shows its groups.
  const maximized = layout.maximized && layout.active !== null && frameOfWindow(layout, layout.active) === null ? layout.active : null;
  const doc = maximized === null ? null : docOfWindow(layout, maximized);
  return (
    <div aria-label="Graphics windows" data-maximized={maximized !== null} className="absolute inset-0 flex">
      {maximized !== null && doc !== null ? (
        <section aria-label="Maximized window" data-window={maximized} data-window-doc={doc} data-active={doc === displayed} className="relative min-h-0 min-w-0 flex-1">
          <PartWindow key={maximized} doc={doc} window={maximized} active={doc === displayed} overlay={overlay} annotations={annotations} />
          <button type="button" title={t("Restore")} onClick={restoreMaximized} className="absolute right-1 top-1 z-30 flex items-center gap-1 rounded-[var(--radius-button)] border border-[var(--border)] bg-[var(--panel)] px-2 py-0.5 text-[12px] text-[var(--text)] hover:bg-[var(--hover)]">
            <Icon name="windowTabs" size={14} />
            {t("Restore")}
          </button>
        </section>
      ) : (
        layout.root && <PaneView pane={layout.root} path={[]} share={1} several={several} overlay={overlay} annotations={annotations} />
      )}
      <SavedPictureView over={!!layout.root} />
      {!layout.root && floatsOf(layout).length === 0 && <NoPart />}
      {!layout.root && floatsOf(layout).length > 0 && (
        <p aria-label="Every window floats" className="m-auto text-sm text-[var(--text-dim)]">
          {t("Every window floats. Dock to Main, in the menu of a tab, brings them back.")}
        </p>
      )}
      <FloatFrames several={several} overlay={overlay} annotations={annotations} />
    </div>
  );
}

/** The floating frames, each with its groups and the menus opened in it. */
function FloatFrames({ several, overlay, annotations }: { several: boolean; overlay: ReactNode; annotations: ReactNode }) {
  const layout = useApp("windowLayout");
  const parts = useApp("openParts");
  return (
    <>
      {floatsOf(layout).map((frame) => (
        <FloatHost key={frame.id} frame={frame} title={groupsOf(frame.root).map((group) => windowLabel(layout, parts, group.active)).join(", ")}>
          <div aria-label="Floating graphics windows" data-float-windows={frame.id} className="relative flex min-h-0 flex-1">
            <PaneView pane={frame.root} path={[]} frame={frame.id} share={1} several={several} overlay={overlay} annotations={annotations} />
          </div>
          <div data-busy-blocks className="contents">
            <ContextMenu frame={frame.id} />
          </div>
        </FloatHost>
      ))}
    </>
  );
}

/** The graphics area while no part is open, once the application has started: New and Open. */
function NoPart() {
  const info = useApp("info");
  const busy = useApp("busy");
  const parts = useApp("openParts");
  const input = useRef<HTMLInputElement>(null);
  const recents = useRecent();
  useEffect(() => void refreshRecent(), []);
  if (!info || busy || parts.length > 0) return null;
  const button = "flex items-center gap-1.5 rounded-[var(--radius-button)] border border-[var(--border)] bg-[var(--panel)] px-3 py-1 text-[13px] text-[var(--text)] hover:bg-[var(--hover)]";
  return (
    <section aria-label="No part open" className="flex flex-1 flex-col items-center justify-center gap-3 text-[var(--text-dim)]">
      <p className="text-sm">{t("No part is open.")}</p>
      <div className="flex gap-2">
        <button type="button" className={button} title={t("New (Ctrl+N)")} onClick={() => app.openNewFile()}>
          <Icon name="new" size={16} />
          {t("New")}
        </button>
        <button type="button" className={button} title={t("Open a part file")} onClick={() => (desktop ? openFromDisk() : input.current?.click())}>
          <Icon name="open" size={16} />
          {t("Open")}
        </button>
      </div>
      {recents.length > 0 && (
        <div aria-label="Recent" role="group" className="flex w-[560px] max-w-full flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wide text-[var(--dim)]">
            {t("Recent")}
            <button type="button" className="normal-case hover:text-[var(--text)]" onClick={() => void clearRecent()}>
              {t("Clear List")}
            </button>
          </div>
          <ul className="grid grid-cols-4 gap-2">
            {recents.map((each) => (
              <li key={each.path ?? each.name} className={`group relative flex flex-col items-center gap-1 rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--panel)] p-1.5 ${each.missing ? "opacity-50" : ""}`}>
                <button type="button" title={each.path ?? each.name} aria-label={each.name} disabled={each.missing} className="flex w-full flex-col items-center gap-1 text-[12px] text-[var(--text)] enabled:hover:text-[var(--copper)]" onClick={() => (desktop ? void openRecentPart(each) : input.current?.click())}>
                  {each.thumbnail ? <img src={`data:image/png;base64,${each.thumbnail}`} alt="" width={96} height={96} className="h-24 w-24 rounded-[var(--radius-field)] bg-white" /> : <span className="flex h-24 w-24 items-center justify-center rounded-[var(--radius-field)] bg-[var(--chip)]"><Icon name="open" size={28} /></span>}
                  <span className="w-full truncate text-center">{each.name}</span>
                </button>
                <button type="button" aria-label={`Remove ${each.name} from List`} title={t("Remove from List")} className="absolute right-0.5 top-0.5 hidden rounded-[var(--radius-button)] p-0.5 text-[var(--dim)] hover:bg-[var(--hover)] group-hover:block focus-visible:block" onClick={() => void removeRecent(each)}>
                  <Icon name="cancel" size={12} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept={OPEN_ACCEPT}
        aria-label="Part file to open"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) app.openFile(file);
          event.target.value = "";
        }}
      />
    </section>
  );
}

/** Follows a separator under the pointer, reporting each move as a share of `total` pixels. */
function separatorDrag(event: ReactPointerEvent<HTMLDivElement>, total: number, vertical: boolean, onDelta: (delta: number) => void): void {
  event.preventDefault();
  event.stopPropagation();
  const handle = event.currentTarget;
  handle.setPointerCapture(event.pointerId);
  let last = vertical ? event.clientX : event.clientY;
  const move = (moved: PointerEvent) => {
    const now = vertical ? moved.clientX : moved.clientY;
    if (total > 0 && now !== last) onDelta((now - last) / total);
    last = now;
  };
  const up = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", up);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", up);
}

/**
 * A window of a part: a single view, or the views of its layout in rows and columns with
 * separators. The Work View is outlined and holds what is placed over the window; the other views
 * of the displayed part show `annotations`, what is written over the model without being handled.
 */
/** Over the window of a part displayed before the engine has given anything of it: the window is empty, not showing the part left. */
function PartLoading() {
  return (
    <div role="status" aria-label="Part loading" className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-[var(--text-dim)]">
      {t("Loading the part…")}
    </div>
  );
}

function PartWindow({ doc, window: id, active, kept = false, overlay, annotations }: { doc: number; window: number; active: boolean; kept?: boolean; overlay: ReactNode; annotations: ReactNode }) {
  const layout = useApp("viewLayouts")[id];
  const busy = useApp("busy");
  const showNames = useApp("preferences").showModelViewNames;
  const areaRef = useRef<HTMLDivElement>(null);
  const drawing = useDrawingUi("kept")[doc] !== undefined;
  const loading = useApp("partLoading") === doc && active ? <PartLoading /> : null;
  // A drawing shows its sheet over the scene of its part, which stays mounted for the controller to draw in.
  if (drawing) {
    return (
      <>
        <Viewport doc={doc} window={id} active={active} kept={kept} />
        <DrawingSheetWindow doc={doc} active={active} />
      </>
    );
  }
  if (!splits(layout)) {
    return (
      <>
        <Viewport doc={doc} window={id} active={active} kept={kept} />
        {loading}
        {active && overlay}
      </>
    );
  }
  const drag = (axis: "columns" | "rows", index: number) => (event: ReactPointerEvent<HTMLDivElement>) => {
    const area = areaRef.current;
    if (area) separatorDrag(event, axis === "columns" ? area.clientWidth : area.clientHeight, axis === "columns", (delta) => resizeViews(id, axis, index, delta));
  };
  // Each separator is a track of 4 pixels between the tracks of the views; what no view or separator covers shows the colour of the separators.
  const tracks = (shares: number[]) => shares.map((share) => `minmax(0, ${share}fr)`).join(" 4px ");
  const expanded = layout.expanded;
  const names = viewNames(layout);
  return (
    <div
      ref={areaRef}
      aria-label={kept ? undefined : "Views"}
      data-layout={layout.name}
      data-title={layout.title}
      className="absolute inset-0 grid bg-[var(--border)]"
      style={{ gridTemplateColumns: tracks(layout.columns), gridTemplateRows: tracks(layout.rows) }}
    >
      {expanded === undefined && separatorsOf(layout).map(({ axis, index, along }) => {
        const columns = axis === "columns";
        const line = 2 * (index + 1);
        return (
          <div
            key={`${axis}${index}-${along}`}
            role="separator"
            aria-orientation={columns ? "vertical" : "horizontal"}
            aria-label={`View separator ${columns ? "column" : "row"} ${index + 1}`}
            onPointerDown={drag(axis, index)}
            style={columns ? { gridColumn: line, gridRow: 2 * along + 1 } : { gridRow: line, gridColumn: 2 * along + 1 }}
            className={`${columns ? "cursor-col-resize" : "cursor-row-resize"} hover:bg-[var(--accent)]`}
          />
        );
      })}
      {layout.views.map((view, index) => {
        const cell = cellOf(layout, index);
        const work = index === layout.work;
        // An expanded view covers the whole grid; the others stay mounted beneath it, so that their cameras survive Unexpand.
        const covered = expanded !== undefined && expanded !== index;
        const area = expanded === index ? { gridColumn: "1 / -1", gridRow: "1 / -1", zIndex: 1 } : { gridColumn: `${2 * cell.column + 1} / span ${2 * cell.columns - 1}`, gridRow: `${2 * cell.row + 1} / span ${2 * cell.rows - 1}` };
        return (
          <section
            key={index}
            aria-label={`View ${names[index]}`}
            aria-hidden={covered || undefined}
            data-view-index={index}
            data-standard-view={view}
            data-work={work}
            data-expanded={expanded === index || undefined}
            style={{ ...area, visibility: covered ? "hidden" : undefined }}
            onPointerDownCapture={(event) => active && !busy && !(event.button === 2 && viewPopupApplies()) && chooseWorkView(id, index)}
            className={`relative min-h-0 min-w-0 border bg-[var(--chrome)] ${work && active ? "border-[var(--accent)]" : "border-transparent"}`}
          >
            <Viewport doc={doc} window={id} view={index} active={active && work} kept={kept} annotations={active && !work ? annotations : undefined} />
            {showNames && (
              <span data-view-name className="pointer-events-none absolute bottom-1 left-1 text-[11px] uppercase text-[var(--text-dim)]">
                {shownName(layout, index)}
                {work && <span className="ml-2 font-semibold text-[var(--accent)]">{t("WORK")}</span>}
              </span>
            )}
            {active && work && overlay}
          </section>
        );
      })}
      {loading}
    </div>
  );
}
