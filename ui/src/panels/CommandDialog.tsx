// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";

import * as app from "../app/controller";
import { heldLabels } from "../app/heldLabels";
import { recentValues } from "../app/recentValues";
import { useApp, type SketchCommand } from "../app/store";
import { quantityOf, readEntry, type Quantity } from "../commands/formula";
import { lengthLabel, toUnits, type Units } from "../app/units";
import { builtBlocks, builtBy, expressionRows, planeTypes, POINT_TYPES, pointFields, pointSteps, pointType, ruleRefusal, stepDone, summarized, takesPoints, type CommandState, type Row, type Rule } from "../commands/model";
import { workPartLabel } from "../app/assembly";
import { BOXED_INPUT, Block, Check, Choice, Dialog, DialogButtons, Field, FieldError, fieldBox, MENU_CARD, MENU_HEADING, Problem, SelectionStep, VALUE_BESIDE_BUTTON, VALUE_WIDTH } from "./Dialog";
import { t, tm } from "../i18n/i18n";
import { FaceFinder } from "./FaceFinder";
import { Icon } from "./icons";

/** A Reverse Direction button of the Create Sketch dialog. */
function Reverse({ label, on, onChange }: { label: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={`mx-1.5 flex items-center gap-2 rounded-[var(--radius-button)] px-1 py-0.5 text-left text-[13px] ${on ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
      <Icon name="reverse" size={15} />
      {t("Reverse Direction")}
    </button>
  );
}

function CreateSketch({ command }: { command: SketchCommand }) {
  const step = (id: SketchCommand["step"]) => () => app.updateCommand({ step: id });
  return (
    <>
      <Block title="Sketch Plane" memory="createSketch">
        <SelectionStep label="Select Planar Face or Plane" count={command.plane ? 1 : 0} active={command.step === "plane"} onActivate={step("plane")} />
        <Reverse label={t("Reverse Plane Normal")} on={command.reverse} onChange={(reverse) => app.updateCommand({ reverse })} />
      </Block>
      <Block title="Sketch Orientation" memory="createSketch">
        <Field label="Reference">
          <Choice label="Reference" value={command.orientation} options={[["horizontal", "Horizontal"], ["vertical", "Vertical"]]} onChange={(orientation) => app.updateCommand({ orientation })} />
        </Field>
        <SelectionStep label="Select Reference" count={command.reference ? 1 : 0} required={false} active={command.step === "reference"} onActivate={step("reference")} />
        {command.reference && <Reverse label={t("Reverse Reference Direction")} on={command.referenceReverse} onChange={(referenceReverse) => app.updateCommand({ referenceReverse })} />}
      </Block>
      <Block title="Sketch Origin" memory="createSketch">
        <Field label="Origin Method">
          <Choice
            label="Origin Method"
            value={command.originMethod}
            options={[["inferred", "Inferred from Selection"], ["workPart", "Work Part Origin"], ["point", "Specify Point"]]}
            onChange={(originMethod) => app.updateCommand({ originMethod })}
          />
        </Field>
        {command.originMethod === "point" && <SelectionStep label="Specify Point" count={command.originPoint ? 1 : 0} active={command.step === "origin"} onActivate={step("origin")} />}
      </Block>
    </>
  );
}

/**
 * A value field. It takes a number or a formula; a formula shows what it comes to. The arrow at
 * its right end opens list: Formula, the expressions that can be referred to, Make Constant, then the
 * values the field took when its dialog was last confirmed.
 */
/** A value of the part in its units: a length in those of the part, anything else as it is. */
const shownValue = (known: Quantity, units: Units | undefined): number => Number((known.length === 1 ? toUnits(known.value, units) : known.value).toFixed(4));

function ValueField({ id, label, unit, value, rule, typed }: { id: string; label: string; unit: string; value: string; rule: Rule; typed?: Readonly<Record<string, number>> }) {
  const errorId = useId();
  const kind = useApp("command")?.kind;
  const [open, setOpen] = useState(false);
  const context = app.context();
  const entry = readEntry(value, context.expressions, unit === "mm" ? (context.units ?? "mm") : undefined, typed);
  // A value typed with its unit, "1 kN", shows what it comes to in the field's.
  const formula = !("error" in entry) && (typeof entry.stored === "string" || /[A-Za-z]/.test(value) || (typed !== undefined && !/^\s*[+-]?[\d.,]+\s*$/.test(value)));
  const names = Object.keys(context.expressions);
  const recent = kind === undefined ? [] : recentValues(app.valuesKey(kind), id);
  const pick = (text: string) => {
    setOpen(false);
    app.setValue(id, text);
  };
  const refused = value.trim() === "" ? "" : "error" in entry ? entry.error : ruleRefusal(rule, label, entry.value);
  return (
    <span
      className="relative flex shrink-0 flex-col items-end gap-0.5"
      // Escape with the menu open closes the menu only: the dialog, and what was typed in it, stay.
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        setOpen(false);
      }}
    >
    <span className="flex items-center gap-1">
      {formula && <span className="text-xs text-[var(--dim)]" title={t("What the formula comes to")}>= {Number(toUnits(entry.value, unit === "mm" ? context.units : undefined).toFixed(4))}</span>}
      <span className={`${fieldBox(Boolean(refused))} ${VALUE_WIDTH} pr-0.5`}>
        <input aria-label={label} aria-invalid={refused ? true : undefined} aria-describedby={refused ? errorId : undefined} value={value} onChange={(event) => app.setValue(id, event.target.value)} className={BOXED_INPUT} />
        {unit && <span className="text-xs text-[var(--dim)]">{unit === "mm" ? lengthLabel(context.units) : unit}</span>}
        <button type="button" aria-label="Formula options" title={`${t(label)}${t(": Formula, Reference, Make Constant, Recent Values")}`} onClick={() => setOpen(!open)} className="rounded-[var(--radius-field)] p-0.5 text-[var(--muted)] hover:bg-[var(--chip)]">
          <Icon name="chevronDown" size={12} />
        </button>
      </span>
    </span>
      {refused && <FieldError id={errorId} text={refused} />}
      {open && (
        <ul role="menu" aria-label="Formula options" className={`absolute right-0 top-6 z-30 max-h-56 min-w-44 overflow-y-auto p-1 text-[13px] ${MENU_CARD}`}>
          <li>
            <button type="button" role="menuitem" className="w-full rounded-[var(--radius-row)] px-2.5 py-0.5 text-left hover:bg-[var(--copper-soft)]" onClick={() => (setOpen(false), app.openPanel("expressions"))}>
              {t("Formula…")}
            </button>
          </li>
          {names.length > 0 && <li className={`mt-1 border-t border-[var(--hairline)] px-2.5 pb-0.5 pt-1.5 ${MENU_HEADING}`}>{t("Reference")}</li>}
          {names.map((name) => (
            <li key={name}>
              <button type="button" role="menuitem" className="flex w-full justify-between gap-4 rounded-[var(--radius-row)] px-2.5 py-0.5 text-left hover:bg-[var(--copper-soft)]" onClick={() => pick(name)}>
                <span>{name}</span>
                <span className="text-[var(--dim)]">{shownValue(quantityOf(context.expressions[name]!), context.units)}</span>
              </button>
            </li>
          ))}
          <li className="mt-1 border-t border-[var(--hairline)] pt-1">
            <button type="button" role="menuitem" disabled={!formula} className="w-full rounded-[var(--radius-row)] px-2.5 py-0.5 text-left enabled:hover:bg-[var(--copper-soft)] disabled:text-[var(--dim)]" onClick={() => !("error" in entry) && pick(String(Number(entry.value.toFixed(9))))}>
              {t("Make Constant")}
            </button>
          </li>
          {recent.length > 0 && <li className={`mt-1 border-t border-[var(--hairline)] px-2.5 pb-0.5 pt-1.5 ${MENU_HEADING}`}>{t("Recent Values")}</li>}
          {recent.map((text) => (
            <li key={text}>
              <button type="button" role="menuitem" aria-label={`Recent value ${text}`} className="w-full rounded-[var(--radius-row)] px-2.5 py-0.5 text-left hover:bg-[var(--copper-soft)]" onClick={() => pick(text)}>
                {text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

/** The selection steps and the fields of a Specify Point row; with `all`, the whole of Point dialog. */
function PointRows({ row, command, all }: { row: Extract<Row, { row: "point" }>; command: CommandState; all: boolean }) {
  const type = pointType(command, row.id);
  const resolved = command.values[`${row.id}.resolved`];
  const apart = !all && summarized(row, command);
  return (
    <>
      {apart && <MadeApart row={row} command={command} open={() => app.openPointDialog(row.id)} />}
      {!apart && pointSteps(row, command).map((step) => (
        <SelectionStep key={step.id} label={step.label} required={!step.optional} done={stepDone(step, command)} active={command.step === step.id} onActivate={() => app.activateStep(step.id)} />
      ))}
      <Field label={all ? "Type" : ""}>
        <span className="flex items-center gap-1">
          <Choice label={`${row.label} Type`} value={type} options={POINT_TYPES} width={all ? undefined : VALUE_BESIDE_BUTTON} onChange={(next) => (all ? app.setValue(`${row.id}.type`, next) : app.setSpecifyType("point", row.id, next))} />
          {!all && (
            <button type="button" aria-label={`${row.label}: Point Dialog`} title={t("Point Dialog")} onClick={() => app.openPointDialog(row.id)} className="flex size-5 items-center justify-center rounded-[var(--radius-button)] text-[var(--dim)] hover:bg-[var(--hover)]">
              <Icon name="point" size={15} />
            </button>
          )}
        </span>
      </Field>
      {!apart && pointFields(row, command, all, app.context().pointExpressions).map((block) => (
        <div key={block.title} role="group" aria-label={block.title} className="flex flex-col gap-1">
          {all && <p className="px-1 pt-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--dim)]">{t(block.title)}</p>}
          {block.rows.map((field, index) => (
            <RowView key={"id" in field ? field.id : index} row={field} command={command} />
          ))}
        </div>
      ))}
      {all && resolved && command.values[`${row.id}.resolvedFor`] && (
        <p aria-label="Point found" className="px-1.5 text-xs text-[var(--dim)]">
          {t("Point at")} {(JSON.parse(resolved) as number[]).map((value) => Number(value.toFixed(4))).join(", ")}.
        </p>
      )}
    </>
  );
}

/** A row whose object its own dialog makes: here only the step holding it, which opens that dialog again. */
function MadeApart({ row, command, open }: { row: Row & { id: string; label: string; optional?: boolean }; command: CommandState; open: () => void }) {
  const done = app.constructorDone(command, row.id);
  return <SelectionStep label={row.label} count={done ? 1 : 0} required={!row.optional} done={done} onActivate={open} />;
}

/** The rows of the Datum Plane or Datum Axis dialog a row builds its object with, under their block titles. */
function BuiltRows({ row, command }: { row: Row; command: CommandState }) {
  return (
    <>
      {builtBlocks(row, command, app.context()).map((block) => (
        <div key={block.title} role="group" aria-label={block.title} className="flex flex-col gap-1">
          <p className="px-1 pt-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--dim)]">{t(block.title)}</p>
          {block.rows.map((inner, index) => (
            <RowView key={"id" in inner ? inner.id : index} row={inner} command={command} />
          ))}
        </div>
      ))}
    </>
  );
}

/** The button at the end of a Specify row that opens its constructor: the object made there is embedded in the feature, never in the history. */
function ConstructorButton({ kind, row }: { kind: "plane" | "vector"; row: Extract<Row, { row: "plane" | "vector" }> }) {
  const name = kind === "plane" ? "Plane" : "Vector";
  return (
    <button type="button" aria-label={`${name} Dialog`} title={`${name} Dialog`} onClick={() => app.openConstructor(kind, row.id)} className="flex size-5 items-center justify-center rounded-[var(--radius-button)] text-[var(--dim)] hover:bg-[var(--hover)]">
      <Icon name={kind === "plane" ? "datumPlane" : "datumAxis"} size={15} />
    </button>
  );
}

/** A Specify Plane or Specify Vector row; with `all`, the whole of Plane or Vector dialog. */
function SpecifyRows({ row, command, all }: { row: Extract<Row, { row: "plane" | "vector" }>; command: CommandState; all: boolean }) {
  const kind = row.row;
  const type = command.values[`${row.id}.type`] || "inferred";
  const built = builtBy(row, command) !== null;
  const count = (command.picks[row.id] ?? []).length;
  const picking = kind === "plane" ? !built : type === "inferred" || type === "twoPoints";
  const done = kind === "vector" && type === "twoPoints" ? count === 2 : !picking || count > 0;
  return (
    <>
      {built && !all && <MadeApart row={row} command={command} open={() => app.openConstructor(kind, row.id)} />}
      {!built && (
        <SelectionStep
          label={row.label}
          count={kind === "plane" ? app.heldCount(command, row.id) : type === "twoPoints" ? count : undefined}
          required={!row.optional}
          done={done}
          active={picking && command.step === row.id}
          onActivate={() => picking && app.activateStep(row.id)}
          trailing={
            !all &&
            kind === "vector" &&
            type === "twoPoints" && (
              <button type="button" aria-label={`${row.label}: Point Dialog`} title={t("Point Dialog")} onClick={() => app.openEmbeddedPoint(row.id)} className="rounded-[var(--radius-field)] p-0.5 text-[var(--dim)] hover:bg-[var(--chip)]">
                <Icon name="point" size={15} />
              </button>
            )
          }
        >
          {kind === "vector" && type === "twoPoints" && <Held command={command} id={row.id} />}
        </SelectionStep>
      )}
      {!(row.row === "plane" && row.existing) && (
      <Field label={all ? "Type" : ""}>
        <span className="flex items-center gap-1">
          <Choice label={`${row.label} Type`} value={type} options={kind === "plane" ? planeTypes() : row.types} width={all ? undefined : VALUE_BESIDE_BUTTON} onChange={(next) => (all ? app.setValue(`${row.id}.type`, next) : app.setSpecifyType(kind, row.id, next))} />
          {!all && <ConstructorButton kind={kind} row={row} />}
        </span>
      </Field>
      )}
      {all && <BuiltRows row={row} command={command} />}
      {kind === "vector" && type === "expression" && expressionRows(row.id, app.context().vectorExpressions ?? [], "Vector").map((inner) => <RowView key={"id" in inner ? inner.id : inner.row} row={inner} command={command} />)}
      {all && kind === "vector" && <RowView row={{ row: "toggle", id: `${row.id}.reverse`, label: "Reverse Direction" }} command={command} />}
    </>
  );
}

/** Point, Plane or Vector dialog, opened from a Specify row of the dialog in progress, which hides while it is open. */
function ConstructorDialog({ command }: { command: CommandState }) {
  const open = useApp("pointDialog");
  if (open === null) return null;
  const [, kind = "point", id] = /^(?:(plane|vector):)?(.*)$/s.exec(open)!;
  const row = app.commandRows(command).find((candidate) => candidate.row === kind && "id" in candidate && candidate.id === id);
  if (!row || (row.row !== "point" && row.row !== "plane" && row.row !== "vector")) return null;
  const title = row.row === "point" ? "Point" : row.row === "plane" ? "Plane" : "Vector";
  return (
    <Dialog title={title} onClose={app.cancelPointDialog} at={{ left: 330, top: 60 }} onSubmit={app.closePointDialog} footer={<DialogButtons complete onOk={app.closePointDialog} onCancel={app.cancelPointDialog} />}>
      {row.row === "point" ? <PointRows row={row} command={command} all /> : <SpecifyRows row={row} command={command} all />}
      <Problem text={app.commandState(command).problem} />
      <button type="submit" hidden />
    </Dialog>
  );
}

/** The objects a step holds, each with a button that takes it out. */
function Held({ command, id }: { command: CommandState; id: string }) {
  const held = command.picks[id] ?? [];
  // Rules and points built in place stay listed whichever step is in progress: what they come to is what the feature is built on.
  if (held.length === 0 || (command.step !== id && !held.some((picked) => picked.kind === "rule" || picked.kind === "embeddedPoint"))) return null;
  const names = heldLabels(held.map((picked) => app.describePicked(picked)));
  return (
    <ul aria-label="Selected objects" className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto text-xs">
      {held.map((picked, index) => (
        <li key={index} className="flex max-w-full items-center gap-1.5 rounded-[var(--radius-field)] bg-[var(--chip)] py-0.5 pl-2 pr-1">
          {picked.kind === "embeddedPoint" ? (
            <button type="button" aria-label={`Edit ${app.describePicked(picked)} ${index + 1}`} title={t("Edit Point")} onClick={() => app.openEmbeddedPoint(id, index)} className="truncate text-left hover:underline">
              {app.describePicked(picked)}
            </button>
          ) : (
            <span className="truncate" title={names[index]}>{names[index]}</span>
          )}
          <button type="button" aria-label={`Remove ${names[index]}`} title={t("Remove")} onClick={() => app.removePick(id, index)} className="shrink-0 text-[var(--dim)] hover:text-[var(--error)]">
            <Icon name="cancel" size={11} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What the fields of a Specify Point show before anything is typed in them: what the engine takes then. */
const POINT_DEFAULTS: Record<string, string> = { x: "0", y: "0", z: "0", dx: "0", dy: "0", dz: "0", angle: "0", locationValue: "50", u: "50", v: "50", percent: "50", offsetDistance: "0" };

/** Reads the file as a data URL and, for an image, its size in pixels; the content is set last, as `changed` reads the rest. */
function FileRow({ id, label, accept }: { id: string; label: string; accept: string }) {
  const [failure, setFailure] = useState("");
  const read = (file: File) => {
    const reader = new FileReader();
    reader.onerror = () => setFailure(`${file.name} could not be read`);
    reader.onload = () => {
      const url = String(reader.result);
      const image = new Image();
      image.onerror = () => setFailure(`${file.name} is not an image this browser decodes`);
      image.onload = () => {
        setFailure("");
        app.setValue(`${id}.name`, file.name);
        app.setValue(`${id}.px`, `${image.naturalWidth}x${image.naturalHeight}`);
        app.setValue(id, url);
      };
      image.src = url;
    };
    reader.readAsDataURL(file);
  };
  return (
    <Field label={label}>
      <span className="flex flex-col">
        <input
          type="file"
          aria-label={label}
          accept={accept}
          className="text-[12px]"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) read(file);
          }}
        />
        {failure && <span className="text-xs text-[var(--error)]">{failure}</span>}
      </span>
    </Field>
  );
}

function RowView({ row, command }: { row: Row; command: CommandState }) {
  const value = (id: string) => command.values[id] ?? "";
  switch (row.row) {
    case "step":
      return (
        <SelectionStep
          label={row.label}
          count={app.heldCount(command, row.id)}
          required={!row.optional}
          done={stepDone(row, command)}
          active={command.step === row.id}
          onActivate={() => app.activateStep(row.id)}
          trailing={
            takesPoints(row) && (
              <button type="button" aria-label={`${row.label}: Point Dialog`} title={t("Point Dialog")} onClick={() => app.openEmbeddedPoint(row.id)} className="rounded-[var(--radius-field)] p-0.5 text-[var(--dim)] hover:bg-[var(--chip)]">
                <Icon name="point" size={15} />
              </button>
            )
          }
        >
          {row.multiple && <Held command={command} id={row.id} />}
        </SelectionStep>
      );
    case "vector":
    case "plane":
      return <SpecifyRows row={row} command={command} all={false} />;
    case "point":
      return <PointRows row={row} command={command} all={Boolean(row.full)} />;
    case "number":
      return (
        <Field label={row.label}>
          <ValueField id={row.id} label={row.aria ?? row.label} unit={row.unit} rule={row.rule} typed={row.typed} value={value(row.id) || (row.id.includes(".") ? POINT_DEFAULTS[row.id.slice(row.id.lastIndexOf(".") + 1)] ?? "" : "")} />
        </Field>
      );
    case "choice":
      return (
        <Field label={row.label}>
          <Choice label={row.label} value={value(row.id)} options={row.options} onChange={(next) => app.setValue(row.id, next)} />
        </Field>
      );
    case "check":
      return <Check label={row.label} checked={value(row.id) === "true"} onChange={(checked) => app.setValue(row.id, checked ? "true" : "")} />;
    case "toggle": {
      const on = value(row.id) === "true";
      return (
        <button type="button" role="checkbox" aria-checked={on} aria-label={row.aria ?? row.label} onClick={() => app.setValue(row.id, on ? "" : "true")} className={`mx-1.5 flex items-center gap-2 rounded-[var(--radius-button)] px-1 py-0.5 text-left text-[13px] ${on ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
          <Icon name="reverse" size={15} />
          {t(row.label)}
        </button>
      );
    }
    case "text":
      return (
        <Field label={row.label}>
          <input aria-label={t(row.label)} value={value(row.id)} onChange={(event) => app.setValue(row.id, event.target.value)} className={BOXED_INPUT} />
        </Field>
      );
    case "static":
      return (
        <Field label={row.label}>
          <span className="text-[13px]">{t(row.text)}</span>
        </Field>
      );
    case "note":
      return <p className="px-1.5 text-xs text-[var(--dim)]">{tm(row.text)}</p>;
    case "warning":
      return (
        <p role="note" aria-label="Left Out" className="px-1.5 text-xs text-[var(--error)]">
          {tm(row.text)}
        </p>
      );
    case "file":
      return <FileRow id={row.id} label={row.label} accept={row.accept} />;
    case "action": {
      const pressed = row.id === "showResult" && value("showResult") === "true";
      return (
        <button type="button" aria-pressed={row.id === "showResult" ? pressed : undefined} onClick={() => app.commandAction(row.id)} className={`rounded-[var(--radius-button)] bg-[var(--chip)] px-2.5 py-1 text-left text-[13px] ${pressed ? "text-[var(--copper)]" : "hover:bg-[var(--chip-hover)]"}`}>
          {pressed ? t("Undo Result") : t(row.label)}
        </button>
      );
    }
    case "faceFinder":
      return <FaceFinder row={row} command={command} />;
    case "list":
      return (
        <ul aria-label={row.label} className="mx-1.5 rounded-[var(--radius-group)] border border-[var(--border)] text-xs">
          {row.items.map((item) => (
            <li key={item.select} className={`flex items-center justify-between px-1.5 ${item.active ? "bg-[var(--row-selected)]" : ""}`}>
              <button type="button" className="flex-1 text-left" onClick={() => app.commandAction(item.select)}>
                {tm(item.text)}
              </button>
              {item.remove && (
                <button type="button" aria-label={`Remove ${item.text}`} onClick={() => app.commandAction(item.remove!)} className="text-[var(--dim)] hover:text-[var(--error)]">
                  <Icon name="cancel" size={11} />
                </button>
              )}
            </li>
          ))}
        </ul>
      );
  }
}

