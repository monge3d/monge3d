// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import * as app from "../app/controller";
import * as windows from "../app/partWindows";
import { store, useApp, type MenuItem, type Target } from "../app/store";
import { inCategory, QUICKPICK_CATEGORIES, type QuickPickCategory } from "../app/quickPickModel";
import { connectSpaceMouse, setSpaceMouseSettings, spaceMouseSupported, useSpaceMouse } from "../app/spacemouse";
import { assignDevice, AXIS_SPEEDS, capMovementOf, DEVICE_AXES, deviceOf, resetDevices, SENSITIVITIES, SPACE_AXES, type AxisSettings, type CapMovement, type SpaceAxis, type SpaceMouseSettings, type ZoomDirection } from "../viewport/spacemouse";
import { forgetDialogPlaces } from "../app/dialogPlaces";
import { Block, BUTTON_PRIMARY, BUTTON_SECONDARY, BUTTON_TEXT, Check, Choice, CloseButton, Dialog, DialogButtons, Field, INPUT, MENU_CARD, MENU_HEADING, Problem } from "./Dialog";
import { GraphicsCardBlock } from "./GraphicsCardBlock";
import type { SectionColour, ViewSection } from "../viewport/viewtools";
import { splits, viewNames } from "../app/layouts";
import { STANDARD_VIEWS } from "../viewport/views";
import { theme, type Rgb } from "../theme";
import { hexToRgb, rgbToHex } from "../viewport/rendering";
import { Icon, type IconName } from "./icons";
import { LANGUAGE_CHOICES, t, tm } from "../i18n/i18n";
import { iconOfLabel } from "./commandIndex";
import { refusedInConsultation } from "../app/consultation";
import { floatRoot } from "../app/floating";
import type { SketchItem } from "../sketch/editor";
import { entityOf } from "../sketch/model";
import { isDimension } from "../sketch/dimensions";
import { kindOf } from "../sketch/constraints";

const iconOf = (item: MenuItem): IconName | undefined => item.icon ?? iconOfLabel(item.label);

/** The menu of the right mouse button: the default action of the object in bold. Each frame draws the menus opened in it, `frame` null for the main one. */
export function ContextMenu({ frame = null }: { frame?: number | null } = {}) {
  const menu = useApp("menu");
  const mine = menu !== null && (menu.frame ?? null) === frame;
  const consultation = useApp("consultation");
  const list = useRef<HTMLUListElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLUListElement>(null);
  /** The entry whose cascade is open, and where the cascade starts. */
  const [opening, setCascade] = useState<{ items: MenuItem[]; index: number; top: number; left: number } | null>(null);
  const open = menu !== null;
  // A cascade belongs to the menu it was opened from: another menu starts with none.
  const cascade = opening && opening.items === menu?.items ? opening : null;
  useEffect(() => {
    if (!open) return;
    const documentOf = (each: number | null | undefined) => (each === null || each === undefined ? document : (floatRoot(each)?.ownerDocument ?? document));
    const own = documentOf(frame);
    // The frame that draws the menu listens in its document; another frame only when its document is not that one.
    if (!mine && own === documentOf(menu?.frame)) return;
    // A press of any button anywhere else closes the menu; a right press on another object then opens its own.
    const away = (event: PointerEvent) => {
      if ([list, side, bar].some((inside) => inside.current?.contains(event.target as Node))) return;
      if (event.button === 0) app.noteMenuPress();
      app.closeMenu();
    };
    own.addEventListener("pointerdown", away, true);
    return () => own.removeEventListener("pointerdown", away, true);
  }, [open, menu, mine, frame]);
  /** The size the menu took once drawn, which places it before it is painted. */
  const [size, setSize] = useState<{ menu: NonNullable<typeof menu>; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const drawn = list.current ?? bar.current;
    if (menu && drawn) setSize({ menu, width: drawn.offsetWidth, height: drawn.offsetHeight });
  }, [menu]);
  if (!menu || !mine) return null;
  const run = (item: MenuItem) => {
    app.closeMenu();
    item.action?.();
  };
  const host = frame === null ? document.querySelector("main") : floatRoot(frame);
  const view = host?.ownerDocument.defaultView ?? window;
  // A ribbon menu opens above `main`, under its button: the bounds are the window's, not the graphics window's.
  const origin = host?.getBoundingClientRect();
  const minTop = -(origin?.top ?? 0) + 2;
  const minLeft = -(origin?.left ?? 0) + 2;
  const room = view.innerHeight - 4;
  const estimate = menu.items.reduce((sum, item) => sum + (item.separator ? 9 : 22), 10);
  // A menu taller than the window opens in columns: it never scrolls.
  const columns = menu.toolbox ? 1 : Math.max(1, Math.ceil(estimate / room));
  const measured = size?.menu === menu ? size : null;
  const height = measured?.height ?? (menu.toolbox ? menu.toolbox.length * 30 + 8 : Math.ceil(estimate / columns));
  const width = measured?.width ?? (menu.toolbox ? 300 : 240 * columns);
  // Near the bottom or the right edge of the window the menu moves up, or opens to the left of the cursor.
  const top = Math.max(minTop, Math.min(menu.y + 2, minTop + room - height - 2));
  // A menu opened over the graphics window stays inside it, clear of a resource bar on the right; a ribbon menu, above it, keeps the window's bounds.
  const edge = origin && menu.y >= 0 ? origin.width : minLeft + view.innerWidth;
  const left = menu.x + 2 + width > edge - 6 ? Math.max(minLeft, menu.x - 2 - width) : menu.x + 2;
  /** Opens the cascade of `item` beside its row, on the left when the right has no room. */
  const openCascade = (item: MenuItem, index: number, row: HTMLElement) => {
    if (!item.children) return setCascade(null);
    const main = host?.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    const right = box.right - (main?.left ?? 0);
    setCascade({ items: menu.items, index, top: box.top - (main?.top ?? 0) - 4, left: box.right + 210 > view.innerWidth ? Math.max(minLeft, box.left - (main?.left ?? 0) - 210) : right - 2 });
  };
  const withIcons = menu.items.some((item) => !item.separator && !item.heading && iconOf(item));
  const entry = (shown: MenuItem, index: number, inCascade: boolean) => {
    // A cascade stays open to reach: its entries are greyed one by one.
    const refused = shown.children || shown.separator || shown.heading ? null : refusedInConsultation(shown.label, consultation);
    const item = refused ? { ...shown, disabled: true } : shown;
    return item.separator ? (
      <li key={index} role="separator" className="mx-1.5 my-1 break-inside-avoid border-t border-[var(--hairline)]" />
    ) : item.heading ? (
      <li key={index} role="presentation" className={`px-2.5 pb-0.5 pt-1.5 ${MENU_HEADING}`}>
        {t(item.label)}
      </li>
    ) : (
      <li key={index} role="none" className="break-inside-avoid">
        <button
          type="button"
          role="menuitem"
          title={item.title && t(item.title)}
          aria-haspopup={item.children ? "menu" : undefined}
          aria-expanded={item.children ? cascade?.index === index : undefined}
          aria-checked={item.checked === undefined ? undefined : item.checked}
          disabled={item.disabled}
          onMouseEnter={(event) => {
            if (!inCascade) openCascade(item, index, event.currentTarget);
          }}
          onClick={(event) => (item.children ? openCascade(item, index, event.currentTarget) : run(item))}
          className={`flex w-full items-center gap-6 rounded-[var(--radius-field)] px-2.5 py-0.5 text-left enabled:hover:bg-[var(--copper-soft)] disabled:text-[var(--dim)] disabled:opacity-60 [&_svg]:text-[var(--muted)] ${item.primary ? "font-semibold" : ""} ${cascade?.index === index && !inCascade ? "bg-[var(--copper-soft)]" : ""}`}
        >
          <span className="flex flex-1 items-center gap-2">
            {item.checked !== undefined && <span className="inline-block w-4">{item.checked ? "✓" : ""}</span>}
            {iconOf(item) ? <Icon name={iconOf(item)!} size={15} /> : withIcons && <span className="inline-block w-[15px]" />}
            {t(item.label)}
          </span>
          {item.shortcut && <span className="font-[family-name:var(--font-mono)] text-[10.5px] text-[var(--dim)]">{item.shortcut}</span>}
          {item.children && <span className="text-xs text-[var(--dim)]">▸</span>}
        </button>
      </li>
    );
  };
  const opened = cascade ? menu.items[cascade.index]?.children : undefined;
  if (menu.toolbox) return <Toolbox rows={menu.toolbox} at={{ left, top }} box={bar} run={run} />;
  return (
    <>
    {opened && cascade && (
      <ul ref={side} role="menu" aria-label={menu.items[cascade.index]!.label} style={{ left: cascade.left, top: Math.max(minTop, Math.min(cascade.top, minTop + room - opened.reduce((sum, item) => sum + (item.separator ? 9 : 22), 10))) }} className={"absolute z-50 min-w-40 rounded-[var(--radius-menu)] border border-[var(--dialog-border)] bg-[var(--dialog)] p-1 font-[family-name:var(--font-ui)] text-[13px] text-[var(--text)] shadow-[var(--dialog-shadow)]"}>
        {opened.map((item, index) => entry(item, index, true))}
      </ul>
    )}
    {/* A menu over the ribbon goes above it (z-45), except while the Command Finder's results are open: they hang over the menu a found command opens. */}
    <ul ref={list} role="menu" aria-label="Context menu" style={{ left, top, columnCount: columns > 1 ? columns : undefined }} className={`absolute ${top < 0 && !document.querySelector('[role="listbox"][aria-label="Commands found"]') ? "z-[46]" : "z-40"} ${columns > 1 ? "gap-x-1" : ""} min-w-52 rounded-[var(--radius-menu)] border border-[var(--dialog-border)] bg-[var(--dialog)] p-1 font-[family-name:var(--font-ui)] text-[13px] text-[var(--text)] shadow-[var(--dialog-shadow)]`}>
      {menu.items.map((item, index) => entry(item, index, false))}
    </ul>
    </>
  );
}

