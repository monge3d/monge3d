// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";

import { Icon } from "./icons";
import { COLLAPSED, fitRibbon, ribbonRoom, visibleWidth } from "./ribbonFit";

/** Sent to a hidden or collapsed group to show it, so that its buttons can be reached and placed. */
export const REVEAL_GROUP = "ribbon-reveal";
const TOGGLE_GROUP = "ribbon-toggle";

/** Shows `group` when the ribbon has no room for it or has collapsed it into one button. */
export function revealRibbonGroup(group: HTMLElement): void {
  group.dispatchEvent(new Event(REVEAL_GROUP, { bubbles: true }));
}

/** Opens or closes the collapsed group that holds `from` as a drop-down. */
export function toggleRibbonGroup(from: HTMLElement): void {
  from.dispatchEvent(new Event(TOGGLE_GROUP, { bubbles: true }));
}

const focusable = (root: Element | null) => root?.querySelector<HTMLElement>("button:not(:disabled)") ?? null;

const setData = (element: HTMLElement, key: string, value: string | undefined) => {
  if (value === undefined) delete element.dataset[key];
  else if (element.dataset[key] !== value) element.dataset[key] = value;
};

/** A group holding a field or a list keeps its buttons large: it goes from large to collapsed. */
const FIELDS = "select, input:not([type='file'])";

/** Each group's width at every stage, drawn one after the other before the ribbon is painted. */
function measure(bar: HTMLElement, groups: HTMLElement[]): number[][] {
  bar.dataset.measuring = "";
  const widths = groups.map((group) => {
    const slot = group.querySelector("[data-ribbon-icon]");
    const icon = group.querySelector("[data-ribbon-row] svg");
    if (slot && !slot.firstChild && icon) slot.append(icon.cloneNode(true));
    const before = group.dataset.stage;
    const at = (stage: number) => (setData(group, "stage", stage ? String(stage) : undefined), group.getBoundingClientRect().width);
    const large = at(0);
    const chrome = large - (group.querySelector("[data-ribbon-body]")?.getBoundingClientRect().width ?? large);
    const fixed = group.querySelector(FIELDS) !== null;
    const stages = [large, fixed ? large : at(1), fixed ? large : at(2), fixed ? large : at(3), (group.querySelector("[data-ribbon-collapse]")?.getBoundingClientRect().width ?? large) + chrome];
    setData(group, "stage", before);
    return stages;
  });
  delete bar.dataset.measuring;
  return widths;
}

/**
 * The groups of the ribbon shrink when the window narrows (`fitRibbon`): small buttons, icons, then
 * one button that opens the group as a drop-down. Past that they leave it from the right; this
 * button at its right end lists them, and an entry shows that very group under the ribbon. Every
 * group stays mounted (`data-stage` and `data-overflow` style it), so a command keeps its handler
 * and its enabled state.
 */