/** The value a collapsed group comes to in a word, when its first row is a choice or a check. */
function summaryOf(rows: Row[], command: CommandState): string | undefined {
  const first = rows[0];
  if (!first) return undefined;
  const value = command.values["id" in first ? first.id : ""] ?? "";
  if (first.row === "choice") return first.options.find(([option]) => option === value)?.[1];
  if (first.row === "check" || first.row === "toggle") return rows.length === 1 ? (value === "true" ? "On" : "Off") : undefined;
  return undefined;
}

/** The Preview group goes to the footer, at the left of the buttons. */
const PREVIEW_GROUP = "Preview";

function PreviewControls({ command }: { command: CommandState }) {
  const preview = app.commandBlocks(command).find((block) => block.title === PREVIEW_GROUP);
  if (!preview) return null;
  return (
    <span className="-ml-1.5 flex items-center gap-2 [&_label]:pr-0">
      {preview.rows.map((row) => {
        if (row.row === "check") return <Check key={row.id} label={row.label} checked={command.values[row.id] === "true"} onChange={(checked) => app.setValue(row.id, checked ? "true" : "")} />;
        if (row.row !== "action") return null;
        const pressed = row.id === "showResult" && command.values.showResult === "true";
        return (
          <button key={row.id} type="button" aria-pressed={row.id === "showResult" ? pressed : undefined} onClick={() => app.commandAction(row.id)} className={`text-[13px] underline underline-offset-[3px] ${pressed ? "text-[var(--copper)]" : "text-[var(--muted)] hover:text-[var(--text)]"}`}>
            {pressed ? t("Undo Result") : t(row.label)}
          </button>
        );
      })}
    </span>
  );
}

