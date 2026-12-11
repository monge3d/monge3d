// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { closeAssemblyDialog, componentLabel } from "../app/assembly";
import { patternsOf } from "../app/componentPatterns";
import { componentPropertiesApply, updateComponentProperties } from "../app/componentProperties";
import { componentAt } from "../app/assemblyModel";
import { componentName } from "../app/componentMenuModel";
import { EXPRESSION_SHOW, listedExpressions, type ExpressionShow } from "../app/expressionList";
import { componentNameProblem, deformShown, deformStored, deformValues, PROPERTIES_TABS, withDeformValue, type ComponentPropertiesDialog, type DeformExpression } from "../app/componentPropertiesModel";
import type { AssemblyComponent } from "../engine/types";
import { useApp } from "../app/store";
import { formatLength, lengthLabel, toUnits } from "../app/units";
import { attributesOf, rowsText, textRows } from "../app/userAttributes";
import { AttributesEditor } from "./AttributesEditor";
import { Block, Choice, Dialog, DialogButtons, Field, INPUT, Problem } from "./Dialog";
import { t } from "../i18n/i18n";

const DEFAULT_OVERRIDE = "#e07b39";
const SET_LABELS: Record<string, string> = { model: "Model", entire: "Entire Part", empty: "Empty" };

const round = (value: number, digits = 4) => String(Number(value.toFixed(digits)));