export function RibbonOverflow({ header }: { header: RefObject<HTMLElement | null> }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const [listed, setListed] = useState(false);
  const [open, setOpen] = useState<HTMLElement | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** The group shown, read by `layout`, which the observers call outside a render. */
  const opened = useRef<HTMLElement | null>(null);
  const widths = useRef(new WeakMap<Element, number[]>());

  const layout = () => {
    const bar = header.current;
    if (!bar) return;
    const groups = [...bar.querySelectorAll<HTMLElement>("[data-ribbon-group]")];
    // The group shown from the overflow menu is drawn as a menu card: its widths are those measured before.
    const inRow = groups.filter((group) => group.dataset.overflow !== "open");
    const fresh = measure(bar, inRow);
    inRow.forEach((group, index) => widths.current.set(group, fresh[index] ?? []));
    const aside = [...bar.children].filter((child) => !child.hasAttribute("data-ribbon-group") && !child.hasAttribute("data-more-groups") && getComputedStyle(child).position !== "absolute");
    const box = bar.getBoundingClientRect();
    const room = ribbonRoom(visibleWidth(box.left, box.width, document.documentElement.clientWidth), aside.map((child) => child.getBoundingClientRect().width));
    const { stages, shown } = fitRibbon(groups.map((group) => widths.current.get(group) ?? [0, 0, 0, 0, 0]), room);
    groups.forEach((group, index) => {
      const stage = index < shown ? stages[index] : 0;
      setData(group, "overflow", index < shown ? undefined : group === opened.current ? "open" : "hidden");
      setData(group, "stage", stage ? String(stage) : undefined);
      setData(group, "open", stage === COLLAPSED && group === opened.current ? "" : undefined);
    });
    const titles = groups.slice(shown).map((group) => group.getAttribute("aria-label") ?? "");
    setHidden((before) => (before.join("\n") === titles.join("\n") ? before : titles));
    const drop = opened.current;
    if (drop && !drop.dataset.overflow && drop.dataset.open === undefined) show(null);
    else if (drop?.dataset.open !== undefined) {
      // The drop-down hangs under its button, moved left as far as the ribbon's right edge asks.
      const body = drop.querySelector<HTMLElement>("[data-ribbon-body]");
      if (!body) return;
      body.style.left = "";
      const past = body.getBoundingClientRect().right - (bar.getBoundingClientRect().right - 4);
      if (past > 0) body.style.left = `${-Math.min(past, drop.getBoundingClientRect().left - bar.getBoundingClientRect().left)}px`;
    }
  };
  const show = (group: HTMLElement | null) => {
    opened.current = group;
    setOpen(group);
  };

  // The observers run before the ribbon is painted: once at the start, then whenever its width or its groups change.
  useEffect(() => {
    const bar = header.current;
    if (!bar) return;
    const resized = new ResizeObserver(() => layout());
    resized.observe(bar);
    const changed = new MutationObserver(() => layout());
    changed.observe(bar, { childList: true, subtree: true });
    const reveal = (event: Event) => {
      const group = (event.target as HTMLElement).closest<HTMLElement>("[data-ribbon-group]");
      if (!group) return;
      layout();
      if (!group.dataset.overflow && Number(group.dataset.stage) !== COLLAPSED) return;
      flushSync(() => (setListed(false), show(group)));
      layout();
    };
    const toggle = (event: Event) => {
      const group = (event.target as HTMLElement).closest<HTMLElement>("[data-ribbon-group]");
      if (!group) return;
      const opening = opened.current !== group;
      flushSync(() => (setListed(false), show(opening ? group : null)));
      layout();
      if (opening) focusable(group.querySelector("[data-ribbon-body]"))?.focus();
    };
    bar.addEventListener(REVEAL_GROUP, reveal);
    bar.addEventListener(TOGGLE_GROUP, toggle);
    return () => (resized.disconnect(), changed.disconnect(), bar.removeEventListener(REVEAL_GROUP, reveal), bar.removeEventListener(TOGGLE_GROUP, toggle));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [header]);

  // A press anywhere else closes the menu and the group shown; the Command Finder's results keep it, since they click in it.
  useEffect(() => {
    if (!listed && !open) return;
    const away = (event: PointerEvent) => {
      const target = event.target as Element;
      if ([button.current, list.current, open].some((inside) => inside?.contains(target))) return;
      if (target.closest?.('[role="listbox"][aria-label="Commands found"]')) return;
      setListed(false);
      show(null);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [listed, open]);

  // A command started from the group shown closes it; a button that opens a menu keeps it for that menu.
  useEffect(() => {
    if (!open) return;
    const pressed = (event: MouseEvent) => {
      const target = (event.target as Element).closest("button");
      if (!target || target.getAttribute("aria-haspopup")) return;
      show(null);
      layout();
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const back = open.dataset.open !== undefined ? open.querySelector<HTMLElement>("[data-ribbon-collapse]") : button.current;
      show(null);
      layout();
      back?.focus();
    };
    open.addEventListener("click", pressed);
    open.addEventListener("keydown", escape);
    return () => (open.removeEventListener("click", pressed), open.removeEventListener("keydown", escape));
  }, [open]);

  useEffect(() => {
    if (listed) list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [listed]);

  const choose = (title: string) => {
    const group = header.current?.querySelector<HTMLElement>(`[data-ribbon-group][aria-label="${CSS.escape(title)}"]`) ?? null;
    flushSync(() => (setListed(false), show(group)));
    layout();
    if (!group) return;
    // A group whose commands are all greyed takes the focus itself, so that Escape still reaches it.
    const target = focusable(group) ?? group;
    if (target === group) group.tabIndex = -1;
    target.focus();
  };

  const keys = (event: KeyboardEvent<HTMLUListElement>) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      event.preventDefault();
      items[(at + step + items.length) % items.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      setListed(false);
      if (event.key === "Escape") button.current?.focus();
    }
  };

  if (hidden.length === 0) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label="More Groups"
        title={t("More Groups")}
        data-more-groups
        aria-haspopup="menu"
        aria-expanded={listed}
        onClick={() => (show(null), layout(), setListed(!listed))}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown") return;
          event.preventDefault();
          show(null);
          layout();
          setListed(true);
        }}
        className={`absolute right-0.5 top-1 z-[47] flex h-[62px] w-7 items-center justify-center rounded-[var(--radius-button)] bg-[var(--dialog)] text-[var(--muted)] hover:bg-[var(--chip)] ${listed || open ? "bg-[var(--copper-soft)] ring-1 ring-inset ring-[var(--copper)]" : ""}`}
      >
        <Icon name="chevronDown" size={16} />
      </button>
      {listed && (
        <ul
          ref={list}
          role="menu"
          aria-label="More Groups"
          onKeyDown={keys}
          className="absolute right-1 top-full z-[46] mt-0.5 min-w-44 rounded-[var(--radius-menu)] border border-[var(--dialog-border)] bg-[var(--dialog)] p-1 text-[13px] text-[var(--text)] shadow-[var(--dialog-shadow)]"
        >
          {hidden.map((title) => (
            <li key={title} role="none">
              <button
                type="button"
                role="menuitem"
                aria-haspopup="true"
                onClick={() => choose(title)}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowRight") return;
                  event.preventDefault();
                  choose(title);
                }}
                className="flex w-full items-center justify-between gap-6 rounded-[var(--radius-field)] px-2.5 py-0.5 text-left hover:bg-[var(--copper-soft)] focus:bg-[var(--copper-soft)] focus:outline-none"
              >
                {title}
                <span className="text-xs text-[var(--dim)]">▸</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