function Feature({ command }: { command: CommandState }) {
  return (
    <>
      {app.commandBlocks(command).filter((block) => block.title !== PREVIEW_GROUP).map((block) => (
        <Block key={block.title} title={block.title} collapsed={block.collapsed} memory={command.kind} summary={summaryOf(block.rows, command)}>
          {block.rows.map((row, index) => (
            <RowView key={"id" in row ? row.id : `${row.row}-${index}`} row={row} command={command} />
          ))}
        </Block>
      ))}
    </>
  );
}

/** The dialog of the modelling command in progress, with blocks, steps and buttons. */
export function CommandDialog() {
  const command = useApp("command");
  const busy = useApp("busy");
  const constructing = useApp("pointDialog") !== null;
  // Read so that the dialog follows the part and the selection intent it is described against.
  useApp("names");
  useApp("intent");
  // The subtitle names the file and the work part, which both come from these.
  const fileName = useApp("fileName");
  useApp("assembly");
  if (!command) return null;
  const sketch = command.kind === "createSketch";
  // While a Point, Plane or Vector dialog builds one of its objects, the dialog of the feature steps aside.
  if (constructing && !sketch) return null;
  const { complete, problem } = app.commandState(command);
  const creating = !sketch && (command as CommandState).editing === null;
  const editing = sketch ? null : (command as CommandState).editing;
  const subtitle = [editing !== null ? app.featureLabel(editing) : null, workPartLabel() ?? fileName].filter(Boolean).join(" · ");
  return (
    <Dialog
      title={app.commandTitle(command)}
      subtitle={subtitle || undefined}
      footerStart={sketch ? undefined : <PreviewControls command={command as CommandState} />}
      onClose={() => void app.cancelDialog()}
      onReset={app.resetCommand}
      onSubmit={() => complete && void app.confirmCommand()}
      notice={problem ? <Problem text={problem} /> : undefined}
      footer={
        <DialogButtons key={app.commandTitle(command)} applied={creating && app.commandApplied(command.kind)} failed={!sketch && Boolean((command as CommandState).error)} complete={complete && !busy} onOk={() => void app.confirmCommand()} onApply={creating ? () => void app.confirmCommand(true) : undefined} onCancel={() => void app.cancelDialog()} />
      }
    >
      {sketch ? <CreateSketch command={command as SketchCommand} /> : <Feature command={command as CommandState} />}
      {/* Enter in a field runs the default action, as the middle mouse button does. */}
      <button type="submit" hidden />
    </Dialog>
  );
}

/** The dialog of the command in progress, and the Point dialog one of its rows opened. */
export function CommandDialogs() {
  const command = useApp("command");
  // Read so that the Point dialog follows what its steps pick.
  useApp("names");
  return (
    <>
      <CommandDialog />
      {command && command.kind !== "createSketch" && <ConstructorDialog command={command as CommandState} />}
    </>
  );
}
