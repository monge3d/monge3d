// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";

import * as assembly from "../app/assembly";
import { AXIS_CHOICES, type ReferenceChoice } from "../app/assemblyModel";
import { PATTERN_LAYOUTS, type ComponentPatternDialog, type PatternDirectionRow, type ReferenceFeatureChoice } from "../app/componentPatternModel";
import * as patterns from "../app/componentPatterns";
import { store, useApp } from "../app/store";
import { Block, Check, Choice, Dialog, DialogButtons, Field, INPUT, NumberInput, Problem, SelectionStep } from "./Dialog";
import { Icon } from "./icons";
import { t } from "../i18n/i18n";

const SPACINGS: [PatternDirectionRow["spacing"], string][] = [
  ["countAndPitch", "Count and Pitch"],
  ["countAndSpan", "Count and Span"],
];

function DatumList({ kinds }: { kinds: ReferenceChoice["kind"][] }) {
  const [choices, setChoices] = useState<ReferenceChoice[]>([]);
  const state = useApp("assembly");
  useEffect(() => {
    void assembly.referenceChoices().then(setChoices, () => setChoices([]));
  }, [state]);
  const shown = choices.filter((choice) => kinds.includes(choice.kind));
  return (
    <Field label="Datum">
      <select aria-label="Datum List" value="" disabled={shown.length === 0} onChange={(event) => shown[Number(event.target.value)] && patterns.choosePatternReference(shown[Number(event.target.value)]!)} className={`${INPUT} min-w-0 max-w-[190px]`}>
        <option value="">{shown.length === 0 ? t("No datum") : t("Select from list…")}</option>
        {shown.map((choice, index) => (
          <option key={index} value={index}>
            {t(choice.label)}
          </option>
        ))}
      </select>
    </Field>
  );
}

function Direction({ dialog, which, title }: { dialog: ComponentPatternDialog; which: "direction1" | "direction2"; title: string }) {
  const row = dialog[which];
  const update = (patch: Partial<PatternDirectionRow>) => patterns.updatePatternDirection(which, patch);
  const picked = row.ref ? row.ref.label : row.kept ? "As stored" : null;
  return (
    <>
      <SelectionStep label={picked ? `${title}: ${picked}` : `${title}: Specify Vector (face, edge, datum)`} required={false} count={picked ? 1 : 0} active={dialog.step === which} onActivate={() => patterns.setPatternStep(which)} />
      <Field label="Vector">
        <Choice label={`${title} Vector`} value={row.vector} options={AXIS_CHOICES} onChange={(vector) => update({ vector })} />
      </Field>
      {dialog.step === which && <DatumList kinds={["axis", "plane"]} />}
      <Check label={`Reverse ${title}`} checked={row.reverse} onChange={(reverse) => update({ reverse })} />
      <Field label="Spacing">
        <Choice label={`${title} Spacing`} value={row.spacing} options={SPACINGS} onChange={(spacing) => update({ spacing })} />
      </Field>
      <Field label="Count">
        <NumberInput label={`${title} Count`} unit="" rule="count" value={row.count} onChange={(count) => update({ count })} />
      </Field>
      {row.spacing === "countAndPitch" ? (
        <Field label="Pitch Distance">
          <NumberInput label={`${title} Pitch Distance`} value={row.pitch} onChange={(pitch) => update({ pitch })} />
        </Field>
      ) : (
        <Field label="Span Distance">
          <NumberInput label={`${title} Span Distance`} value={row.span} onChange={(span) => update({ span })} />
        </Field>
      )}
    </>
  );
}

