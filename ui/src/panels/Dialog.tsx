// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useId, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { createPortal } from "react-dom";

import { readEntry } from "../commands/formula";
import { ruleRefusal, type Rule } from "../commands/model";
import { followPageStyles, forwardShortcuts, registerDialogWindow } from "../app/childDocument";
import { holdDefaultApply, runDefaultApply } from "../app/defaultApply";
import { besideOthers, clampToScreens, clampToView, dialogPlace, dragPlace, isDetachedPlace, railPlace, rememberDialogPlace, rememberRailPlace, within, type Rect } from "../app/dialogPlaces";
import { store } from "../app/store";
import { desktop } from "../desktop";
import { forgetGroups, openDialogHelp, rememberGroup } from "../help/open";
import { COMMANDS } from "./commandIndex";
import { Icon, type IconName } from "./icons";
import { t, tm } from "../i18n/i18n";

// The anatomy of a dialog: a header with the command's icon, Reset and Close, a stack of collapsible
// groups, selection steps that show what is required, what is satisfied and which one is active, and
// Cancel / Apply / OK, the default action being the copper button. Decision 151 gives the look; every
// entry, label and behaviour is the same whatever the look.

interface DialogProps {
  title: string;
  /** The name the help looks the page up under, when the title is also the name of another command (sketch Chamfer and the Chamfer feature). */
  helpTitle?: string;
  children: ReactNode;
  onClose(): void;
  onReset?(): void;
  /** Runs the default action: Enter in a field does the same as the middle mouse button. */
  onSubmit?(): void;
  footer?: ReactNode;
  /** Shown whole between the body and the footer, out of the body's scrolling: why the dialog refuses. */
  notice?: ReactNode;
  /** Controls at the left of the footer, apart from the buttons: Preview and Show Result. */
  footerStart?: ReactNode;
  /** The feature edited and the work part, under the title. */
  subtitle?: string;
  /** The command's icon; by default the one its ribbon button carries, found by the title. */
  icon?: IconName;
  width?: number;
  /** Where the dialog first appears, from the top left corner of the graphics window, until the user moves a dialog. */
  at?: { left: number; top: number };
  /** Blocks the rest of the window until closed, as New dialog does; it first appears centred. */
  modal?: boolean;
}

/** Window coordinates of the graphics window origin, under the window tabs: `at` is relative to it, the dialog itself to the window. */
const origin = () => {
  const main = document.querySelector("main");
  const bounds = main?.getBoundingClientRect();
  const left = bounds?.left ?? 0;
  let top = bounds?.top ?? 0;
  for (const strip of main?.querySelectorAll('[role="tablist"][data-group]') ?? []) {
    const tabs = strip.getBoundingClientRect();
    if (tabs.top <= top + 1 && tabs.left <= left + 1 && tabs.right > left) top = Math.max(top, tabs.bottom);
  }
  return { left, top };
};

const commandIcon = (title: string): IconName | undefined => {
  const named = (label: string) => COMMANDS.find((entry) => entry.label === label && entry.place !== "context") ?? COMMANDS.find((entry) => entry.label === label);
  return (named(title) ?? named(title.replace(/^(Create|Edit) /, "")))?.icon;
};

/** The title of the dialog a control is in: the default Apply it holds is that dialog's alone. */
const DialogTitle = createContext<string | null>(null);

const QUIET = "flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-button)] text-[var(--dim)] hover:bg-[var(--chip)] hover:text-[var(--text)]";

/** The screen position of the page's top left corner, from the last pointer event it received. */
let pageOrigin: { x: number; y: number } | null = null;
let screens: Rect[] = [];
if (desktop && typeof window !== "undefined") {
  window.addEventListener("pointermove", (event) => (pageOrigin = { x: event.screenX - event.clientX, y: event.screenY - event.clientY }), { capture: true, passive: true });
  void desktop.screens?.().then(
    (found) => (screens = found),
    () => undefined,
  );
}
const mainOrigin = () => pageOrigin ?? { x: window.screenX + (window.outerWidth - window.innerWidth) / 2, y: window.screenY + window.outerHeight - window.innerHeight };
let opened = 0;
/** A development hook: in a browser, dialogs leave the page for popups as on the desktop, for the visual bench. */
let detachInBrowser = false;
if (import.meta.env.DEV && typeof window !== "undefined") {
  Object.assign(window, {
    __monge3dDialogs: {
      detachInBrowser: (on = true) => {
        detachInBrowser = on;
      },
    },
  });
}