/** The rows of icons a still click in empty space opens at the cursor; each button names itself in its tooltip. */
function Toolbox({ rows, at, box, run }: { rows: MenuItem[][]; at: { left: number; top: number }; box: RefObject<HTMLDivElement | null>; run: (item: MenuItem) => void }) {
  return (
    <div ref={box} role="toolbar" aria-label="View toolbox" aria-orientation="horizontal" style={at} className="absolute z-40 flex flex-col gap-0.5 rounded-[var(--radius-menu)] border border-[var(--dialog-border)] bg-[var(--dialog)] p-1 text-[var(--text)] shadow-[var(--dialog-shadow)]">
      {rows.map((row, rowIndex) => (
        <div key={rowIndex} role="group" className="flex items-center gap-0.5">
          {row.map((item, index) =>
            item.separator ? (
              <span key={index} role="separator" aria-orientation="vertical" className="mx-0.5 h-5 border-l border-[var(--hairline)]" />
            ) : (
              <button key={index} type="button" aria-label={item.label} aria-pressed={item.checked} title={item.shortcut ? `${item.label} (${item.shortcut})` : item.label} disabled={item.disabled} onClick={() => run(item)} className="rounded-[var(--radius-button)] p-1 enabled:hover:bg-[var(--copper-soft)] disabled:opacity-40 aria-pressed:bg-[var(--active)]">
                {item.icon && <Icon name={item.icon} size={18} />}
              </button>
            ),
          )}
        </div>
      ))}
    </div>
  );
}

/** Where each of the eight entries of a radial menu sits around the press, clockwise from the top. */
const RADIAL_PLACES: [number, number][] = [[0, -1], [0.72, -0.72], [1, 0], [0.72, 0.72], [0, 1], [-0.72, 0.72], [-1, 0], [-0.72, -0.72]];
const RADIAL_RADIUS = 64;
/** An entry grows away from the centre: those on the right start at their place, those on the left end at it. */
const RADIAL_ANCHOR = ["-translate-x-1/2", "", "", "", "-translate-x-1/2", "-translate-x-full", "-translate-x-full", "-translate-x-full"];

/**
 * Radial menu, held open by the right button: releasing over an entry runs it, releasing
 * at the centre closes it. It takes no pointer events itself: the graphics window reports the movement.
 */