function Toggle({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange(checked: boolean): void }) {
  return (
    <label className={`flex items-center gap-2 px-1.5 text-[13px] ${disabled ? "text-[var(--text-dim)]" : ""}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      {t(label)}
    </label>
  );
}

function ReadOnly({ label, value }: { label: string; value: string }) {
  return (
    <Field label={label}>
      <output aria-label={label} className="max-w-44 truncate text-right text-[13px]">
        {value}
      </output>
    </Field>
  );
}

/** Measured in the assembly shown, and said in its units. */
function Weight({ dialog }: { dialog: ComponentPropertiesDialog }) {
  const units = useApp("document")?.units;
  const weight = dialog.weight;
  if (weight === null) return <p className="px-1.5 text-xs text-[var(--text-dim)]">{t("Measuring…")}</p>;
  if (typeof weight === "string") return <p className="px-1.5 text-xs text-[var(--text-dim)]">{weight}</p>;
  return (
    <Block title="Mass Properties">
      <ReadOnly label="Mass" value={`${round(weight.mass, 6)} kg`} />
      <ReadOnly label="Volume" value={formatLength(weight.volume, units, 3)} />
      <ReadOnly label="Surface Area" value={formatLength(weight.area, units, 2)} />
      <ReadOnly label="Centroid" value={`${weight.centroid.map((value) => round(toUnits(value, units))).join(", ")} ${lengthLabel(units)}`} />
      <ReadOnly label="Density" value={`${round(weight.density * 1e9, 2)} kg/m³`} />
      <ReadOnly label="Bodies" value={String(weight.bodies)} />
    </Block>
  );
}

/**
 * Values of the component's own for expressions of its part: a number, or a formula of the expressions of the
 * assembly, which then drives it. An empty field leaves the value of the part.
 */
function Deform({ dialog, component, locked }: { dialog: ComponentPropertiesDialog; component: AssemblyComponent | undefined; locked: boolean }) {
  const [show, setShow] = useState<ExpressionShow>("all");
  const [filter, setFilter] = useState("");
  const all = dialog.expressions;
  if (all === null) return <p className="px-1.5 text-xs text-[var(--text-dim)]">{t("Reading the expressions of the part…")}</p>;
  if (typeof all === "string") return <p className="px-1.5 text-xs text-[var(--text-dim)]">{all}</p>;
  const listed = listedExpressions(all, show, filter);
  const values = new Map(deformValues(dialog.deform).map((value) => [value.name, value.formula]));
  const units = component?.units;
  const rows = (expressions: DeformExpression[]) =>
    expressions.map((expression) => (
      <Field key={expression.name} label={expression.name}>
        <input
          aria-label={`Value of ${expression.name}`}
          placeholder={deformShown(expression.formula, expression.unit, units)}
          title={`Value of the part: ${deformShown(expression.formula, expression.unit, units)}${expression.unit === "length" ? ` ${lengthLabel(units)}` : ""}`}
          value={deformShown(values.get(expression.name) ?? "", expression.unit, units)}
          disabled={locked}
          onChange={(event) => updateComponentProperties({ deform: withDeformValue(dialog.deform, expression.name, deformStored(event.target.value, expression.unit, units)) })}
          className={`${INPUT} w-36 ${values.has(expression.name) ? "font-medium" : ""}`}
        />
      </Field>
    ));
  const own = listed.filter((expression) => expression.source === "part");
  const features = listed.filter((expression) => expression.source === "feature");
  const sketches = listed.filter((expression) => expression.source === "sketch");
  return (
    <>
      {component?.deformError ? <Problem text={`Shown as its part: ${component.deformError}`} /> : null}
      <Block title="Listed Expressions">
        <Field label="Show">
          <Choice<ExpressionShow> label="Show" value={show} options={EXPRESSION_SHOW} onChange={setShow} />
        </Field>
        <Field label="Filter">
          <input aria-label="Filter" value={filter} onChange={(event) => setFilter(event.target.value)} className={`${INPUT} w-40`} />
        </Field>
      </Block>
      {listed.length === 0 && <p className="px-1.5 text-xs text-[var(--text-dim)]">{t("No expression matches.")}</p>}
      {own.length > 0 && <Block title="Part Expressions">{rows(own)}</Block>}
      {features.length > 0 && <Block title="Feature Expressions">{rows(features)}</Block>}
      {sketches.length > 0 && <Block title="Sketch Expressions">{rows(sketches)}</Block>}
      <button type="button" disabled={locked || values.size === 0} onClick={() => updateComponentProperties({ deform: "[]" })} className="mx-1.5 rounded-[var(--radius-button)] border border-[var(--border)] bg-[var(--panel)] px-2 py-0.5 text-[13px] enabled:hover:bg-[var(--hover)] disabled:opacity-60">
        {t("Remove Deformation")}
      </button>
    </>
  );
}

/** Component Properties: the name, the overrides and the state of one component, and what is known of its part. */
export function ComponentProperties({ dialog }: { dialog: ComponentPropertiesDialog }) {
  const state = useApp("assembly");
  const openParts = useApp("openParts");
  const found = componentAt(state?.components ?? [], dialog.path ?? [dialog.component]);
  const holder = dialog.path ? componentAt(state?.components ?? [], dialog.path.slice(0, -1)) : undefined;
  const locked = dialog.path ? (holder ? componentName(holder) : "its parent assembly") : null;
  const read = attributesOf(textRows(dialog.attributes));
  const problem = found && !locked ? (componentNameProblem(dialog.name, found, state?.components ?? []) ?? ("problem" in read ? read.problem : null)) : null;
  const open = found ? openParts.find((part) => part.doc === found.doc) : undefined;
  const seed = found?.pattern !== undefined ? patternsOf(state).find((each) => each.id === found.pattern)?.seed : undefined;
  const seedOf = found?.pattern === undefined ? null : typeof seed === "number" ? componentLabel(seed) : "the component it repeats";
  const fixed = seedOf !== null || locked !== null;
  const title = found ? `Component Properties: ${found.name || found.partName}` : "Component Properties";
  return (
    <Dialog
      title="Component Properties"
      onClose={closeAssemblyDialog}
      onSubmit={() => componentPropertiesApply(true)}
      width={340}
      footer={<DialogButtons complete={found !== undefined && problem === null} onOk={() => componentPropertiesApply(true)} onApply={locked === null ? () => componentPropertiesApply(false) : undefined} failed={Boolean(dialog.error)} onCancel={closeAssemblyDialog} />}
    >
      <p className="truncate px-1.5 text-xs text-[var(--text-dim)]">{title}</p>
      {locked !== null && <p className="px-1.5 text-xs text-[var(--text-dim)]">{t("Component of")} {locked}{t(": display")} {locked} {t("to change")}</p>}
      <div role="tablist" aria-label="Component Properties tabs" className="flex flex-wrap gap-0.5 border-b border-[var(--border)] px-1">
        {PROPERTIES_TABS.map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={dialog.tab === value} onClick={() => updateComponentProperties({ tab: value })} className={`rounded-t-[var(--radius-button)] px-2 py-0.5 text-[13px] ${dialog.tab === value ? "bg-[var(--active)] font-medium" : "text-[var(--text-dim)] hover:bg-[var(--hover)]"}`}>
            {label}
          </button>
        ))}
      </div>
      {dialog.tab === "general" && (
        <Block title="Names">
          <Field label="Component Name">
            <input aria-label="Component Name" value={dialog.name} disabled={locked !== null} onChange={(event) => updateComponentProperties({ name: event.target.value })} className={`${INPUT} w-44`} />
          </Field>
          <ReadOnly label="Part Name" value={found?.partName || "(not known)"} />
        </Block>
      )}
      {dialog.tab === "assembly" && (
        <>
          {seedOf !== null && <p className="px-1.5 text-xs text-[var(--text-dim)]">{t("Seed:")} {seedOf}</p>}
          <Block title="Settings">
            <Toggle label="Reference Only" checked={dialog.referenceOnly} disabled={fixed} onChange={(referenceOnly) => updateComponentProperties({ referenceOnly })} />
            <Toggle label="Non-Sectioned" checked={dialog.nonSectioned} disabled={fixed} onChange={(nonSectioned) => updateComponentProperties({ nonSectioned })} />
          </Block>
          <Block title="Display Overrides">
            <Toggle label="Color Override" checked={dialog.colour !== null} disabled={fixed} onChange={(on) => updateComponentProperties({ colour: on ? DEFAULT_OVERRIDE : null })} />
            {dialog.colour !== null && (
              <Field label="Color">
                <input type="color" aria-label="Override Color" value={dialog.colour} disabled={fixed} onChange={(event) => updateComponentProperties({ colour: event.target.value })} className="h-6 w-16 cursor-pointer rounded-[var(--radius-field)] border border-[var(--border)] bg-[var(--panel)] disabled:opacity-60" />
              </Field>
            )}
            <Field label="Translucency">
              <span className="flex items-center gap-1">
                <input type="range" aria-label="Translucency" min={0} max={90} step={10} value={dialog.translucency} disabled={fixed} onChange={(event) => updateComponentProperties({ translucency: Number(event.target.value) })} className="w-28" />
                <span className="w-6 text-right text-xs">{dialog.translucency}</span>
              </span>
            </Field>
            <button type="button" disabled={fixed || (dialog.colour === null && dialog.translucency === 0 && !dialog.lineOverride && !dialog.faceOverride)} onClick={() => updateComponentProperties({ colour: null, translucency: 0, lineOverride: false, faceOverride: false })} className="mx-1.5 rounded-[var(--radius-button)] border border-[var(--border)] bg-[var(--panel)] px-2 py-0.5 text-[13px] enabled:hover:bg-[var(--hover)] disabled:opacity-60">
              {t("Remove Component Display Override")}
            </button>
          </Block>
        </>
      )}
      {dialog.tab === "parameters" && (
        <Block title="Suppression">
          <Field label="State">
            <Choice label="Suppression State" value={dialog.suppressed ? "always" : "never"} options={[["never", "Never Suppressed"], ["always", "Always Suppressed"]]} disabled={locked !== null} onChange={(value) => updateComponentProperties({ suppressed: value === "always" })} />
          </Field>
          {found?.individuallyPositioned && <p className="px-1.5 text-xs text-[var(--text-dim)]">{t("Individually positioned")}</p>}
        </Block>
      )}
      {dialog.tab === "partFile" && (
        <Block title="Part File">
          <ReadOnly label="Part Name" value={found?.partName || "(not known)"} />
          <ReadOnly label="Units" value={found?.units === "in" ? "Inches" : found?.units === "mm" ? "Millimeters" : "(not known)"} />
          <ReadOnly label="Load State" value={found?.loaded ? "Loaded" : "Not loaded"} />
          <ReadOnly label="Modified" value={open ? (open.dirty ? "Yes, not saved" : "No") : "Not open in a window"} />
          <ReadOnly label="Reference Set" value={SET_LABELS[found?.referenceSet ?? ""] ?? found?.referenceSet ?? ""} />
        </Block>
      )}
      {dialog.tab === "deform" && <Deform dialog={dialog} component={found} locked={locked !== null} />}
      {dialog.tab === "attributes" && (
        <>
          <AttributesEditor rows={textRows(dialog.attributes)} disabled={locked !== null} onChange={(rows) => updateComponentProperties({ attributes: rowsText(rows) })} />
          {found?.partAttributes && Object.keys(found.partAttributes).length > 0 && (
            <Block title="Part Attributes">
              {Object.entries(found.partAttributes).map(([title, value]) => (
                <ReadOnly key={title} label={title} value={String(value)} />
              ))}
            </Block>
          )}
        </>
      )}
      {dialog.tab === "weight" && <Weight dialog={dialog} />}
      {(dialog.error || problem) && <Problem text={dialog.error || problem || ""} />}
    </Dialog>
  );
}
