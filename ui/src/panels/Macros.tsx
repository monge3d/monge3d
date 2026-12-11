// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, useState } from "react";

import * as macros from "../app/macros";
import { useApp } from "../app/store";
import { desktop } from "../desktop";
import { DEFAULT_GROUP, type MacroButton, type RibbonTab } from "../macro/buttons";
import type { MacroField } from "../macro/dialog";
import { BUTTON_SECONDARY, Check, Choice, CloseButton, Dialog, DialogButtons, Field, INPUT, NumberInput, SelectionStep } from "./Dialog";
import { Icon, ICON_NAMES } from "./icons";
import { TABS } from "./Ribbon";
import { t } from "../i18n/i18n";

const AXES: [string, string][] = [["1,0,0", "XC"], ["0,1,0", "YC"], ["0,0,1", "ZC"], ["-1,0,0", "-XC"], ["0,-1,0", "-YC"], ["0,0,-1", "-ZC"]];
const ENTITY_KINDS = new Set(["face", "edge", "vertex"]);

/** A text kept as typed while it is empty, the button keeping its last name. */
function NameInput({ label, value, onCommit }: { label: string; value: string; onCommit(value: string): void }) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      aria-label={label}
      className={`${INPUT} w-44`}
      value={draft}
      maxLength={80}
      onChange={(event) => {
        setDraft(event.target.value);
        if (event.target.value.trim() !== "") onCommit(event.target.value);
      }}
      onBlur={() => setDraft(value)}
    />
  );
}

function ButtonSettings({ button }: { button: MacroButton }) {
  const tabs = TABS.filter(([value]) => value !== "file") as [RibbonTab, string][];
  return (
    <div className="flex flex-col gap-1.5">
      <Field label="Name">
        <NameInput key={button.id} label="Name" value={button.name} onCommit={(name) => macros.changeButton(button.id, { name })} />
      </Field>
      <Field label="Journal">
        <span className="max-w-44 truncate text-[13px] text-[var(--text)]">{button.journal}</span>
      </Field>
      <div role="radiogroup" aria-label="Icon" className="grid h-[92px] grid-cols-[repeat(auto-fill,26px)] gap-0.5 overflow-y-auto rounded-[var(--radius-field)] bg-[var(--inset)] p-1">
        {ICON_NAMES.map((name) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={button.icon === name}
            aria-label={name}
            title={name}
            onClick={() => macros.changeButton(button.id, { icon: name })}
            className={`flex size-[26px] items-center justify-center rounded-[var(--radius-button)] text-[var(--muted)] ${button.icon === name ? "bg-[var(--copper-soft)] text-[var(--copper)] ring-1 ring-inset ring-[var(--copper)]" : "hover:bg-[var(--chip)]"}`}
          >
            <Icon name={name} size={16} />
          </button>
        ))}
      </div>
      <Check label="Ribbon" checked={button.ribbon !== null} onChange={(on) => macros.changeButton(button.id, { ribbon: on ? { tab: "tools", group: DEFAULT_GROUP } : null })} />
      {button.ribbon && (
        <>
          <Field label="Tab">
            <Choice label="Tab" value={button.ribbon.tab} options={tabs} onChange={(tab) => macros.changeButton(button.id, { ribbon: { tab, group: button.ribbon!.group } })} />
          </Field>
          <Field label="Group">
            <NameInput key={`${button.id}-group`} label="Group" value={button.ribbon.group} onCommit={(group) => macros.changeButton(button.id, { ribbon: { tab: button.ribbon!.tab, group: group.trim() } })} />
          </Field>
        </>
      )}
      <Check label="Shortcut Bar" checked={button.shortcutBar} onChange={(on) => macros.changeButton(button.id, { shortcutBar: on })} />
      <Check label="Menu" checked={button.menu} onChange={(on) => macros.changeButton(button.id, { menu: on })} />
    </div>
  );
}