function ReferenceFeature({ dialog }: { dialog: ComponentPatternDialog }) {
  const [choices, setChoices] = useState<ReferenceFeatureChoice[]>([]);
  const state = useApp("assembly");
  useEffect(() => {
    void patterns.patternFeatureChoices().then(setChoices, () => setChoices([]));
  }, [state, dialog.seed]);
  const key = (choice: ReferenceFeatureChoice) => `${choice.occurrence.join("/")}:${choice.feature}`;
  return (
    <ul role="listbox" aria-label="Pattern Features" className="mx-1.5 max-h-28 overflow-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] text-[13px] select-none">
      {choices.length === 0 && <li className="px-1.5 py-0.5 text-[var(--text-dim)]">{t("No other component holds a pattern feature")}</li>}
      {choices.map((choice) => {
        const selected = dialog.reference !== null && key(dialog.reference) === key(choice);
        return (
          <li key={key(choice)} role="option" aria-selected={selected} onClick={() => patterns.updatePatternDialog({ reference: choice })} className={`cursor-default px-1.5 py-0.5 ${selected ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
            {t(choice.label)}
          </li>
        );
      })}
    </ul>
  );
}

/** Pattern Component: the component, the layout and its spacing; Edit opens it on a stored pattern. */
export function PatternComponent({ dialog }: { dialog: ComponentPatternDialog }) {
  const ok = () => patterns.componentPatternApply(true);
  useApp("assembly");
  const carry = patterns.carryChoices(dialog);
  const complete = dialog.seed !== null && (dialog.layout !== "reference" || dialog.reference !== null);
  const custom = dialog.axis.custom;
  const axisPicked = dialog.axis.ref ? dialog.axis.ref.label : dialog.axis.kept ? "As stored" : custom ? `Direction (${custom.map((value) => Math.round(value * 1000) / 1000 + 0).join(", ")})` : null;
  const angle = (label: string, value: string, key: "count" | "pitch" | "span", unit: string) => (
    <Field label={label}>
      <NumberInput label={label} unit={unit} value={value} onChange={(typed) => patterns.updatePatternDialog({ angular: { ...dialog.angular, [key]: typed } })} />
    </Field>
  );
  return (
    <Dialog title={dialog.pattern === null ? "Pattern Component" : "Edit Component Pattern"} onClose={assembly.closeAssemblyDialog} onSubmit={ok} width={330} footer={<DialogButtons complete={complete} onOk={ok} onApply={() => patterns.componentPatternApply(false)} failed={Boolean(dialog.error)} onCancel={assembly.closeAssemblyDialog} />}>
      <Block title="Component to Pattern">
        <SelectionStep label={dialog.seed === null ? "Select Component" : `Component ${assembly.componentLabel(dialog.seed)}`} count={dialog.seed === null ? 0 : 1} active={dialog.step === "component"} onActivate={() => patterns.setPatternStep("component")} />
        {carry.options.length > 1 && (
          <Field label="Repeat">
            <Choice label="Repeat" value={carry.chosen === null ? "none" : String(carry.chosen)} options={carry.options} onChange={(value) => patterns.setPatternCarry(value === "none" ? null : Number(value))} />
          </Field>
        )}
      </Block>
      <Block title="Pattern Definition">
        <Field label="Layout">
          <Choice label="Layout" value={dialog.layout} options={PATTERN_LAYOUTS} onChange={(layout) => patterns.updatePatternDialog({ layout, step: dialog.seed === null ? "component" : layout === "linear" ? "direction1" : layout === "circular" ? "axis" : "component" })} />
        </Field>
        {dialog.layout === "linear" && (
          <>
            <Direction dialog={dialog} which="direction1" title={t("Direction 1")} />
            <Check label="Use Direction 2" checked={dialog.useDirection2} onChange={(useDirection2) => patterns.updatePatternDialog({ useDirection2, step: useDirection2 ? "direction2" : dialog.step === "direction2" ? "direction1" : dialog.step })} />
            {dialog.useDirection2 && <Direction dialog={dialog} which="direction2" title={t("Direction 2")} />}
          </>
        )}
        {dialog.layout === "circular" && (
          <>
            <SelectionStep label={axisPicked ? `Rotation Axis: ${axisPicked}` : "Rotation Axis: Specify Vector"} required={false} count={axisPicked ? 1 : 0} active={dialog.step === "axis"} onActivate={() => patterns.setPatternStep("axis")} />
            <Field label="Vector">
              <Choice label="Rotation Axis Vector" value={dialog.axis.vector} options={AXIS_CHOICES} onChange={(vector) => patterns.updatePatternAxis({ vector })} />
            </Field>
            {dialog.step === "axis" && <DatumList kinds={["axis"]} />}
            {!dialog.axis.ref && !dialog.axis.kept && (
              <Field label="Point">
                <span className="flex gap-0.5">
                  {(["X", "Y", "Z"] as const).map((axis, k) => (
                    <input key={axis} aria-label={`Axis Point ${axis}`} inputMode="decimal" value={dialog.axis.point[k]} onChange={(event) => patterns.updatePatternAxis({ point: dialog.axis.point.map((each, n) => (n === k ? event.target.value : each)) as [string, string, string] })} className={`${INPUT} w-14 text-right`} />
                  ))}
                </span>
              </Field>
            )}
            <Field label="Spacing">
              <Choice label="Angular Spacing" value={dialog.angular.spacing} options={SPACINGS} onChange={(spacing) => patterns.updatePatternDialog({ angular: { ...dialog.angular, spacing } })} />
            </Field>
            {angle("Count", dialog.angular.count, "count", "")}
            {dialog.angular.spacing === "countAndPitch" ? angle("Pitch Angle", dialog.angular.pitch, "pitch", "deg") : angle("Span Angle", dialog.angular.span, "span", "deg")}
          </>
        )}
        {dialog.layout === "reference" && (
          <>
            <ReferenceFeature dialog={dialog} />
          </>
        )}
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** The Component Patterns folder of the Assembly Navigator: each pattern, edited by a double-click. */
export function ComponentPatternsFolder() {
  const state = useApp("assembly");
  const dialog = useApp("assemblyDialog");
  const [open, setOpen] = useState(true);
  const list = patterns.patternsOf(state);
  if (list.length === 0) return null;
  const editing = dialog?.kind === "componentPattern" ? dialog.pattern : null;
  return (
    <div className="flex max-h-[30%] shrink-0 flex-col border-t border-[var(--border)]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1 px-2 py-0.5 text-left text-[13px] font-medium hover:bg-[var(--hover)]">
        <span className="w-3 text-[10px]">{open ? "▾" : "▸"}</span>
        <Icon name="patternComponent" size={13} />
        {t("Component Patterns")}
      </button>
      {open && (
        <ul role="tree" aria-label="Component Patterns" className="min-h-0 overflow-auto pb-0.5 text-[13px]">
          {list.map((pattern) => (
            <li
              key={pattern.id}
              role="treeitem"
              aria-selected={editing === pattern.id}
              data-pattern-id={pattern.id}
              data-instances={pattern.components.length}
              title={pattern.error || `${patterns.patternLabel(pattern)}${pattern.layout === "mirror" ? "" : ". Double-click to edit"}`}
              onDoubleClick={() => void patterns.editComponentPattern(pattern.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                const main = document.querySelector("main")!.getBoundingClientRect();
                store.set({ menu: { x: event.clientX - main.left, y: event.clientY - main.top, items: patterns.patternMenu(pattern.id) } });
              }}
              className={`flex items-center gap-1.5 py-px pr-2 pl-[22px] ${editing === pattern.id ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"} ${pattern.error ? "text-[var(--error)]" : ""}`}
            >
              <span className="truncate">{patterns.patternLabel(pattern)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