export function RadialMenu() {
  const radial = useApp("radial");
  if (!radial) return null;
  return (
    <div role="menu" aria-label={`Radial menu: ${radial.title}`} style={{ left: radial.x, top: radial.y }} className="pointer-events-none absolute z-40 h-px w-px font-[family-name:var(--font-ui)] text-xs text-[var(--text)]">
      <span className="absolute -left-1.5 -top-1.5 h-3 w-3 rounded-full border border-[var(--copper)] bg-[var(--dialog)]" />
      {radial.items.map((item, index) =>
        item ? (
          <span
            key={index}
            role="menuitem"
            aria-disabled={item.disabled}
            data-active={radial.active === index}
            style={{ left: RADIAL_PLACES[index]![0] * RADIAL_RADIUS, top: RADIAL_PLACES[index]![1] * RADIAL_RADIUS }}
            className={`absolute ${RADIAL_ANCHOR[index]} -translate-y-1/2 whitespace-nowrap rounded-[var(--radius-button)] border px-2 py-1 shadow-[var(--dialog-shadow)] ${radial.active === index ? "border-[var(--copper)] bg-[var(--chip)]" : "border-[var(--dialog-border)] bg-[var(--dialog)]"} ${item.disabled ? "text-[var(--dim)] opacity-60" : ""}`}
          >
            {item.label}
          </span>
        ) : null,
      )}
    </div>
  );
}

function targetIcon(target: Target): IconName {
  return target.kind === "component" ? "assembly" : target.kind === "feature" ? "feature" : target.kind === "body" ? "body" : target.kind === "edge" ? "line" : target.kind === "vertex" ? "point" : target.kind === "datum" ? "datum" : target.kind === "sketch" ? "sketch" : "top";
}

const CATEGORY_ICONS: Record<QuickPickCategory, IconName> = { all: "top", construction: "datum", feature: "feature", body: "body", component: "assembly" };

/** QuickPick: the objects under the cursor, to choose one from. */
export function QuickPick() {
  const quickPick = useApp("quickPick");
  if (!quickPick?.open) return null;
  return <QuickPickWindow key={`${quickPick.x},${quickPick.y}`} quickPick={quickPick} />;
}

/** The icon of an object of the sketch, a constraint or a dimension in the Pick List. */
function sketchPickIcon(item: SketchItem): IconName {
  const data = store.get().sketch?.data;
  if (!data) return "top";
  if (item.kind === "entity") {
    const type = entityOf(data, item.id)?.type;
    return type === "point" ? "point" : type === "arc" ? "arc" : type === "circle" ? "circle" : "line";
  }
  const constraint = data.constraints.find((other) => other.id === item.id) ?? data.references.find((other) => other.id === item.id);
  if (!constraint || isDimension(constraint)) return "dimension";
  return kindOf(constraint.type) ?? "constraints";
}

/** The Pick List of a sketch: everything is a construction object, so there is no category to choose. */
function SketchPickList({ items }: { items: SketchItem[] }) {
  return (
    <ol className="max-h-80 overflow-auto">
      {items.map((item, index) => (
        <li key={`${item.kind}-${item.id}`}>
          <button
            type="button"
            onMouseEnter={() => app.sketchHover(item)}
            onMouseLeave={() => app.sketchHover(null)}
            onClick={() => app.sketchQuickPickChoose(item)}
            className="flex w-full items-center gap-2 px-2 py-0.5 text-left hover:bg-[var(--row-preselected)]"
          >
            <span className="w-4 text-right text-[var(--text-dim)]">{index + 1}</span>
            <Icon name={sketchPickIcon(item)} size={14} />
            {app.describeSketchPick(item)}
          </button>
        </li>
      ))}
    </ol>
  );
}