/** The dialog's own window moved or sized: by the shell on the desktop, which can take it to another screen. */
function placeWindow(win: Window, bounds: { x?: number; y?: number; width?: number; height?: number }): void {
  if (desktop?.placeDialog) return desktop.placeDialog(win.name, bounds);
  if (bounds.x !== undefined && bounds.y !== undefined) win.moveTo(bounds.x, bounds.y);
  if (bounds.width !== undefined && bounds.height !== undefined) win.resizeTo(bounds.width, bounds.height);
}

interface Grab {
  /** The pointer in client pixels and the dialog's place in the main window, where the drag began. */
  cx: number;
  cy: number;
  left: number;
  top: number;
  /** The dialog's place in the main window, as last applied. */
  at: { left: number; top: number };
  /** The pointer and the dialog's own window in screen pixels, as last applied. */
  sx: number;
  sy: number;
  x: number;
  y: number;
}

export function Dialog({ title, helpTitle, children, onClose, onReset, onSubmit, footer, footerStart, notice, subtitle, icon, width = 300, at = { left: 12, top: 12 }, modal = false }: DialogProps) {
  // On the desktop a dialog dragged past the main window's edge goes on in a frameless window of its own.
  const canDetach = (desktop !== undefined || detachInBrowser) && !modal;
  const first = () => {
    const base = origin();
    return modal ? { left: Math.max(0, (window.innerWidth - width) / 2), top: base.top + at.top } : { left: base.left + at.left, top: base.top + at.top };
  };
  // Its own place if the user moved this dialog, else the place the user last left any dialog (the rail).
  const [wasLeft] = useState(() => dialogPlace(title));
  const [place, setPlace] = useState(() => {
    const left = wasLeft && !isDetachedPlace(wasLeft) ? wasLeft : modal ? null : railPlace();
    return left ? clampToView(left, { width, height: 48 }, { width: window.innerWidth, height: window.innerHeight }) : first();
  });
  const form = useRef<HTMLFormElement>(null);
  const grab = useRef<Grab | null>(null);
  // The portal's container moves between the page and the dialog's own window, so the tree inside keeps its state.
  const [host] = useState(() => document.createElement("div"));
  const [child, setChild] = useState<Window | null>(null);
  const own = useRef<Window | null>(null);
  if (!host.isConnected && child === null) document.body.appendChild(host);

  const detach = (at: { x: number; y: number }): boolean => {
    const box = form.current?.getBoundingClientRect();
    const size = { width: Math.ceil(box?.width ?? width), height: Math.ceil(box?.height ?? 200) };
    const made = window.open("", `monge3d-dialog-${++opened}`, `popup,left=${Math.round(at.x)},top=${Math.round(at.y)},width=${size.width},height=${size.height}`);
    if (!made) return false;
    const doc = made.document;
    doc.documentElement.style.background = "transparent";
    Object.assign(doc.body.style, { margin: "0", overflow: "hidden", background: "transparent" });
    doc.body.className = document.body.className;
    doc.title = `${t(title)} - Monge3D`;
    doc.body.appendChild(host);
    placeWindow(made, { x: Math.round(at.x), y: Math.round(at.y), ...size });
    own.current = made;
    setChild(made);
    setPlace({ left: 0, top: 0 });
    return true;
  };
  const dock = (at: { left: number; top: number } | null) => {
    const was = own.current;
    if (!was) return;
    own.current = null;
    document.body.appendChild(host);
    setChild(null);
    const next = at ?? first();
    setPlace(next);
    rememberDialogPlace(title, next, true);
    if (!was.closed) was.close();
  };
  const latest = useRef({ detach, dock });
  useLayoutEffect(() => {
    latest.current = { detach, dock };
  });

  useLayoutEffect(() => {
    if (!host.isConnected) (own.current?.document.body ?? document.body).appendChild(host);
    return () => {
      host.remove();
      own.current?.close();
      own.current = null;
    };
  }, [host]);

  // A dialog left in a window of its own opens there again, on a screen still connected.
  useEffect(() => {
    const saved = dialogPlace(title);
    if (!canDetach || !saved || !isDetachedPlace(saved)) return;
    const box = form.current?.getBoundingClientRect();
    latest.current.detach(clampToScreens({ x: saved.screenX, y: saved.screenY, width: box?.width ?? width, height: box?.height ?? 200 }, screens));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!child) return;
    registerDialogWindow(child, true);
    const unfollow = followPageStyles(child.document);
    const unforward = forwardShortcuts(child);
    // The window is as large as the dialog, which grows and shrinks as its groups open and close.
    const Observer = (child as Window & typeof globalThis).ResizeObserver;
    const fit = new Observer(() => form.current && placeWindow(child, { width: Math.ceil(form.current.offsetWidth), height: Math.ceil(form.current.offsetHeight) }));
    if (form.current) fit.observe(form.current);
    // Closed by the system (Alt+F4): the dialog comes back rather than vanishing with its command still running.
    const gone = () => own.current === child && latest.current.dock(null);
    child.addEventListener("pagehide", gone);
    const closeWithPage = () => child.close();
    window.addEventListener("pagehide", closeWithPage);
    return () => {
      registerDialogWindow(child, false);
      unfollow();
      unforward();
      fit.disconnect();
      child.removeEventListener("pagehide", gone);
      window.removeEventListener("pagehide", closeWithPage);
    };
  }, [child]);

  // A dialog opened while another is shown goes beside it rather than over it, unless the user put it there.
  useLayoutEffect(() => {
    const box = form.current?.getBoundingClientRect();
    if (modal || child || !box || (wasLeft && !isDetachedPlace(wasLeft))) return;
    const others = [...document.querySelectorAll<HTMLElement>('form[role="dialog"]')].filter((other) => other !== form.current && !other.closest("[data-kept-window]")).map((other) => {
      const rect = other.getBoundingClientRect();
      return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    });
    const left = besideOthers({ x: box.left, y: box.top, width: box.width, height: box.height }, others, window.innerWidth);
    if (left !== box.left) setPlace((was) => ({ ...was, left }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // OK, Apply and Cancel stay on screen: a dialog that grows past the bottom of the window moves up.
  useEffect(() => {
    const shown = form.current;
    if (child || !shown || typeof ResizeObserver === "undefined") return;
    const keep = () => {
      if (grab.current) return;
      const box = shown.getBoundingClientRect();
      const over = box.bottom - window.innerHeight;
      if (over > 0.5) setPlace((was) => ({ ...was, top: Math.max(0, was.top - over) }));
    };
    const watch = new ResizeObserver(keep);
    watch.observe(shown);
    window.addEventListener("resize", keep);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", keep);
    };
  }, [child]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    const win = own.current;
    grab.current = { cx: event.clientX, cy: event.clientY, ...place, at: place, sx: event.screenX, sy: event.screenY, x: win?.screenX ?? 0, y: win?.screenY ?? 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
    // Heard on the window the drag began in: the title bar leaves that document when the dialog leaves the main window.
    const view = event.nativeEvent.view ?? window;
    const move = (moved: PointerEvent) => {
      const held = grab.current;
      if (!held) return;
      const win = own.current;
      if (win) {
        Object.assign(held, { x: Math.round(held.x + moved.screenX - held.sx), y: Math.round(held.y + moved.screenY - held.sy), sx: moved.screenX, sy: moved.screenY });
        placeWindow(win, { x: held.x, y: held.y });
        return;
      }
      const box = form.current?.getBoundingClientRect();
      const size = { width: box?.width ?? width, height: box?.height ?? 0 };
      const room = { width: window.innerWidth, height: window.innerHeight };
      const { wanted, place: next, leaves } = dragPlace(held, { x: moved.clientX - held.cx, y: moved.clientY - held.cy }, size, room);
      if (canDetach && leaves) {
        const base = mainOrigin();
        const at = { x: Math.round(base.x + wanted.left), y: Math.round(base.y + wanted.top) };
        if (latest.current.detach(at)) {
          Object.assign(held, { sx: moved.screenX, sy: moved.screenY, ...at });
          return;
        }
      }
      held.at = next;
      rememberDialogPlace(title, next, false);
      setPlace(next);
    };
    const up = () => {
      view.removeEventListener("pointermove", move);
      view.removeEventListener("pointerup", up);
      view.removeEventListener("pointercancel", up);
      const held = grab.current;
      grab.current = null;
      if (!held) return;
      if (!own.current && !modal) rememberRailPlace(held.at, canDetach);
      if (!canDetach) return;
      const win = own.current;
      if (!win) return rememberDialogPlace(title, held.at, true);
      const base = mainOrigin();
      const box = { x: held.x, y: held.y, width: win.outerWidth, height: win.outerHeight };
      if (within(box, { x: base.x, y: base.y, width: window.innerWidth, height: window.innerHeight })) latest.current.dock({ left: box.x - base.x, top: box.y - base.y });
      else rememberDialogPlace(title, { screenX: box.x, screenY: box.y }, true);
    };
    view.addEventListener("pointermove", move);
    view.addEventListener("pointerup", up);
    view.addEventListener("pointercancel", up);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (store.get().busyShown) return;
    if (!runDefaultApply(title)) onSubmit?.();
  };
  const glyph = icon ?? commandIcon(title);
  useEffect(() => () => forgetGroups(title), [title]);

  return createPortal(
    <>
    {modal && <div data-testid="modal-backdrop" className="fixed inset-0 z-[60] bg-black/25" />}
    <form
      ref={form}
      role="dialog"
      aria-label={title}
      data-help-title={helpTitle}
      aria-modal={modal || undefined}
      onSubmit={submit}
      onFocus={(event) => rememberGroup(title, (event.target as HTMLElement).closest<HTMLElement>("[data-help-group]")?.dataset.helpGroup ?? null)}
      onKeyDown={(event) => modal && event.key === "Escape" && (event.stopPropagation(), onClose())}
      style={{ left: place.left, top: place.top, width, fontFamily: "var(--font-ui)", boxShadow: "var(--dialog-shadow)" }}
      className={`fixed ${modal ? "z-[61]" : "z-20"} select-none overflow-hidden rounded-[var(--radius-dialog)] border border-[var(--dialog-border)] bg-[var(--dialog)] text-[13px] text-[var(--text)]`}
    >
      <div
        data-testid="dialog-title"
        onPointerDown={onPointerDown}
        className="flex cursor-move items-center gap-2.5 pb-2 pl-3 pr-2 pt-2.5"
      >
        {glyph && (
          <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-button)] bg-[var(--copper-soft)] text-[var(--copper)]">
            <Icon name={glyph} size={17} />
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[15px] [overflow-wrap:anywhere] font-semibold leading-5">{t(title)}</span>
          {subtitle && <span className="truncate text-[11px] leading-4 text-[var(--dim)]">{t(subtitle)}</span>}
        </span>
        {onReset && (
          <button type="button" aria-label="Reset" title={t("Reset")} onClick={onReset} className={QUIET}>
            <Icon name="reset" size={15} />
          </button>
        )}
        <button type="button" aria-label="Help" title={t("Help (F1)")} onClick={() => openDialogHelp(title, helpTitle)} className={QUIET}>
          <Icon name="help" size={15} />
        </button>
        <button type="button" aria-label="Close" title={t("Close")} onClick={onClose} className={QUIET}>
          <Icon name="cancel" size={15} />
        </button>
      </div>
      <DialogTitle.Provider value={title}>
        <div style={child ? { maxHeight: `calc(${window.innerHeight}px - 17rem)` } : undefined} className="flex max-h-[calc(100vh-19.5rem)] flex-col gap-2.5 overflow-y-auto overflow-x-hidden px-2.5 pb-2.5 [counter-reset:dialog-step]">{children}</div>
        {notice && <div className="shrink-0 px-2.5 pb-2.5">{notice}</div>}
        {(footer || footerStart) && (
          <div data-busy-blocks className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-[var(--hairline)] bg-[var(--dialog-footer)] px-3 py-2 shadow-[0_-4px_8px_-4px_rgb(0_0_0/0.25)]">
            {footerStart}
            <span className="ml-auto flex items-center justify-end gap-1.5">{footer}</span>
          </div>
        )}
      </DialogTitle.Provider>
    </form>
    </>,
    host,
  );
}

/** Blocks the user opened or collapsed, by the dialog they belong to: they come back that way. */
const blocksLeft = new Map<string, boolean>();

interface StepReport {
  active: boolean;
  done: boolean;
  required: boolean;
}

/** The selection steps of a group tell it whether it holds the active step and whether it is complete. */
const StepReports = createContext<((key: object, report: StepReport | null) => void) | null>(null);

interface BlockProps {
  title: string;
  children: ReactNode;
  collapsed?: boolean;
  /** The name of its dialog: the group stays open or collapsed as it was left. */
  memory?: string;
  /** A word on the current value, shown on the row of the collapsed group. */
  summary?: string;
}

/**
 * A group of a dialog. Open, it shows a small title and its contents on a raised surface; a group
 * that holds a selection step is numbered, filled when it holds the active step and checked when
 * complete. Collapsed, it is a plain row.
 */
export function Block({ title, children, collapsed = false, memory, summary }: BlockProps) {
  const key = memory === undefined ? null : `${memory}/${title}`;
  const [open, setOpen] = useState(() => (key !== null ? blocksLeft.get(key) : undefined) ?? !collapsed);
  const [steps, setSteps] = useState<ReadonlyMap<object, StepReport>>(() => new Map());
  const report = useCallback((step: object, next: StepReport | null) => {
    setSteps((before) => {
      const was = before.get(step);
      if (next === null ? !was : was && was.active === next.active && was.done === next.done && was.required === next.required) return before;
      const after = new Map(before);
      if (next === null) after.delete(step);
      else after.set(step, next);
      return after;
    });
  }, []);
  const toggle = () => {
    if (key !== null) blocksLeft.set(key, !open);
    setOpen(!open);
  };
  if (!open)
    return (
      <section data-collapsed="" data-help-group={title} className="border-y border-[var(--hairline)] [[data-collapsed]+&]:-mt-2.5 [[data-collapsed]+&]:border-t-0">
        <button type="button" aria-expanded={false} onClick={toggle} className="flex w-full items-center gap-2 py-2 pl-3 pr-1 text-left text-[13px] hover:text-[var(--copper)]">
          <span className="flex-1">{t(title)}</span>
          {summary && <span aria-hidden="true" className="truncate text-[var(--dim)]">{t(summary)}</span>}
          <span className="text-[var(--dim)]">
            <Icon name="chevronDown" size={13} />
          </span>
        </button>
      </section>
    );
  const held = [...steps.values()];
  const active = held.some((step) => step.active);
  const complete = !active && held.length > 0 && held.some((step) => step.done) && held.every((step) => step.done || !step.required);
  return (
    <section data-help-group={title} className="flex flex-col gap-2">
      <button type="button" aria-expanded={true} onClick={toggle} className="flex w-full items-center gap-2 px-0.5 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--dim)] hover:text-[var(--text)]">
        {held.length > 0 && (
          <span
            aria-hidden="true"
            data-step-group={active ? "active" : complete ? "complete" : "waiting"}
            className={`flex size-[18px] shrink-0 items-center justify-center rounded-full text-[10px] tracking-normal [counter-increment:dialog-step] ${complete ? "" : "before:content-[counter(dialog-step)]"} ${active ? "bg-[var(--copper)] text-[var(--copper-ink)]" : complete ? "bg-[var(--ok)] text-[var(--dialog)]" : "border-[1.5px] border-[var(--dim)] text-[var(--dim)]"}`}
          >
            {complete && <Icon name="ok" size={11} />}
          </span>
        )}
        <span className="flex-1">{t(title)}</span>
        <Icon name="chevronUp" size={13} />
      </button>
      <StepReports.Provider value={report}>
        <div className="flex flex-col gap-1.5 rounded-[var(--radius-group)] bg-[var(--surface)] p-1.5">{children}</div>
      </StepReports.Provider>
    </section>
  );
}

interface StepProps {
  label: string;
  /** How many objects the step holds; left out for a step that is specified rather than counted. */
  count?: number;
  /** Whether the step has what it needs, when that is not simply holding an object. */
  done?: boolean;
  required?: boolean;
  active?: boolean;
  onActivate?(): void;
  /** A control on the row of the step, such as the button of the Point dialog. */
  trailing?: ReactNode;
  /** What the step holds, shown inside it. */
  children?: ReactNode;
}

/**
 * A selection step: "Select Curve" and its count. A check marks a step that is done, a hollow dot one
 * still to do, red when required, and the active step is outlined in copper.
 */
export function SelectionStep({ label, count, done: satisfied, required = true, active = false, onActivate, trailing, children }: StepProps) {
  const done = satisfied ?? (count ?? 0) > 0;
  const report = useContext(StepReports);
  const [self] = useState(() => ({}));
  useLayoutEffect(() => report?.(self, { active, done, required }), [report, self, active, done, required]);
  useLayoutEffect(() => () => report?.(self, null), [report, self]);
  const mark = active ? (
    <span className="size-2 rounded-full bg-[var(--copper)]" />
  ) : done ? (
    <span className="text-[var(--ok)]">
      <Icon name="ok" size={13} />
    </span>
  ) : (
    <span className={`size-2 rounded-full border-[1.5px] ${required ? "border-[var(--required)]" : "border-[var(--dim)]"}`} />
  );
  return (
    <div
      className={`flex flex-col gap-1.5 rounded-[var(--radius-group)] border-[1.5px] px-1.5 ${active ? "border-[var(--copper)] bg-[var(--copper-tint)] py-1.5 shadow-[0_0_0_3px_var(--copper-halo)]" : "border-transparent py-0.5 hover:bg-[var(--chip)]"}`}
    >
      <div className="flex items-center gap-1">
        <button type="button" aria-current={active ? "step" : undefined} onClick={onActivate} className="flex min-w-0 flex-1 items-center gap-2 text-left text-[13px]">
          <span className="flex w-3 shrink-0 justify-center" aria-hidden="true">
            {mark}
          </span>
          <span data-state={done ? "satisfied" : required ? "required" : "optional"} className={`flex-1 ${active ? "font-medium" : "text-[var(--muted)]"}`}>
            {t(label)}
            {count !== undefined && <span className="sr-only">{` (${count})`}</span>}
          </span>
          {count !== undefined && (
            <span aria-hidden="true" className={`rounded-full px-[7px] text-[11px] font-semibold leading-4 ${active ? "bg-[var(--copper)] text-[var(--copper-ink)]" : "bg-[var(--chip)] text-[var(--dim)]"}`}>
              {count}
            </span>
          )}
        </button>
        {trailing}
      </div>
      {children}
    </div>
  );
}

/** A label on one line, cut with its full text in the tooltip, and the value at the right in the column of the dialog (`VALUE_WIDTH`). */
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-2 px-1.5 text-[13px]">
      <span title={t(label)} className="min-w-0 truncate text-[var(--muted)]">{t(label)}</span>
      {children}
    </label>
  );
}

/** The width of the value column of every dialog: lists, numbers and formula fields end at one edge and start at another. */
export const VALUE_WIDTH = "w-40";
/** A list sharing the value column with a 20 px button on its right. */
export const VALUE_BESIDE_BUTTON = "w-[136px]";

export const INPUT = "h-7 rounded-[var(--radius-field)] border border-transparent bg-[var(--inset)] px-2 text-[13px] text-[var(--text)] outline-none focus:border-[var(--copper)] disabled:text-[var(--dim)]";

/** A field that holds its unit on its right: the outline follows the input inside, red while its value is refused. */
export const fieldBox = (refused = false) =>
  `flex h-7 items-center gap-1 rounded-[var(--radius-field)] border bg-[var(--inset)] px-2 text-[13px] ${refused ? "border-[var(--error)]" : "border-transparent focus-within:border-[var(--copper)]"}`;
/** The input of a `fieldBox`; numbers are set in the monospaced face so that digits line up. */
export const BOXED_INPUT = "min-w-0 flex-1 bg-transparent text-right text-[var(--text)] outline-none disabled:text-[var(--dim)] [font-family:var(--font-mono)]";

/** With a `rule`, a value the model would refuse is outlined and explained under the field, as in a command dialog. */
export function NumberInput({ label, value, unit = "mm", onChange, disabled, rule }: { label: string; value: string; unit?: string; onChange(value: string): void; disabled?: boolean; rule?: Rule }) {
  const errorId = useId();
  const entry = rule && value.trim() !== "" ? readEntry(value, {}) : undefined;
  const refused = entry ? ("error" in entry ? entry.error : ruleRefusal(rule!, label, entry.value)) : "";
  return (
    <span className="flex shrink-0 flex-col items-end gap-0.5">
      <span className={`${fieldBox(Boolean(refused))} ${VALUE_WIDTH} ${disabled ? "opacity-70" : ""}`}>
        <input aria-label={label} aria-invalid={refused ? true : undefined} aria-describedby={refused ? errorId : undefined} inputMode="decimal" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className={BOXED_INPUT} />
        {unit && <span className="text-xs text-[var(--dim)]">{unit}</span>}
      </span>
      {refused && <FieldError id={errorId} text={refused} />}
    </span>
  );
}

/** Why a field's value is refused, under the field, besides the message of the dialog. */
export function FieldError({ id, text }: { id: string; text: string }) {
  return <span id={id} className="px-1.5 text-right text-xs text-[var(--error)]">{tm(text)}</span>;
}

export function Choice<T extends string>({ label, value, options, onChange, disabled, width = VALUE_WIDTH }: { label: string; value: T; options: [T, string][]; onChange(value: T): void; disabled?: boolean; width?: string }) {
  return (
    <select aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as T)} className={`${INPUT} ${width} shrink-0 text-ellipsis`}>
      {options.map(([option, text]) => (
        <option key={option} value={option}>
          {t(text)}
        </option>
      ))}
    </select>
  );
}

