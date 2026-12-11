// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t, tm } from "../i18n/i18n";
import { useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";

import * as app from "../app/controller";
import { store, useApp, type AppState } from "../app/store";
import { useSpaceMouse } from "../app/spacemouse";
import { desktop } from "../desktop";
import { COMMANDS, commandContext, search, unavailable, where, type CommandEntry, type ContextInfo } from "./commandIndex";
import { Icon } from "./icons";
import { revealRibbonGroup } from "./RibbonOverflow";

const quote = (text: string) => text.replace(/["\\]/g, "\\$&");

/**
 * Finds the button or menu entry of a command on screen, showing its tab first and opening its
 * menu: what Command Finder does when a result is hovered.
 */
function locate(entry: CommandEntry): HTMLElement | null {
  if (entry.context) return null;
  const state = store.get();
  if (entry.place === "scene") return document.querySelector<HTMLElement>(`[role="toolbar"][aria-label="Snap Point"] button[aria-label="${quote(entry.label)}"]`);
  if (entry.place === "border") return document.querySelector<HTMLElement>(`[role="toolbar"][aria-label="Top Border Bar"] button[aria-label="${quote(entry.label)}"]`);
  // While sketching the View group stays beside the sketch groups; every other tab is hidden.
  const onSketchRibbon = entry.place === "sketch" || (state.sketch !== null && entry.place === "view" && entry.group === "View");
  if (!onSketchRibbon) {
    if (state.sketch) return null;
    if (state.tab !== entry.place && (entry.place !== "assemblies" || state.assemblies)) flushSync(() => app.setTab(entry.place as AppState["tab"]));
  }
  if (store.get().ribbonCollapsed && !store.get().ribbonPeek) flushSync(() => store.set({ ribbonPeek: true }));
  const ribbon = document.querySelector<HTMLElement>('header[aria-label="Ribbon"]');
  if (!ribbon) return null;
  const group = ribbon.querySelector<HTMLElement>(`[role="group"][aria-label="${quote(entry.group)}"]`) ?? ribbon;
  if (group !== ribbon) revealRibbonGroup(group);
  if (!entry.menu) return group.querySelector<HTMLElement>(`button[aria-label="${quote(entry.label)}"]`);
  if (entry.constraint) return group.querySelector<HTMLElement>(`button[aria-label="${quote(entry.menu)}"]`);
  const opener = group.querySelector<HTMLElement>(`button[aria-label="${quote(entry.menu)}"]`);
  if (!opener) return null;
  flushSync(() => opener.click());
  const items = document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="Context menu"] [role="menuitem"]');
  return [...items].find((item) => item.textContent?.trim() === (entry.item ?? entry.label)) ?? opener;
}

/** Command Finder: every command by name or by another word for it, and where it is. */
export function CommandFinder() {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  /** The tab shown before the results were previewed, shown again when the search is given up. */
  const before = useRef<AppState["tab"] | null>(null);
  const marked = useRef<HTMLElement | null>(null);
  const running = useRef(false);
  // Read so that availability follows the part.
  useApp("document");
  useApp("wire");
  useApp("assembly");
  useApp("assemblies");
  useApp("pmiApplication");
  useApp("sheetMetalApplication");
  useApp("openParts");
  const sketch = useApp("sketch");
  useApp("command");
  const context = { ...commandContext(store.get()), pointStep: app.snapPointStep() };
  const spaceMouse = useSpaceMouse().device !== null;
  const results = open && query.trim() ? search(query, context, COMMANDS.filter((entry) => (spaceMouse || !entry.spaceMouse) && (desktop?.llm !== undefined || !entry.desktopLlm))) : [];

  const mark = (element: HTMLElement | null) => {
    marked.current?.classList.remove("finder-mark");
    marked.current = element;
    element?.classList.add("finder-mark");
  };
  const preview = (index: number) => {
    const entry = results[index];
    if (!entry) return;
    setActive(index);
    if (before.current === null) before.current = store.get().tab;
    if (store.get().menu) flushSync(() => app.closeMenu());
    mark(locate(entry));
  };
  const close = () => {
    mark(null);
    setOpen(false);
    setQuery("");
    setActive(0);
    before.current = null;
  };
  const cancel = () => {
    if (running.current) return;
    const tab = before.current;
    mark(null);
    if (store.get().menu) app.closeMenu();
    if (tab !== null && !store.get().sketch) app.setTab(tab);
    store.set({ ribbonPeek: false });
    close();
  };
  /** A command of an MB3 menu runs only on a selection that has it, as its menu entry would; otherwise the status line says what to select. */
  const runContext = (entry: CommandEntry, info: ContextInfo) => {
    const items = info.surfaces.map((surface) => app.selectionMenu(surface)).find((found) => found !== null) ?? null;
    const item = items?.find((candidate) => !candidate.separator && !candidate.heading && info.items.includes(candidate.label));
    close();
    input.current?.blur();
    if (!item) store.set({ status: `${entry.label}: select ${info.select} first` });
    else if (item.disabled) store.set({ status: `${entry.label} is not available ${info.surfaces.includes("background") ? "now" : "for this selection"}` });
    else if (info.cascade) store.set({ status: `${entry.label}: right-click the feature and choose ${entry.label}…` });
    else item.action?.();
  };
  const run = (entry: CommandEntry | undefined) => {
    if (!entry || unavailable(entry, context)) return;
    if (entry.context) return runContext(entry, entry.context);
    mark(null);
    if (entry.constraint) {
      store.set({ ribbonPeek: false });
      close();
      input.current?.blur();
      return app.sketchConstrainByKey(entry.constraint);
    }
    if (store.get().menu) flushSync(() => app.closeMenu());
    const target = locate(entry);
    before.current = null;
    // A dialog the command opens takes the focus: that blur is not the search given up.
    running.current = true;
    target?.click();
    if (!target?.getAttribute("aria-haspopup")) store.set({ ribbonPeek: false });
    close();
    input.current?.blur();
    running.current = false;
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length) preview((active + (event.key === "ArrowDown" ? 1 : results.length - 1)) % results.length);
    } else if (event.key === "Enter") {
      run(results[active]);
    } else if (event.key === "Escape") {
      cancel();
      input.current?.blur();
    } else return;
    event.stopPropagation();
  };
  // The list hangs under the ribbon, not under the field, so that the button a result outlines stays in view; its right edge is the field's.
  const top = open ? (document.querySelector('header[aria-label="Ribbon"]')?.getBoundingClientRect().bottom ?? 100) + 2 : 0;
  const right = open ? Math.max(0, document.documentElement.clientWidth - (document.querySelector('[aria-label="Command Search"]')?.parentElement?.getBoundingClientRect().right ?? 0)) : 0;

  return (
    <div className={`relative ml-auto flex shrink-0 items-center ${sketch ? "" : "mb-0.5"}`}>
      <label className={`flex ${sketch ? "h-5" : "h-4"} items-center gap-1.5 rounded-[var(--radius-field)] border border-[var(--hairline)] bg-[var(--inset)] px-1.5 text-[var(--dim)] focus-within:border-[var(--copper)]`}>
        <Icon name="search" size={12} />
        <input
          ref={input}
          role="combobox"
          aria-label="Command Search"
          aria-expanded={results.length > 0}
          aria-controls="command-finder-results"
          aria-autocomplete="list"
          placeholder={t("Find a Command")}
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={cancel}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={onKey}
          className={`w-48 bg-transparent text-xs text-[var(--text)] outline-none placeholder:text-[var(--dim)]`}
        />
      </label>
      {open && query.trim() && (
        <div style={{ top, right }} className="fixed z-50 w-[380px] overflow-hidden rounded-[var(--radius-menu)] border border-[var(--dialog-border)] bg-[var(--dialog)] p-1 font-[family-name:var(--font-ui)] text-xs text-[var(--text)] shadow-[var(--dialog-shadow)]">
          <div className="border-b border-[var(--hairline)] px-2 py-1 text-[var(--dim)]">
            {results.length === 0 ? t("No command matches \"{query}\"", { query: query.trim() }) : t(results.length === 1 ? "1 Match for: {query}" : "{count} Matches for: {query}", { count: results.length, query: query.trim() })}
          </div>
          <ul id="command-finder-results" role="listbox" aria-label="Commands found" className="max-h-[60vh] overflow-y-auto py-0.5">
            {results.map((entry, index) => {
              const reason = unavailable(entry, context);
              // Several commands of one name (Hide of a feature, of a body, of a component) are told apart on their first line.
              const twin = results.some((other) => other !== entry && other.label === entry.label);
              return (
                <li
                  key={`${entry.place}/${entry.group}/${entry.label}`}
                  role="option"
                  aria-selected={index === active}
                  aria-disabled={reason !== null}
                  aria-label={entry.label}
                  title={reason ? tm(reason) : where(entry)}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => index !== active || !marked.current ? preview(index) : undefined}
                  onClick={() => run(entry)}
                  className={`flex cursor-default items-start gap-2 px-2 py-1 rounded-[var(--radius-field)] ${index === active ? "bg-[var(--copper-soft)]" : ""} ${reason ? "opacity-50" : ""}`}
                >
                  <Icon name={entry.icon} size={18} />
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2">
                      <span className="truncate font-medium">
                        {t(entry.label)}
                        {twin && <span className="font-normal text-[var(--dim)]">{` · ${t(entry.group)}`}</span>}
                      </span>
                      {entry.shortcut && <kbd className="shrink-0 font-[family-name:var(--font-mono)] text-[10.5px] text-[var(--dim)]">{entry.shortcut}</kbd>}
                    </div>
                    <div className={`${entry.context ? "" : "truncate "}text-[11px] text-[var(--dim)]`}>{where(entry)}</div>
                    {reason && <div className="text-[11px] italic text-[var(--dim)]">{tm(reason)}</div>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