function QuickPickWindow({ quickPick }: { quickPick: NonNullable<ReturnType<typeof store.get>["quickPick"]> }) {
  const [category, setCategory] = useState<QuickPickCategory>("all");
  const listed = quickPick.candidates.filter((target) => inCategory(target, category));
  if (quickPick.sketch) {
    return (
      <div role="dialog" aria-label="Pick List" style={{ left: quickPick.x + 14, top: quickPick.y + 14 }} className={`absolute z-40 w-80 overflow-hidden text-[13px] ${MENU_CARD}`}>
        <p className={`px-2.5 pb-0.5 pt-1.5 ${MENU_HEADING}`}>{t("Pick List")}</p>
        <SketchPickList items={quickPick.sketch} />
      </div>
    );
  }
  return (
    <div role="dialog" aria-label="Pick List" style={{ left: quickPick.x + 14, top: quickPick.y + 14 }} className={`absolute z-40 w-80 overflow-hidden text-[13px] ${MENU_CARD}`}>
      <p className={`px-2.5 pb-0.5 pt-1.5 ${MENU_HEADING}`}>{t("Pick List")}</p>
      <div role="toolbar" aria-label="Pick List categories" className="flex gap-0.5 border-b border-[var(--border)] px-1 py-0.5">
        {QUICKPICK_CATEGORIES.map(([value, label]) => (
          <button
            key={value}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={category === value}
            disabled={value !== "all" && !quickPick.candidates.some((target) => inCategory(target, value))}
            onClick={() => setCategory(value)}
            className={`rounded-[var(--radius-button)] p-1 disabled:opacity-30 ${category === value ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}
          >
            <Icon name={CATEGORY_ICONS[value]} size={14} />
          </button>
        ))}
      </div>
      <ol className="max-h-80 overflow-auto">
        {listed.map((target, index) => (
          <li key={`${target.kind}-${target.kind === "component" ? target.path.join("/") : target.id}`}>
            <button
              type="button"
              onMouseEnter={() => app.hoverTarget(target)}
              onMouseLeave={() => app.hoverTarget(null)}
              onClick={() => app.quickPickChoose(target)}
              className="flex w-full items-center gap-2 px-2 py-0.5 text-left hover:bg-[var(--row-preselected)]"
            >
              <span className="w-4 text-right text-[var(--text-dim)]">{index + 1}</span>
              <Icon name={targetIcon(target)} size={14} />
              {app.describeTarget(target)}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The toolbar Monge3D shows beside a selected object of the model, with what is most often done to it. */
export function ShortcutToolbar() {
  const at = useApp("shortcutAt");
  const selection = useApp("selection");
  const command = useApp("command");
  const sketch = useApp("sketch");
  const busy = useApp("busy");
  const measure = useApp("measure");
  const assemblyDialog = useApp("assemblyDialog");
  const quickPick = useApp("quickPick");
  const rotationPicking = useApp("rotationPicking");
  const sectionPicking = useApp("sectionPicking");
  const viewMode = useApp("viewMode");
  const document = useApp("document");
  // Read so that the buttons follow the assembly, the features and the needs of the part.
  useApp("assembly");
  useApp("wire");
  const target = selection.at(-1);
  const drawing = Boolean((document as { drawing?: unknown } | null)?.drawing);
  if (!at || !target || command || sketch || measure || assemblyDialog || quickPick?.open || rotationPicking || sectionPicking || viewMode || drawing || selection.length !== 1) return null;
  const entries = app.shortcutBar(target);
  if (entries.length === 0) return null;
  const wait = "Wait for the part to update";
  return (
    <div role="toolbar" aria-label="Shortcut toolbar" aria-busy={busy} style={{ left: at.x + 16, top: Math.max(4, at.y - 48) }} className={`absolute z-10 flex items-center gap-0.5 px-1 py-0.5 ${MENU_CARD}`}>
      {entries.map((entry) => (
        <button key={entry.label} type="button" aria-label={entry.label} title={busy ? `${entry.label}: ${wait}` : entry.disabled ? `${entry.label}: ${entry.disabled}` : entry.label} disabled={busy || entry.disabled !== undefined} onClick={() => app.runShortcut(entry, target)} className="rounded-[var(--radius-button)] p-1 enabled:hover:bg-[var(--hover)] disabled:opacity-40">
          <Icon name={entry.icon} size={18} />
        </button>
      ))}
    </div>
  );
}


/** A question asked before something that destroys work. */
export function Confirm() {
  const confirm = useApp("confirm");
  if (!confirm) return null;
  const close = () => store.set({ confirm: null });
  return (
    <div role="alertdialog" aria-label={confirm.title} className="absolute left-1/2 top-20 z-50 w-[26rem] -translate-x-1/2 overflow-hidden rounded-[var(--radius-dialog)] border border-[var(--dialog-border)] bg-[var(--dialog)] text-[13px] text-[var(--text)] shadow-[var(--dialog-shadow)] [font-family:var(--font-ui)]">
      <p className="px-3.5 pt-3 text-[15px] font-semibold">{t(confirm.title)}</p>
      <p className="px-3.5 pt-2">{tm(confirm.message)}</p>
      {confirm.lines.length > 0 && (
        <ul aria-label={confirm.listLabel ?? "Dependent features"} className="mx-3 mt-2 max-h-40 overflow-y-auto rounded-[var(--radius-group)] bg-[var(--surface)] px-2.5 py-1.5 text-[13px]">
          {confirm.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex justify-end gap-1.5 border-t border-[var(--hairline)] bg-[var(--dialog-footer)] px-3 py-2.5">
        <button type="button" aria-label="Cancel" className={BUTTON_TEXT} onClick={close}>
          {t("Cancel")}
        </button>
        {confirm.other && (
          <button
            type="button"
            className={BUTTON_SECONDARY}
            onClick={() => {
              close();
              confirm.other!.action();
            }}
          >
            {t(confirm.other.label)}
          </button>
        )}
        <button
          type="button"
          autoFocus
          className={BUTTON_PRIMARY}
          onClick={() => {
            close();
            confirm.action();
          }}
        >
          {t(confirm.accept)}
        </button>
      </div>
    </div>
  );
}

/** A refusal the user must see. */
export function Alert() {
  const alert = useApp("alert");
  if (!alert) return null;
  return (
    <div role="alertdialog" aria-label="Alert" className="absolute left-1/2 top-20 z-50 w-96 -translate-x-1/2 overflow-hidden rounded-[var(--radius-dialog)] border border-[var(--error)] bg-[var(--dialog)] text-[13px] text-[var(--text)] shadow-[var(--dialog-shadow)] [font-family:var(--font-ui)]">
      <p className="px-3.5 pt-3">{tm(alert)}</p>
      <div className="mt-3 flex justify-end gap-1.5 border-t border-[var(--hairline)] bg-[var(--dialog-footer)] px-3 py-2.5">
        <button type="button" autoFocus className={BUTTON_PRIMARY} onClick={() => store.set({ alert: null })}>
          {t("OK")}
        </button>
      </div>
    </div>
  );
}

/** What is chosen once and remembered from one visit to the next. */
export function PreferencesDialog() {
  const open = useApp("preferencesOpen");
  const preferences = useApp("preferences");
  if (!open) return null;
  const close = () => app.togglePreferences(false);
  return (
    <Dialog title="Preferences" width={460} onClose={close} footer={<CloseButton onClose={close} />}>
      <Block title="User Interface">
        <Field label="Language">
          <Choice label="Language" value={preferences.language} options={LANGUAGE_CHOICES} onChange={(language) => app.setPreferences({ language })} />
        </Field>
        <Field label="Theme">
          <Choice label="Theme" value={preferences.theme} options={[["dark", "Dark"], ["light", "Light"], ["blueprint", "Prussian Blue"], ["paper", "Drafting Paper"]]} onChange={(theme) => app.setPreferences({ theme })} />
        </Field>
      </Block>
      <Block title="Mouse">
        <Field label="Zoom In">
          <Choice label="Zoom In" value={preferences.wheelZoomIn} options={[["away", "Wheel Away from You"], ["toward", "Wheel Toward You"]]} onChange={(wheelZoomIn) => app.setPreferences({ wheelZoomIn })} />
        </Field>
        <Check label="Ctrl+double-click fits the view" checked={preferences.ctrlDoubleClickFit} onChange={(ctrlDoubleClickFit) => app.setPreferences({ ctrlDoubleClickFit })} />
      </Block>
      <Block title="Assemblies">
        <Check label="Emphasize Work Part" checked={preferences.emphasizeWorkPart} onChange={(emphasizeWorkPart) => app.setPreferences({ emphasizeWorkPart })} />
        <Check label="Display As Entire Part" checked={preferences.displayAsEntirePart} onChange={(displayAsEntirePart) => app.setPreferences({ displayAsEntirePart })} />
      </Block>
      <Block title={t("Resource Bar")}>
        <Field label="Dock">
          <Choice label="Resource Bar" value={preferences.resourceBarSide} options={[["left", "Left"], ["right", "Right"]]} onChange={(resourceBarSide) => app.setPreferences({ resourceBarSide })} />
        </Field>
      </Block>
      <Block title="Names / Borders">
        <Check label="Show Model View Names" checked={preferences.showModelViewNames} onChange={(showModelViewNames) => app.setPreferences({ showModelViewNames })} />
      </Block>
      <Block title="Dialogs">
        <div className="flex items-center justify-between gap-2 px-1.5 text-[13px]">
          <span className="text-[var(--muted)]">{t("Dialog Places")}</span>
          <button type="button" onClick={() => (forgetDialogPlaces(), store.set({ status: "Dialogs open at the top left corner of the graphics window again" }))} className={BUTTON_SECONDARY}>
            {t("Reset")}
          </button>
        </div>
      </Block>
      <GraphicsCardBlock />
      {spaceMouseSupported() && <SpaceMouseBlock />}
    </Dialog>
  );
}

/** Offered only where the browser has WebHID: elsewhere a SpaceMouse cannot be read without its driver. Laid out as 3Dconnexion's own settings. */
function SpaceMouseBlock() {
  const { device, settings, problem } = useSpaceMouse();
  const set = (patch: Partial<SpaceMouseSettings>) => setSpaceMouseSettings({ ...settings, ...patch });
  const setRow = (axis: SpaceAxis, patch: Partial<AxisSettings>) => set({ axes: { ...settings.axes, [axis]: { ...settings.axes[axis], ...patch } } });
  const heading = "px-1.5 pt-1 text-[12px] font-medium text-[var(--text-dim)]";
  return (
    <Block title="3D Mouse (SpaceMouse)">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1.5 text-[13px]">
        <span aria-label="SpaceMouse Device" className="truncate text-[var(--text-dim)]">
          {device ?? t("None connected")}
        </span>
        <button type="button" onClick={() => void connectSpaceMouse()} className="shrink-0 rounded-[var(--radius-button)] bg-[var(--chip)] px-2.5 py-0.5 enabled:hover:bg-[var(--chip-hover)] text-[13px]">
          {device ? t("Change SpaceMouse…") : t("Connect SpaceMouse…")}
        </button>
      </div>
      <Problem text={problem} />
      <Field label="Sensitivity">
        <Choice label="SpaceMouse Sensitivity" value={String(settings.sensitivity)} options={SENSITIVITIES.map((value) => [String(value), `${value}x`])} onChange={(value) => set({ sensitivity: Number(value) })} />
      </Field>
      <div className={heading}>{t("Navigation")}</div>
      <Check label="Pan/Zoom" checked={settings.panZoom} onChange={(panZoom) => set({ panZoom })} />
      <Check label="Rotation" checked={settings.rotation} onChange={(rotation) => set({ rotation })} />
      <Check label="Dominant" checked={settings.dominant} onChange={(dominant) => set({ dominant })} />
      <Check label="Show Rotation Center" checked={settings.showCenter} onChange={(showCenter) => set({ showCenter })} />
      <div className={heading} id="spacemouse-zoom-direction">
        {t("Zoom Direction")}
      </div>
      <div role="radiogroup" aria-labelledby="spacemouse-zoom-direction" className="flex gap-4 px-1.5 text-[13px]">
        {ZOOM_DIRECTIONS.map(([direction, label]) => (
          <label key={direction} className={`flex items-center gap-1.5 ${settings.panZoom ? "" : "text-[var(--text-dim)]"}`}>
            <input type="radio" name="spacemouse-zoom-direction" disabled={!settings.panZoom} checked={settings.zoomDirection === direction} onChange={() => set({ zoomDirection: direction })} />
            {t(label)}
          </label>
        ))}
      </div>
      <div role="table" aria-label="SpaceMouse Axes" className="grid grid-cols-[28px_1fr_auto_auto_52px_auto] items-center gap-x-1 gap-y-0.5 px-1.5 text-[12px]">
        <div role="row" className="contents">
          <span role="columnheader" className="col-span-2 text-[12px] text-[var(--text-dim)]">
            {t("Axis")}
          </span>
          <span role="columnheader" className="text-[12px] text-[var(--text-dim)]">
            {t("Device axis")}
          </span>
          <span role="columnheader" className="text-[12px] text-[var(--text-dim)]">
            {t("Enabled")}
          </span>
          <span role="columnheader" className="text-center text-[12px] text-[var(--text-dim)]">
            {t("Speed")}
          </span>
          <span role="columnheader" className="text-[12px] text-[var(--text-dim)]">
            {t("Reversed")}
          </span>
        </div>
        {SPACE_AXES.map(({ axis, label, translation }) => {
          const row = settings.axes[axis];
          const live = translation ? settings.panZoom : settings.rotation;
          const dim = live ? "" : "text-[var(--text-dim)]";
          return (
            <div role="row" key={axis} className="contents">
              <span role="cell" className={`flex ${dim}`}>
                <CapIcon movement={capMovementOf(axis, settings.zoomDirection)} />
              </span>
              <span role="rowheader" className={`whitespace-nowrap ${dim}`}>
                {t(label)}
              </span>
              <span role="cell" className="flex">
                <select aria-label={`${label} Device Axis`} value={deviceOf(settings, axis)} onChange={(event) => setSpaceMouseSettings(assignDevice(settings, axis, Number(event.target.value)))} className="rounded-[var(--radius-field)] border border-[var(--border)] bg-[var(--panel)] px-1 py-0 text-[12px]">
                  {DEVICE_AXES.map((name, index) => (
                    <option key={name} value={index}>
                      {name}
                    </option>
                  ))}
                </select>
              </span>
              <span role="cell" className="flex justify-center">
                <input type="checkbox" aria-label={`${label} Enabled`} disabled={!live} checked={row.enabled} onChange={(event) => setRow(axis, { enabled: event.target.checked })} />
              </span>
              <span role="cell" className="flex">
                <input type="range" aria-label={`${label} Speed`} min={0} max={AXIS_SPEEDS.length - 1} step={1} disabled={!live || !row.enabled} value={AXIS_SPEEDS.indexOf(row.speed as (typeof AXIS_SPEEDS)[number])} title={`${row.speed}x`} onChange={(event) => setRow(axis, { speed: AXIS_SPEEDS[event.target.valueAsNumber] })} className="w-[52px]" />
              </span>
              <span role="cell" className="flex justify-center">
                <input type="checkbox" aria-label={`${label} Reversed`} disabled={!live || !row.enabled} checked={row.reversed} onChange={(event) => setRow(axis, { reversed: event.target.checked })} />
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex justify-end px-1.5">
        <button type="button" onClick={() => setSpaceMouseSettings(resetDevices(settings))} className="rounded-[var(--radius-button)] bg-[var(--chip)] px-2.5 py-0.5 enabled:hover:bg-[var(--chip-hover)] text-[13px]">
          {t("Reset Axes")}
        </button>
      </div>
    </Block>
  );
}

const ZOOM_DIRECTIONS: [ZoomDirection, string][] = [
  ["forwardBack", "Forward/Back"],
  ["upDown", "Up/Down"],
];

/** The cap of the SpaceMouse and how it is moved, drawn as 3Dconnexion's settings draw each axis. */
function CapIcon({ movement }: { movement: CapMovement }) {
  const arrow = "fill-none stroke-current stroke-[1.3]";
  const head = "fill-current";
  return (
    <svg viewBox="0 0 28 22" width={28} height={22} aria-hidden="true" data-movement={movement}>
      <g className="fill-none stroke-current opacity-60">
        <ellipse cx="14" cy="9" rx="6" ry="2" />
        <path d="M8 9 C8.8 11.5 8.8 13.5 8 16 C10 18 18 18 20 16 C19.2 13.5 19.2 11.5 20 9" />
      </g>
      {movement === "slide" && (
        <>
          <path className={arrow} d="M2.5 12.5 H7 M21 12.5 H25.5" />
          <path className={head} d="M0.5 12.5 L3.5 10 V15 Z M27.5 12.5 L24.5 10 V15 Z" />
        </>
      )}
      {movement === "push" && (
        <>
          <path className={arrow} d="M14 7.5 V3.5 M14 11 V14.5" />
          <path className={head} d="M14 1 L11.5 4 H16.5 Z M14 17 L11.5 14 H16.5 Z" />
        </>
      )}
      {movement === "lift" && (
        <>
          <path className={arrow} d="M14 6.5 V3 M14 17.5 V19.5" />
          <path className={head} d="M14 0.5 L11.5 3.5 H16.5 Z M14 22 L11.5 19 H16.5 Z" />
        </>
      )}
      {movement === "tilt" && (
        <>
          <path className={arrow} d="M11 5.5 C12.5 2.5 17 3 15 9.5 V12.5" />
          <path className={head} d="M15 15.5 L12.5 12 H17.5 Z" />
        </>
      )}
      {movement === "roll" && (
        <>
          <path className={arrow} d="M4.5 8 C8 1.5 20 1.5 23 7" />
          <path className={head} d="M24.5 10 L20.5 7.5 L24.5 5.5 Z" />
        </>
      )}
      {movement === "spin" && (
        <>
          <path className={arrow} d="M19.5 12 C24 13.5 22 18.5 15.5 19" />
          <path className={head} d="M12.5 19 L16 16.5 V21.5 Z" />
        </>
      )}
    </svg>
  );
}

/** Edit Background: plain or graduated, applied as the colours change. A colour never set follows the theme. */
export function BackgroundDialog() {
  const open = useApp("backgroundOpen");
  const background = useApp("background");
  useApp("preferences");
  if (!open) return null;
  const close = () => app.toggleBackgroundDialog(false);
  const { backgroundTop, backgroundBottom } = theme().graphics;
  const colour = (label: string, value: Rgb, key: "top" | "bottom" | "plain") => (
    <Field label={label}>
      <input type="color" aria-label={label} value={rgbToHex(value)} onChange={(event) => app.setBackground({ [key]: hexToRgb(event.target.value) })} className="h-6 w-16 cursor-pointer rounded-[var(--radius-field)] border border-[var(--border)] bg-[var(--panel)]" />
    </Field>
  );
  return (
    <Dialog title="Edit Background" onClose={close} footer={<CloseButton onClose={close} />}>
      <Block title="Shaded Views">
        <Field label="Type">
          <Choice label="Background type" value={background.kind} options={[["graduated", "Graduated"], ["plain", "Plain"]]} onChange={(kind) => app.setBackground({ kind })} />
        </Field>
        {background.kind === "graduated" ? (
          <>
            {colour("Top", background.top ?? backgroundTop, "top")}
            {colour("Bottom", background.bottom ?? backgroundBottom, "bottom")}
          </>
        ) : (
          colour("Plain Color", background.plain ?? backgroundBottom, "plain")
        )}
        <div className="flex justify-end px-1.5">
          <button type="button" onClick={() => app.setBackground({ top: null, bottom: null, plain: null })} className="rounded-[var(--radius-button)] bg-[var(--chip)] px-2.5 py-0.5 enabled:hover:bg-[var(--chip-hover)] text-[13px] hover:bg-[var(--hover)]">
            {t("Default Graduated Colors")}
          </button>
        </div>
      </Block>
    </Dialog>
  );
}

/** Save View As: the Work View kept under a name with the part; a name already given replaces that view, as Replace View does. */
export function SaveViewDialog() {
  const name = useApp("savingView");
  useApp("namedViews");
  if (name === null) return null;
  const close = () => app.openSaveView(false);
  const taken = app.namedViews().some((view) => view.name.toLowerCase() === name.trim().toLowerCase());
  const ok = () => void app.saveNamedView(name);
  return (
    <Dialog title="Save View As" onClose={close} onSubmit={ok} footer={<DialogButtons complete={name.trim() !== ""} okLabel={taken ? "Replace" : "OK"} onOk={ok} onCancel={close} />}>
      <Block title="View">
        <Field label="Name">
          <input aria-label="View name" autoFocus value={name} onChange={(event) => store.set({ savingView: event.target.value })} className={INPUT} />
        </Field>
        {taken && <p className="px-1.5 text-[12px] text-[var(--text-dim)]">{t("Name in use: replaced")}</p>}
      </Block>
    </Dialog>
  );
}

/** Save Layout As: the layout of the displayed part kept under a name, with the camera of each view; a name already given is replaced. */
export function SaveLayoutDialog() {
  const name = useApp("savingLayout");
  if (name === null) return null;
  const close = () => windows.openSaveLayout(false);
  const taken = windows.savedLayouts().some((layout) => layout.name.toLowerCase() === name.trim().toLowerCase());
  const ok = () => void windows.saveLayout(name);
  return (
    <Dialog title="Save Layout As" onClose={close} onSubmit={ok} footer={<DialogButtons complete={name.trim() !== ""} okLabel={taken ? "Replace" : "OK"} onOk={ok} onCancel={close} />}>
      <Block title="Layout">
        <Field label="Name">
          <input aria-label="Layout name" autoFocus value={name} onChange={(event) => store.set({ savingLayout: event.target.value })} className={INPUT} />
        </Field>
        {taken && <p className="px-1.5 text-[12px] text-[var(--text-dim)]">{t("Name in use: replaced")}</p>}
      </Block>
    </Dialog>
  );
}

/**
 * Replace View: the view of the layout to replace (the Work View at first; a click in a view picks
 * it too), then what replaces it among the standard views and those saved with the part, and Fit View.
 */
export function ReplaceViewDialog() {
  const state = useApp("replacingView");
  const layouts = useApp("viewLayouts");
  const saved = useApp("namedViews");
  if (!state) return null;
  // Layouts belong to windows, not parts: a New Window of a part has its own.
  const layout = layouts[state.window];
  const names = splits(layout) ? viewNames(layout) : ["Work View"];
  const close = () => windows.openReplaceView(false);
  const set = (patch: Partial<typeof state>) => store.set({ replacingView: { ...state, ...patch } });
  const options: [string, string][] = [...STANDARD_VIEWS.map(({ view, label }): [string, string] => [`view:${view}`, label]), ...saved.map((view): [string, string] => [`saved:${view.name}`, view.name])];
  return (
    <Dialog title="Replace View" onClose={close} onSubmit={() => windows.confirmReplaceView()} footer={<DialogButtons complete onOk={() => windows.confirmReplaceView()} onApply={() => windows.confirmReplaceView(true)} onCancel={close} />}>
      <Block title={t("View to Replace")}>
        <Field label="View">
          <Choice label="View to Replace" value={String(state.target)} options={names.map((name, index): [string, string] => [String(index), name])} onChange={(target) => set({ target: Number(target) })} />
        </Field>
      </Block>
      <Block title="Replace View with">
        <div role="listbox" aria-label="Replace View with" className="flex max-h-48 flex-col overflow-y-auto px-1.5 text-[13px]">
          {options.map(([value, label]) => (
            <div key={value} role="option" aria-selected={state.by === value} onClick={() => set({ by: value })} onDoubleClick={() => (set({ by: value }), windows.confirmReplaceView())} className={`cursor-default rounded-[var(--radius-row)] px-1 py-0.5 ${state.by === value ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
              {label}
            </div>
          ))}
        </div>
        <Check label="Fit View" checked={state.fit} onChange={(fit) => set({ fit })} />
      </Block>
    </Dialog>
  );
}

const SMALL_BUTTON = "h-6 rounded-[var(--radius-button)] border border-[var(--border)] bg-[var(--panel)] px-2 text-[13px] hover:bg-[var(--hover)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--active)]";

const toRgb = (colour: [number, number, number]): Rgb => colour.map((channel) => Math.round(channel * 255)) as unknown as Rgb;
const fromHex = (text: string): [number, number, number] | null => {
  const rgb = hexToRgb(text);
  return rgb ? (rgb.map((channel) => Math.round((channel / 255) * 1000) / 1000) as [number, number, number]) : null;
};

/** Color Option and colour swatch of the cap and of the section curves. */
function SectionColourRow({ label, value, onChange }: { label: string; value: SectionColour; onChange(value: SectionColour): void }) {
  return (
    <>
      <Field label="Color Option">
        <Choice<"body" | "specify"> label={`${label} Color Option`} value={value === "body" ? "body" : "specify"} options={[["body", "Body Color"], ["specify", "Specify Color"]]} onChange={(option) => onChange(option === "body" ? "body" : [1, 0.55, 0.1])} />
      </Field>
      {value !== "body" && (
        <Field label={`${label} Color`}>
          <input type="color" aria-label={`${label} Color`} value={rgbToHex(toRgb(value))} onChange={(event) => { const chosen = fromHex(event.target.value); if (chosen) onChange(chosen); }} className="h-6 w-16 cursor-pointer rounded-[var(--radius-field)] border border-[var(--border)] bg-[var(--panel)]" />
        </Field>
      )}
    </>
  );
}

/**
 * View Section dialog (Edit Section, Ctrl+H) on the work section: One Plane, Two Parallel
 * Planes or Box; the plane set by the X, Y and Z of a reference, by an object or through a point;
 * the cap and the section curves; and the sections saved with the part.
 */
export function SectionDialog() {
  const open = useApp("sectionOpen");
  const section = useApp("clipSection");
  const picking = useApp("sectionPicking");
  const orientation = useApp("sectionOrientation");
  const saved = useApp("sections");
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  if (!open || !section) return null;
  const close = () => app.closeSection(false);
  const set = app.updateSection;
  const range = app.sectionRange();
  const number = (label: string, value: number, apply: (value: number) => void, positive = false) => (
    <input aria-label={label} type="number" step={step} value={value} onChange={(event) => { const given = event.target.valueAsNumber; if (Number.isFinite(given) && (!positive || given > 0)) apply(given); }} className={`${INPUT} w-24 text-right`} />
  );
  const sliderLow = Math.min(range.low - (section.type === "one" ? 0 : 0), section.offset);
  const sliderHigh = Math.max(range.high + (section.type === "one" ? 0 : section.thickness), section.offset);
  const saveName = name.trim() || section.name;
  return (
    <Dialog title="View Section" onClose={close} width={320} footer={<DialogButtons complete onOk={() => app.closeSection(true)} onApply={app.applySection} onCancel={close} />}>
      <Block title="Type">
        <Choice<ViewSection["type"]> label="Section type" value={section.type} options={[["one", "One Plane"], ["two", "Two Parallel Planes"], ["box", "Box"]]} onChange={app.setSectionType} />
      </Block>
      <Block title="Section Plane">
        <Field label="Orientation">
          <Choice<typeof orientation> label="Section orientation" value={orientation} options={[["absolute", "Absolute"], ["wcs", "WCS"], ["screen", "Screen"]]} onChange={(sectionOrientation) => store.set({ sectionOrientation })} />
        </Field>
        <div className="flex gap-1 px-1.5">
          {(["x", "y", "z"] as const).map((axis) => (
            <button key={axis} type="button" title={`Set plane to ${axis.toUpperCase()}: its normal along the ${axis.toUpperCase()} axis of the orientation, through its origin`} onClick={() => app.setSectionPlane(axis)} className={SMALL_BUTTON}>
              {axis.toUpperCase()}
            </button>
          ))}
          <button type="button" title={t("Alternate Plane")} onClick={app.alternateSectionPlane} className={SMALL_BUTTON}>
            {t("Alternate Plane")}
          </button>
        </div>
        <div className="flex flex-wrap gap-1 px-1.5">
          <button type="button" aria-pressed={picking === "direction"} title={t("Specify Plane")} onClick={() => app.pickForSection("direction")} className={SMALL_BUTTON}>
            {t("Specify Plane")}
          </button>
          <button type="button" aria-pressed={picking === "origin"} title={t("Specify Origin")} onClick={() => app.pickForSection("origin")} className={SMALL_BUTTON}>
            {t("Specify Origin")}
          </button>
          <button type="button" title={t("Reverse Direction")} onClick={app.reverseSection} className={SMALL_BUTTON}>
            {t("Reverse Direction")}
          </button>
        </div>
        {picking && <p className="px-1.5 text-xs text-[var(--text-dim)]">{picking === "origin" ? t("Select Point") : t("Select Face, Edge or Circle")}</p>}
        <p data-testid="section-plane" className="px-1.5 text-xs text-[var(--text-dim)]">
          {t("Normal")} {section.normal.map((value) => Math.round(value * 1000) / 1000 + 0).join(", ")} {t("through")} {section.origin.map((value) => Math.round(value * 100) / 100 + 0).join(", ")}
        </p>
      </Block>
      <Block title="Offset">
        <input aria-label="Section slider" type="range" min={sliderLow} max={sliderHigh} step={(sliderHigh - sliderLow) / 200 || 1} value={section.offset} onChange={(event) => set({ offset: Math.round(event.target.valueAsNumber * 100) / 100 })} className="mx-1.5 w-[calc(100%-12px)]" />
        <Field label="Offset">{number("Section offset", section.offset, (offset) => set({ offset }))}</Field>
        <Field label="Step">
          <input aria-label="Section step" type="number" min={0} step="any" value={step} onChange={(event) => event.target.valueAsNumber > 0 && setStep(event.target.valueAsNumber)} className={`${INPUT} w-24 text-right`} />
        </Field>
      </Block>
      {section.type !== "one" && (
        <Block title={section.type === "two" ? "Second Plane" : "Box"}>
          <Field label="Thickness">{number("Section thickness", section.thickness, (thickness) => set({ thickness }), true)}</Field>
          {section.type === "box" && (
            <>
              <Field label="Width">{number("Box width", section.size[0], (width) => set({ size: [width, section.size[1]] }), true)}</Field>
              <Field label="Height">{number("Box height", section.size[1], (height) => set({ size: [section.size[0], height] }), true)}</Field>
            </>
          )}
        </Block>
      )}
      <Block title="Display Settings" memory="section-display" collapsed>
        <Check label="Show Manipulator" checked={section.manipulator} onChange={(manipulator) => set({ manipulator })} />
        <div className="px-1.5">
          <button type="button" onClick={app.orientViewToSection} className={SMALL_BUTTON}>
            {t("Orient View to Plane")}
          </button>
        </div>
      </Block>
      <Block title="Cap Settings" memory="section-cap">
        <Check label="Show Cap" checked={section.cap.show} onChange={(show) => set({ cap: { ...section.cap, show } })} />
        {section.cap.show && <SectionColourRow label={t("Cap")} value={section.cap.colour} onChange={(colour) => set({ cap: { ...section.cap, colour } })} />}
      </Block>
      <Block title="Section Curve Settings" memory="section-curves">
        <Check label="Show Section Curves Preview" checked={section.curves.show} onChange={(show) => set({ curves: { ...section.curves, show } })} />
        {section.curves.show && (
          <>
            <SectionColourRow label={t("Curve")} value={section.curves.colour} onChange={(colour) => set({ curves: { ...section.curves, colour } })} />
            <Field label="Width">
              <Choice<string> label="Curve width" value={String(section.curves.width)} options={[["1", "1 px"], ["2", "2 px"], ["3", "3 px"], ["4", "4 px"], ["5", "5 px"]]} onChange={(width) => set({ curves: { ...section.curves, width: Number(width) } })} />
            </Field>
          </>
        )}
      </Block>
      <Block title="Sections" memory="section-saved">
        <Field label="Name">
          <input aria-label="Section name" value={name} placeholder={section.name} onChange={(event) => setName(event.target.value)} className={`${INPUT} w-40`} />
        </Field>
        <div className="px-1.5">
          <button type="button" title={t("Save Section")} onClick={() => void app.saveSection(saveName).then((done) => done && setName(""))} className={SMALL_BUTTON}>
            {saved.some((each) => each.name.toLowerCase() === saveName.toLowerCase()) ? t("Replace Section") : t("Save Section")}
          </button>
        </div>
        {saved.length > 0 && (
          <ul aria-label="Saved sections" className="px-1.5 text-[13px]">
            {saved.map((each) => (
              <li key={each.name}>
                <button type="button" aria-pressed={app.isWorkSection(each.name)} onClick={() => app.applySavedSection(each.name)} className="w-full rounded-[var(--radius-button)] px-1 text-left hover:bg-[var(--hover)] aria-pressed:font-semibold">
                  {each.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Block>
    </Dialog>
  );
}

/** Over the window consulted while a sketch waits in another: which part holds it, and the way back to it. */
export function ConsultationBand() {
  const consultation = useApp("consultation");
  if (!consultation) return null;
  return (
    <div role="status" aria-label="Sketch in progress" className="absolute left-1/2 top-2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-[var(--radius-button)] border border-[var(--copper)] bg-[var(--dialog)] px-3 py-1 text-[13px] text-[var(--text)] shadow-[var(--dialog-shadow)]">
      <span>{t("Sketch in progress in")} {consultation.part}</span>
      <button type="button" onClick={windows.returnToSketch} className={BUTTON_PRIMARY}>
        {t("Return to Sketch")}
      </button>
    </div>
  );
}