/** Customize: the macro buttons, where each one shows, its name and its icon. */
export function CustomizeDialog() {
  const { customize, buttons, selected, journals } = macros.useMacros();
  const chooser = useRef<HTMLInputElement>(null);
  if (!customize) return null;
  const current = buttons.find((each) => each.id === selected) ?? null;
  const add = async () => {
    if (!(await macros.listJournalsToAdd())) chooser.current?.click();
  };
  return (
    <Dialog title="Customize" icon="gear" width={360} onClose={macros.closeCustomize} footer={<CloseButton onClose={macros.closeCustomize} />}>
      <div className="flex flex-col gap-2">
        <div role="listbox" aria-label="Macro Buttons" className="flex h-28 flex-col overflow-y-auto rounded-[var(--radius-field)] bg-[var(--inset)] py-0.5">
          {buttons.map((button) => (
            <button
              key={button.id}
              type="button"
              role="option"
              aria-selected={button.id === selected}
              onClick={() => macros.selectButton(button.id)}
              className={`flex h-6 shrink-0 items-center gap-1.5 px-2 text-left text-[13px] [&>svg]:text-[var(--muted)] ${button.id === selected ? "bg-[var(--copper-soft)] text-[var(--text)]" : "text-[var(--muted)] hover:bg-[var(--chip)]"}`}
            >
              <Icon name={button.icon} size={14} />
              {button.name}
            </button>
          ))}
        </div>
        <div className="flex gap-1">
          <button type="button" className={BUTTON_SECONDARY} onClick={() => void add()}>{t("Add")}</button>
          <button type="button" className={BUTTON_SECONDARY} disabled={!current} onClick={() => current && macros.removeButton(current.id)}>{t("Remove")}</button>
          <span className="flex-1" />
          <button type="button" aria-label="Move Up" title={t("Move Up")} className={BUTTON_SECONDARY} disabled={!current || buttons[0]?.id === current.id} onClick={() => current && macros.moveButton(current.id, -1)}>
            <Icon name="chevronUp" size={13} />
          </button>
          <button type="button" aria-label="Move Down" title={t("Move Down")} className={BUTTON_SECONDARY} disabled={!current || buttons.at(-1)?.id === current.id} onClick={() => current && macros.moveButton(current.id, 1)}>
            <Icon name="chevronDown" size={13} />
          </button>
        </div>
        {journals && (
          <select aria-label="Journals" className={INPUT} value="" onChange={(event) => macros.addJournal(event.target.value)}>
            <option value="" disabled>{journals.length === 0 ? t("No journals") : t("Journal…")}</option>
            {journals.map((file) => <option key={file} value={file}>{file}</option>)}
          </select>
        )}
        {!desktop?.listJournals && (
          <input ref={chooser} aria-label="Journal File" type="file" accept=".js,.py,text/javascript,text/x-python" className="hidden" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void macros.addJournalFile(file);
          }} />
        )}
        {current && <ButtonSettings button={current} />}
      </div>
    </Dialog>
  );
}

function FieldInput({ field, value, units }: { field: MacroField; value: string; units: string }) {
  const change = (text: string) => macros.setEntry(field.name, text);
  if (field.type === "select") return <Field label={field.label}><Choice label={field.label} value={value} options={field.options!.map((option) => [option, option])} onChange={change} /></Field>;
  if (field.type === "vector") {
    const options = AXES.some(([axis]) => axis === value) ? AXES : [...AXES, [value, value] as [string, string]];
    return <Field label={field.label}><Choice label={field.label} value={value} options={options} onChange={change} /></Field>;
  }
  const unit = field.type === "length" ? units : field.type === "angle" ? "°" : "";
  return <Field label={field.label}><NumberInput label={field.label} value={value} unit={unit} onChange={change} /></Field>;
}

/** The dialog a journal declares: OK and Apply run it with the values as `params`. */
export function MacroDialog() {
  const { dialog: open, running } = macros.useMacros();
  const selection = useApp("selection");
  const units = useApp("document")?.units ?? "mm";
  if (!open) return null;
  const picked = selection.filter((each) => ENTITY_KINDS.has(each.kind)).length;
  const firstSelection = open.dialog.fields.find((field) => field.type === "selection");
  return (
    <Dialog
      title={open.dialog.title}
      icon={open.button.icon}
      onClose={macros.closeMacroDialog}
      onSubmit={() => void macros.runMacroDialog(true)}
      footer={<DialogButtons complete={!running} onOk={() => void macros.runMacroDialog(true)} onApply={() => void macros.runMacroDialog(false)} onCancel={macros.closeMacroDialog} />}
    >
      <div className="flex flex-col gap-1.5">
        {open.dialog.fields.map((field) =>
          field.type === "selection" ? (
            <SelectionStep key={field.name} label={field.label} count={picked} required={false} active={field === firstSelection} />
          ) : (
            <FieldInput key={field.name} field={field} value={open.entries[field.name] ?? ""} units={units} />
          ),
        )}
      </div>
    </Dialog>
  );
}