export function Check({ label, checked, onChange, title }: { label: string; checked: boolean; onChange(checked: boolean): void; title?: string }) {
  return (
    <label title={title && t(title)} className="flex items-center gap-2 px-1.5 text-[13px] text-[var(--muted)]">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="accent-[var(--copper)]" />
      {t(label)}
    </label>
  );
}

/** The card of a menu, a pick list or a toolbar floating by the cursor, and the small capitals of its headings. */
export const MENU_CARD = "rounded-[var(--radius-menu)] border border-[var(--dialog-border)] bg-[var(--dialog)] font-[family-name:var(--font-ui)] text-[var(--text)] shadow-[var(--dialog-shadow)]";
export const MENU_HEADING = "text-[9.5px] font-semibold uppercase leading-[13px] tracking-[0.09em] text-[var(--dim)]";

/** The default action of a dialog. */
/** Greyed, it takes the look of a greyed secondary button: copper faded under white text falls below 2:1 in the light theme. */
export const BUTTON_PRIMARY = "min-w-12 rounded-[var(--radius-button)] bg-[var(--copper)] px-3 py-1 text-[13px] font-semibold text-[var(--copper-ink)] enabled:hover:brightness-110 disabled:bg-[var(--chip)] disabled:text-[var(--dim)] disabled:opacity-60";
export const BUTTON_SECONDARY = "min-w-12 rounded-[var(--radius-button)] bg-[var(--chip)] px-2.5 py-1 text-[13px] text-[var(--text)] enabled:hover:bg-[var(--chip-hover)] disabled:text-[var(--dim)] disabled:opacity-60";
/** Cancel, and any button that leaves without acting. */
export const BUTTON_TEXT = "rounded-[var(--radius-button)] px-1.5 py-1 text-[13px] text-[var(--muted)] enabled:hover:bg-[var(--chip)] enabled:hover:text-[var(--text)] disabled:text-[var(--dim)]";

interface ButtonsProps {
  /** OK and Apply are available: every required input is there. */
  complete: boolean;
  onOk(): void;
  /** False when the Apply was refused at once; a refusal reported later shows as `failed`. */
  onApply?(): boolean | void;
  onCancel(): void;
  okLabel?: string;
  /**
   * Whether Apply succeeded before the dialog was opened again for the next object. Given, it alone decides; left out,
   * the buttons remember their own Apply.
   */
  applied?: boolean;
  /** The dialog shows why its last action was refused. */
  failed?: boolean;
}

/**
 * Cancel, Apply, OK, read left to right as the eye ends on the default action. OK is the default
 * action, which the middle mouse button and Enter run, until Apply is pressed: then Apply is.
 */
export function DialogButtons({ complete, onOk, onApply, onCancel, okLabel = "OK", applied: given, failed = false }: ButtonsProps) {
  const dialog = useContext(DialogTitle);
  const [appliedHere, setApplied] = useState(false);
  // A refused Apply leaves OK the default action, whether refused at once or by the engine afterwards.
  if (failed && appliedHere) setApplied(false);
  const applyDefault = (given ?? appliedHere) && !failed && onApply !== undefined;
  const apply = () => {
    if (onApply?.() !== false && given === undefined) setApplied(true);
  };
  const latest = useRef(apply);
  useEffect(() => {
    latest.current = apply;
  });
  useEffect(() => (applyDefault && complete && dialog !== null ? holdDefaultApply(dialog, () => latest.current()) : undefined), [applyDefault, complete, dialog]);
  return (
    <>
      <button type="button" aria-label="Cancel" onClick={onCancel} className={BUTTON_TEXT}>
        {t("Cancel")}
      </button>
      {onApply && (
        <button type="button" aria-label="Apply" disabled={!complete} data-default={applyDefault || undefined} onClick={apply} className={applyDefault ? BUTTON_PRIMARY : BUTTON_SECONDARY}>
          {t("Apply")}
        </button>
      )}
      <button type="button" aria-label={okLabel} disabled={!complete} onClick={onOk} className={applyDefault ? BUTTON_SECONDARY : BUTTON_PRIMARY}>
        {okLabel === "OK" && !applyDefault ? t("OK ↵") : t(okLabel)}
      </button>
    </>
  );
}

/** The only button of a dialog that creates as it goes: leaving it ends the command. */
export function CloseButton({ onClose }: { onClose(): void }) {
  return (
    <button type="button" aria-label="Close" onClick={onClose} className={BUTTON_PRIMARY}>
      {t("Close")}
    </button>
  );
}

export function Problem({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p role="alert" className="flex items-start gap-1.5 rounded-[var(--radius-group)] border border-[var(--error)] bg-[var(--surface)] px-2 py-1.5 text-xs text-[var(--error)]">
      <span className="mt-0.5 shrink-0">
        <Icon name="warning" size={14} />
      </span>
      {tm(text)}
    </p>
  );
}
