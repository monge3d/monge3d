// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, type ReactNode } from "react";

import { engine } from "../../app/controller";
import type { AnnotationFields, DrawingView, LaidAnnotation, NoteReferences, FrameRow, GeometricCharacteristic, SurfaceLay, WeldSymbolType } from "../../engine/types";
import { Block, Choice, CloseButton, Dialog, DialogButtons, Field, INPUT, Problem } from "../../panels/Dialog";
import { closeCommand, dimensionsKey, displayedDrawing, shownSheet, updateCommand, useDrawingUi } from "../drawing";
import { takesFit } from "../dimension";
import { annotationLabel, CHARACTERISTICS, CROSSHATCH_PATTERNS, FILL_PATTERNS, FIT_CLASSES, FORM_CHARACTERISTICS, isHatchKind, KIND_TITLES, LAYS, singleRows, TOLERANCE_TYPES, toleranceInputs, withDeviations, zoneShapes, defaultZone, DUAL_PLACEMENTS, WELD_SYMBOLS, type AnnotationCommand, type DimensionEditDialog, type ToleranceForm } from "./annotation";
import { HoleTableBlock } from "../holes/HoleTableBlock";
import { BalloonHint, PartsListBlock, RevisionTableBlock, TabularNoteBlock } from "../tables/TableDialogs";
import { isTableKind } from "../tables/tables";
import { isCentreKind, isCircularKind, type CentreKind } from "./centerlines";
import { inheritedFields, insertAtCaret, referencesIn, SYMBOL_GROUPS } from "./noteText";
import { t } from "../../i18n/i18n";
import { applyAnnotation, applyDimensionEdit, createCircularCenterline, createHatchFromCurves, setAnnotationFields, setHatchMode, setLeaderStyle } from "./commands";

/** A list with its name beside it, as the other fields of these dialogs. */
function Labelled<T extends string>(props: { label: string; value: T; options: [T, string][]; onChange(value: T): void; disabled?: boolean }) {
  return (
    <Field label={props.label}>
      <Choice {...props} />
    </Field>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-center gap-1.5 px-1.5 py-0.5 text-[13px]">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {t(label)}
    </label>
  );
}

function Text({ label, value, onChange, placeholder, width = "w-40" }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; width?: string }) {
  return (
    <Field label={label}>
      <input aria-label={label} value={value} placeholder={placeholder && t(placeholder)} onChange={(event) => onChange(event.target.value)} className={`${INPUT} ${width}`} />
    </Field>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="px-1.5 text-[12px] text-[var(--text-dim)]">{typeof children === "string" ? t(children) : children}</p>;
}

function leaderLabel(command: AnnotationCommand, views: DrawingView[]): string {
  if (command.leaders.length === 0) return command.id === null ? t("None") : t("As placed");
  return command.leaders
    .map((each) => {
      if (!each.pick) return "Point";
      const view = views.find((one) => one.id === each.pick?.view)?.name ?? "";
      const curve = each.pick.curve;
      return `${curve.type === "circle" ? "Arc" : curve.type === "line" ? "Line" : "Curve"} in ${view}`;
    })
    .join(", ");
}

function LeaderBlock({ command, views }: { command: AnnotationCommand; views: DrawingView[] }) {
  const terminal = command.annotation !== "datumFeature" && command.annotation !== "datumTarget" && command.annotation !== "weld";
  const balloon = command.annotation === "balloon";
  return (
    <Block title="Leader">
      <Field label="Select Terminating Object">
        <span data-leaders={command.leaders.length} className="text-[13px]">
          {leaderLabel(command, views)}
        </span>
      </Field>
      {terminal && (
        <>
          <Labelled label="Arrowhead" value={command.arrow} options={[["arrow", "Filled Arrow"], ["dot", "Filled Dot"], ["none", "None"]]} onChange={(arrow) => setLeaderStyle({ arrow })} />
          {!balloon && <Check label="Stub" checked={command.stub} onChange={(stub) => setLeaderStyle({ stub })} />}
          {command.annotation === "featureControlFrame" && (command.leaders.length > 0 || command.placedLeaders === true) && (
            <Labelled label="All Around" value={command.fields.around ?? ""} options={[["", "None"], ["allAround", "All Around"], ["allOver", "All Over"]]} onChange={(around) => setAnnotationFields({ around: around || undefined })} />
          )}
        </>
      )}
    </Block>
  );
}

/** What notes on the sheet shown can reference, asked again at each revision of the drawing (a change of the master part is one). */
function useNoteReferences(): NoteReferences | null {
  useDrawingUi("annotations");
  const shown = displayedDrawing();
  const sheet = shown ? shownSheet(shown.doc, shown.drawing)?.id : undefined;
  const key = shown && sheet !== undefined ? `${shown.doc}:${sheet}:${shown.revision}` : "";
  const [read, setRead] = useState<{ key: string; references: NoteReferences } | null>(null);
  useEffect(() => {
    if (!shown || sheet === undefined) return;
    let live = true;
    engine.noteReferences(shown.doc, sheet).then(
      (references) => live && setRead({ key, references }),
      () => live && setRead(null),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names the doc, sheet and revision.
  }, [key]);
  return read?.key === key ? read.references : null;
}

/** The notes of the sheet shown, as last laid out. */
function useSheetNotes(): LaidAnnotation[] {
  const lists = useDrawingUi("annotations");
  const shown = displayedDrawing();
  const sheet = shown ? shownSheet(shown.doc, shown.drawing)?.id : undefined;
  const list = shown && sheet !== undefined ? (lists[dimensionsKey(shown.doc, sheet, shown.revision)]?.annotations ?? []) : [];
  return list.filter((each) => each.kind === "note");
}

/** Note dialog with the standard font: the Text Input box, its Symbol palette, the Insert group's attributes and expressions, Inherit, and the few settings of the General tab done here. */
function NoteBlock({ command }: { command: AnnotationCommand }) {
  const fields = command.fields;
  const area = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const references = useNoteReferences();
  const sheetNotes = useSheetNotes();
  const notes = sheetNotes.filter((each) => each.id !== command.id);
  const edited = sheetNotes.find((each) => each.id === command.id && each.text === fields.text);
  const unresolved = command.preview && command.preview.text === fields.text ? command.preview.unresolved : edited?.unresolved;
  useEffect(() => {
    if (caret.current === null || !area.current) return;
    area.current.focus();
    area.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [fields.text]);
  const insert = (value: string) => {
    const box = area.current;
    const text = fields.text ?? "";
    const typed = insertAtCaret(text, box?.selectionStart ?? text.length, box?.selectionEnd ?? text.length, value);
    if (typed.text === text) {
      // Nothing changes, so no render brings the caret back: it is put there now.
      box?.focus();
      box?.setSelectionRange(typed.caret, typed.caret);
      return;
    }
    caret.current = typed.caret;
    setAnnotationFields({ text: typed.text });
  };
  const known = new Set(references ? [...references.attributes, ...references.expressions].map((each) => each.reference.slice(1, -1)) : []);
  // Before the engine has laid the text out: the references that are in neither list, a format or the & left aside.
  const unknown = unresolved ?? (references ? referencesIn(fields.text ?? "").filter((reference) => !known.has(reference.replace(/^X[^@]*@/, "X@").replace(/^W&@/, "W@"))) : []);
  return (
    <>
      <Block title="Text Input">
        <textarea
          ref={area}
          aria-label="Note text"
          autoFocus
          rows={4}
          value={fields.text ?? ""}
          placeholder={t("Type the note; Enter starts a new line")}
          onChange={(event) => setAnnotationFields({ text: event.target.value })}
          onKeyDown={(event) => event.stopPropagation()}
          className="mx-1.5 resize-y rounded-[var(--radius-field)] border border-[var(--border)] bg-[var(--field)] px-1.5 py-1 font-[osifont,sans-serif] text-[13px] outline-none focus:border-[var(--accent)]"
        />
        {unknown.length > 0 && <Problem text={`Unknown reference${unknown.length > 1 ? "s" : ""}, shown as [?...]: ${unknown.map((each) => `<${each}>`).join(" ")}`} />}
      </Block>
      <Block title="Inherit" collapsed memory="note">
        <Field label="Select Note">
          <select
            aria-label="Inherit from note"
            value=""
            disabled={notes.length === 0}
            onChange={(event) => {
              const from = notes.find((each) => String(each.id) === event.target.value);
              if (from) setAnnotationFields(inheritedFields(from));
            }}
            className={`${INPUT} w-40`}
          >
            <option value="">{notes.length === 0 ? t("No other note") : t("Choose a note")}</option>
            {notes.map((each) => (
              <option key={each.id} value={each.id}>
                {annotationLabel(each)}
              </option>
            ))}
          </select>
        </Field>
      </Block>
      {/* Monge3D opens the palette and the Insert group from the text box's shortcut toolbar and the General tab: folded here until asked, remembered once opened. */}
      <Block title="Insert" collapsed memory="note">
        <div aria-label="Symbols" className="flex flex-col gap-0.5 px-1.5">
          {SYMBOL_GROUPS.map((group) => (
            <div key={group.name} role="group" aria-label={group.name} className="flex flex-wrap items-center gap-0.5">
              <span className="w-16 text-[11px] text-[var(--text-dim)]">{group.name}</span>
              {group.symbols.map((symbol) => (
                <button
                  key={symbol.text}
                  type="button"
                  title={symbol.title}
                  aria-label={`Insert ${symbol.title}`}
                  data-symbol={symbol.text}
                  // The caret stays in the text box while the button is pressed.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insert(symbol.text)}
                  className="h-6 min-w-6 rounded-[var(--radius-button)] border border-[var(--border)] bg-[var(--field)] px-1 font-[osifont,sans-serif] text-[13px] hover:border-[var(--accent)]"
                >
                  {symbol.text}
                </button>
              ))}
            </div>
          ))}
        </div>
        <Field label="Insert Attribute">
          <select aria-label="Insert Attribute" value="" disabled={!references} onChange={(event) => event.target.value && insert(event.target.value)} className={`${INPUT} w-40`}>
            <option value="">{t("Choose an attribute")}</option>
            {(references?.attributes ?? []).map((each) => (
              <option key={each.reference} value={each.reference}>
                {`${each.label}${each.value ? ` (${each.value})` : ""}`}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Insert Expression">
          <select aria-label="Insert Expression" value="" disabled={!references || references.expressions.length === 0} onChange={(event) => event.target.value && insert(event.target.value)} className={`${INPUT} w-40`}>
            <option value="">{references && references.expressions.length === 0 ? t("The part has no expression") : t("Choose an expression")}</option>
            {(references?.expressions ?? []).map((each) => (
              <option key={each.reference} value={each.reference}>
                {`${each.name} = ${each.formula}`}
              </option>
            ))}
          </select>
        </Field>
      </Block>
      <Block title="Settings" collapsed memory="note">
        <Text label="Character Height" value={fields.height === undefined ? "" : String(fields.height)} onChange={(value) => setAnnotationFields({ height: value.trim() === "" ? undefined : Number(value) })} width="w-20" />
        <Labelled label="Text Alignment" value={fields.align ?? "left"} options={[["left", "Left"], ["center", "Center"], ["right", "Right"]]} onChange={(align) => setAnnotationFields({ align })} />
        <Check label="Underline" checked={fields.underline === true} onChange={(underline) => setAnnotationFields({ underline })} />
      </Block>
    </>
  );
}

const ZONE_OPTIONS: ["" | "diameter" | "sphericalDiameter", string][] = [
  ["", "None"],
  ["diameter", "Ø Diameter"],
  ["sphericalDiameter", "SØ Spherical Diameter"],
];

const MODIFIERS: ["" | "M" | "L", string][] = [
  ["", "None"],
  ["M", "Ⓜ Maximum Material"],
  ["L", "Ⓛ Least Material"],
];

function FrameBlock({ fields }: { fields: AnnotationFields }) {
  const form = FORM_CHARACTERISTICS.includes(fields.characteristic ?? "position");
  const datums = fields.datums ?? [];
  const setDatum = (index: number, patch: Partial<{ letter: string; modifier?: "M" | "L" }>) => {
    const next = [0, 1, 2].map((k) => datums[k] ?? { letter: "" });
    next[index] = { ...next[index]!, ...patch };
    if (patch.modifier === undefined && "modifier" in patch) delete next[index]!.modifier;
    setAnnotationFields({ datums: next });
  };
  return (
    <>
      <Block title="Frame">
        <Labelled label="Characteristic" value={fields.characteristic ?? "position"} options={CHARACTERISTICS} onChange={(characteristic: GeometricCharacteristic) => setAnnotationFields({ characteristic, zone: defaultZone(characteristic) })} />
        <Labelled label="Tolerance Zone Shape" value={fields.zone ?? ""} options={ZONE_OPTIONS.filter(([zone]) => zone === "" || zoneShapes(fields.characteristic ?? "position").includes(zone))} onChange={(zone) => setAnnotationFields({ zone })} />
        <Text label="Tolerance" value={fields.tolerance ?? ""} onChange={(tolerance) => setAnnotationFields({ tolerance })} placeholder="0.05" width="w-20" />
        <Labelled label="Material Condition" value={fields.material ?? ""} options={MODIFIERS} onChange={(material) => setAnnotationFields({ material })} />
      </Block>
      <Block title="Datum References">
        {form ? (
          <Hint>{t("No datum")}</Hint>
        ) : (
          ["Primary", "Secondary", "Tertiary"].map((name, index) => (
            <Field key={name} label={name}>
              <span className="flex gap-1">
                <input aria-label={`${name} Datum`} value={datums[index]?.letter ?? ""} maxLength={5} onChange={(event) => setDatum(index, { letter: event.target.value.toUpperCase() })} className={`${INPUT} w-12`} />
                <select aria-label={`${name} Datum Modifier`} value={datums[index]?.modifier ?? ""} onChange={(event) => setDatum(index, { modifier: (event.target.value || undefined) as "M" | "L" | undefined })} className={`${INPUT} w-16`}>
                  <option value="">-</option>
                  <option value="M">Ⓜ</option>
                  <option value="L">Ⓛ</option>
                </select>
              </span>
            </Field>
          ))
        )}
      </Block>
      <ModifiersBlock fields={fields} />
      <RowsBlock fields={fields} />
    </>
  );
}

type FieldsSetter = (patch: Partial<AnnotationFields>) => void;

/** The modifiers of a frame's first row and its between indicator; `set` changes the fields of the dialog that shows them. */
export function ModifiersBlock({ fields, set = setAnnotationFields }: { fields: AnnotationFields; set?: FieldsSetter }) {
  const setBetween = (end: "from" | "to", value: string) => {
    const next = { from: fields.between?.from ?? "", to: fields.between?.to ?? "", [end]: value.toUpperCase() };
    set({ between: next.from === "" && next.to === "" ? undefined : next });
  };
  return (
    <Block title="Modifiers">
      <Text label="Offset Zone UZ" value={fields.unequal ?? ""} onChange={(unequal) => set({ unequal: unequal || undefined })} placeholder="+0.05" width="w-20" />
      <Check label="Common Zone (CZ)" checked={fields.cz === true} onChange={(cz) => set({ cz: cz || undefined })} />
      <Check label="Free State Ⓕ" checked={fields.freeState === true} onChange={(freeState) => set({ freeState: freeState || undefined })} />
      <Check label="Projected Zone Ⓟ" checked={fields.projected !== undefined} onChange={(on) => set({ projected: on ? "" : undefined })} />
      {fields.projected !== undefined && <Text label="Projected Length" value={fields.projected} onChange={(projected) => set({ projected })} placeholder={t("By a dimension")} width="w-24" />}
      <Field label="Between">
        <span className="flex items-center gap-1">
          <input aria-label="Between From" value={fields.between?.from ?? ""} maxLength={2} onChange={(event) => setBetween("from", event.target.value)} className={`${INPUT} w-10`} />
          <span className="text-[13px]">↔</span>
          <input aria-label="Between To" value={fields.between?.to ?? ""} maxLength={2} onChange={(event) => setBetween("to", event.target.value)} className={`${INPUT} w-10`} />
        </span>
      </Field>
    </Block>
  );
}

/** Stacked frames and its Composite frame: the rows below the first, each a line of the dialog. */
export function RowsBlock({ fields, set = setAnnotationFields }: { fields: AnnotationFields; set?: FieldsSetter }) {
  const setFields = set;
  const rows = fields.segments ?? [];
  const composite = fields.composite === true;
  const setRows = (next: FrameRow[]) => setFields({ segments: next.length > 0 ? next : undefined, ...(next.length === 0 ? { composite: false } : {}) });
  const setRow = (index: number, patch: Partial<FrameRow>) => setRows(rows.map((row, k) => (k === index ? { ...row, ...patch } : row)));
  const setRowDatum = (index: number, k: number, letter: string) => {
    const datums = [0, 1, 2].map((d) => rows[index]?.datums?.[d] ?? { letter: "" });
    datums[k] = { ...datums[k]!, letter: letter.toUpperCase() };
    setRow(index, { datums });
  };
  return (
    <Block title="Rows">
      <Labelled label="Frame" value={composite ? "composite" : "single"} options={[["single", "Single (Stacked Rows)"], ["composite", "Composite"]]} onChange={(value) => setFields(value === "composite" ? { composite: true, ...(rows.length === 0 ? { segments: [{ tolerance: "" }] } : {}) } : { composite: false, ...(rows.length > 0 ? { segments: singleRows(fields) } : {}) })} />
      {rows.map((row, index) => (
        <Field key={index} label={`Row ${index + 2}`}>
          <span data-frame-row={index + 2} className="flex flex-wrap items-center gap-1">
            {!composite && (
              <select aria-label={`Row ${index + 2} Characteristic`} value={row.characteristic ?? fields.characteristic ?? "position"} onChange={(event) => setRow(index, { characteristic: event.target.value as GeometricCharacteristic, zone: defaultZone(event.target.value as GeometricCharacteristic) || undefined })} className={`${INPUT} w-28`}>
                {CHARACTERISTICS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
            <select aria-label={`Row ${index + 2} Zone`} value={row.zone ?? ""} onChange={(event) => setRow(index, { zone: event.target.value as FrameRow["zone"] })} className={`${INPUT} w-12`}>
              <option value="">-</option>
              {zoneShapes(composite ? (fields.characteristic ?? "position") : (row.characteristic ?? fields.characteristic ?? "position")).map((zone) => (
                <option key={zone} value={zone}>
                  {zone === "diameter" ? "Ø" : "SØ"}
                </option>
              ))}
            </select>
            <input aria-label={`Row ${index + 2} Tolerance`} value={row.tolerance} placeholder="0.05" onChange={(event) => setRow(index, { tolerance: event.target.value })} aria-invalid={row.tolerance.trim() === ""} className={`${INPUT} w-14 ${row.tolerance.trim() === "" ? "border-[var(--danger,#d9534f)]" : ""}`} />
            <select aria-label={`Row ${index + 2} Material`} value={row.material ?? ""} onChange={(event) => setRow(index, { material: event.target.value as FrameRow["material"] })} className={`${INPUT} w-12`}>
              <option value="">-</option>
              <option value="M">Ⓜ</option>
              <option value="L">Ⓛ</option>
            </select>
            {[0, 1, 2].map((k) => (
              <input key={k} aria-label={`Row ${index + 2} Datum ${k + 1}`} value={row.datums?.[k]?.letter ?? ""} maxLength={5} disabled={!composite && FORM_CHARACTERISTICS.includes(row.characteristic ?? "position")} onChange={(event) => setRowDatum(index, k, event.target.value)} className={`${INPUT} w-9`} />
            ))}
            <button type="button" aria-label={`Remove Row ${index + 2}`} onClick={() => setRows(rows.filter((_, k) => k !== index))} className="px-1 text-[13px] hover:text-[var(--accent)]">
              ✕
            </button>
          </span>
        </Field>
      ))}
      {rows.length < 3 && (
        <button type="button" onClick={() => setRows([...rows, composite ? { tolerance: "" } : { characteristic: fields.characteristic ?? "position", tolerance: "" }])} className="mx-1.5 self-start rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px] hover:border-[var(--accent)]">
          {t("Add Row")}
        </button>
      )}
      {composite && <Hint>{t("Rows share the symbol")}</Hint>}
    </Block>
  );
}

/** Datum Target: the type of target, its size for an area or a line, the letter and number of the symbol. */
export function TargetBlock({ fields, set = setAnnotationFields }: { fields: AnnotationFields; set?: FieldsSetter }) {
  const setFields = set;
  const target = fields.target ?? "point";
  const rectangle = fields.area === "rectangle";
  const setTarget = (value: "point" | "line" | "area") =>
    setFields(value === "point" ? { target: value, width: undefined, height: undefined, area: undefined, hatched: undefined } : value === "line" ? { target: value, area: undefined, height: undefined, hatched: undefined } : { target: value, area: "circle", height: undefined, hatched: true });
  return (
    <Block title="Target">
      <Labelled label="Type" value={target} options={[["point", "Point (X)"], ["line", "Line"], ["area", "Area"]]} onChange={setTarget} />
      {target === "area" && (
        <>
          <Labelled label="Area Shape" value={rectangle ? "rectangle" : "circle"} options={[["circle", "Circular"], ["rectangle", "Rectangular"]]} onChange={(area) => setFields({ area, height: area === "rectangle" ? (typeof fields.height === "string" ? fields.height : "") : undefined })} />
          <Check label="Hatched" checked={fields.hatched !== false} onChange={(hatched) => setFields({ hatched })} />
        </>
      )}
      {target !== "point" && <Text label={target === "line" ? "Length" : rectangle ? "Width" : "Diameter"} value={fields.width ?? ""} onChange={(width) => setFields({ width })} placeholder="10" width="w-20" />}
      {target === "area" && rectangle && <Text label="Height" value={typeof fields.height === "string" ? fields.height : ""} onChange={(height) => setFields({ height })} placeholder="20" width="w-20" />}
      <Text label="Datum Letter" value={fields.letter ?? ""} onChange={(letter) => setFields({ letter: letter.toUpperCase() })} width="w-12" />
      <Text label="Target Number" value={fields.number === undefined ? "" : String(fields.number)} onChange={(value) => setFields({ number: value.trim() === "" ? undefined : Number(value) })} width="w-12" />
    </Block>
  );
}

function DatumBlock({ fields }: { fields: AnnotationFields }) {
  return (
    <Block title="Datum Identifier">
      <Text label="Letter" value={fields.letter ?? ""} onChange={(letter) => setAnnotationFields({ letter: letter.toUpperCase() })} width="w-12" />
      <Labelled label="Triangle" value={fields.filled === false ? "open" : "filled"} options={[["filled", "Filled"], ["open", "Open"]]} onChange={(value) => setAnnotationFields({ filled: value === "filled" })} />
    </Block>
  );
}

function SurfaceBlock({ fields }: { fields: AnnotationFields }) {
  return (
    <Block title="Attributes">
      <Labelled label="Material Removal" value={fields.symbol ?? "removal"} options={[["basic", "Open (Basic)"], ["removal", "Material Removal Required"], ["noRemoval", "Material Removal Prohibited"]]} onChange={(symbol) => setAnnotationFields({ symbol })} />
      <Text label="Ra (µm)" value={fields.ra ?? ""} onChange={(ra) => setAnnotationFields({ ra })} placeholder="3.2" width="w-20" />
      <Text label="Production Method" value={fields.process ?? ""} onChange={(process) => setAnnotationFields({ process })} placeholder={t("milled")} width="w-28" />
      <Labelled label="Lay Direction" value={fields.lay ?? ""} options={LAYS} onChange={(lay) => setAnnotationFields({ lay: (lay || undefined) as SurfaceLay | undefined })} />
      <Check label="All Around" checked={fields.allAround === true} onChange={(allAround) => setAnnotationFields({ allAround })} />
    </Block>
  );
}

function WeldBlock({ fields }: { fields: AnnotationFields }) {
  return (
    <Block title="Weld">
      <Labelled label="Symbol" value={(fields.symbol ?? "fillet") as WeldSymbolType} options={WELD_SYMBOLS} onChange={(symbol) => setAnnotationFields({ symbol })} />
      <Labelled
        label="Side"
        value={fields.side ?? "arrow"}
        options={[
          ["arrow", "Arrow Side"],
          ["other", "Other Side"],
          ["both", "Both Sides"],
        ]}
        onChange={(side) => setAnnotationFields({ side })}
      />
      <Text label="Size" value={fields.size ?? ""} onChange={(size) => setAnnotationFields({ size })} placeholder="a5" width="w-20" />
      <Text label="Length" value={fields.length ?? ""} onChange={(length) => setAnnotationFields({ length })} placeholder="100" width="w-20" />
      {fields.side === "both" && (
        <>
          <Labelled label="Other Side Symbol" value={(fields.otherSymbol ?? fields.symbol ?? "fillet") as WeldSymbolType} options={WELD_SYMBOLS} onChange={(otherSymbol) => setAnnotationFields({ otherSymbol })} />
          <Text label="Other Side Size" value={fields.otherSize ?? ""} onChange={(otherSize) => setAnnotationFields({ otherSize })} placeholder="a5" width="w-20" />
          <Text label="Other Side Length" value={fields.otherLength ?? ""} onChange={(otherLength) => setAnnotationFields({ otherLength })} placeholder="100" width="w-20" />
        </>
      )}
      <Check label="Field Weld" checked={fields.field === true} onChange={(field) => setAnnotationFields({ field })} />
      <Check label="All Around" checked={fields.allAround === true} onChange={(allAround) => setAnnotationFields({ allAround })} />
      <Text label="Process (Tail)" value={fields.process ?? ""} onChange={(process) => setAnnotationFields({ process })} placeholder="111" width="w-20" />
    </Block>
  );
}

const PICKED_NAMES: Record<CentreKind, string> = { centerMark: "Circle", centerline: "Line", centerline3d: "Face", boltCircle: "Hole", circularCenterline: "Hole", symmetricalCenterline: "Point" };

/** Blocks of the Centerline dialogs: what is selected (Location, Start and End, Face, Placement), then Settings. */
function CentreBlock({ command, views }: { command: AnnotationCommand; views: DrawingView[] }) {
  const kind = command.annotation as CentreKind;
  const editing = command.id !== null;
  const picked = command.references.map((pick) => `${PICKED_NAMES[kind]} in ${views.find((one) => one.id === pick.view)?.name ?? ""}`);
  const circular = isCircularKind(kind);
  return (
    <>
      {!editing && (
        <Block title={kind === "centerMark" ? "Location" : kind === "centerline3d" ? "Face" : circular ? "Placement" : "Start and End"}>
          {kind === "centerline" || kind === "symmetricalCenterline" ? (
            <>
              <Field label={kind === "centerline" ? "Select First Line" : "Start"}>
                <span data-first-object className="text-[13px]">{picked[0] ?? PICKED_NAMES[kind]}</span>
              </Field>
              <Field label={kind === "centerline" ? "Select Second Line" : "End"}>
                <span data-second-object className="text-[13px]">{picked[1] ?? ""}</span>
              </Field>
            </>
          ) : circular ? (
            <>
              <Field label="Select Object">
                <span data-centres className="text-[13px]">{command.references.length === 0 ? t("None") : `${command.references.length} selected`}</span>
              </Field>
              <button type="button" data-create-centerline className="mx-1.5 my-1 rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px]" disabled={command.references.length < 3} onClick={createCircularCenterline}>
                {t("Create")}
              </button>
            </>
          ) : kind === "centerline3d" ? (
            <Hint>{t("Select Object")}</Hint>
          ) : (
            <Hint>{t("Select Object")}</Hint>
          )}
        </Block>
      )}
      <Block title="Settings">
        {circular && <Check label="Full Circle" checked={command.fields.full !== false} onChange={(full) => setAnnotationFields({ full })} />}
        <Text label="Extension" value={command.fields.extension === undefined ? "" : String(command.fields.extension)} placeholder="3" onChange={(value) => setAnnotationFields({ extension: value.trim() === "" ? undefined : Number(value) })} width="w-20" />
      </Block>
    </>
  );
}

const numberOrNone = (value: string): number | undefined => (value.trim() === "" ? undefined : Number(value.replace(",", ".")));

/** Crosshatch and Area Fill: Boundary (Point in Region or Boundary Curves), then Settings. */
function HatchBlock({ command }: { command: AnnotationCommand }) {
  const fields = command.fields;
  const curves = command.hatchMode === "curves";
  const crosshatch = command.annotation === "crosshatch";
  const lined = crosshatch || fields.pattern === "dots";
  return (
    <>
      <Block title="Boundary">
        <Labelled label="Mode" value={command.hatchMode ?? "point"} options={[["point", "Point in Region"], ["curves", "Boundary Curves"]]} onChange={setHatchMode} />
        {curves ? (
          <>
            <Field label="Select Curves">
              <span data-boundary-curves className="text-[13px]">{command.references.length === 0 ? (command.id !== null ? t("As placed") : t("None")) : `${command.references.length} selected`}</span>
            </Field>
            {command.id === null && (
              <button type="button" className="mx-1.5 my-1 rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px]" disabled={command.references.length === 0} onClick={createHatchFromCurves}>
                {t("Create")}
              </button>
            )}
          </>
        ) : (
          <Hint>{command.id !== null ? (command.boundary ? t("Point picked") : t("Specify Point")) : t("Specify Point")}</Hint>
        )}
      </Block>
      <Block title="Settings">
        <Labelled label="Pattern" value={fields.pattern ?? (crosshatch ? "general" : "solid")} options={crosshatch ? CROSSHATCH_PATTERNS : FILL_PATTERNS} onChange={(pattern) => setAnnotationFields({ pattern })} />
        {lined && (
          <>
            <Text label="Distance" value={fields.distance === undefined ? "" : String(fields.distance)} placeholder="3" onChange={(value) => setAnnotationFields({ distance: numberOrNone(value) })} width="w-20" />
            <Text label="Angle" value={fields.angle === undefined ? "" : String(fields.angle)} placeholder="45" onChange={(value) => setAnnotationFields({ angle: numberOrNone(value) })} width="w-20" />
          </>
        )}
        <Field label="Color">
          <input aria-label="Color" type="color" value={fields.color ?? "#000000"} onChange={(event) => setAnnotationFields({ color: event.target.value === "#000000" ? "" : event.target.value })} className="h-6 w-10" />
        </Field>
        {lined && <Text label="Width" value={fields.lineWidth === undefined ? "" : String(fields.lineWidth)} placeholder={t("thin")} onChange={(value) => setAnnotationFields({ lineWidth: numberOrNone(value) })} width="w-20" />}
        <Check label="Text Islands" checked={fields.islands !== false} onChange={(islands) => setAnnotationFields({ islands })} />
      </Block>
    </>
  );
}

/** The dialog of an annotation command, blocks in its order: Origin, Leader, then what the annotation holds. */
export function AnnotationDialog({ command, views }: { command: AnnotationCommand; views: DrawingView[] }) {
  const editing = command.id !== null;
  const title = KIND_TITLES[command.annotation];
  const centre = isCentreKind(command.annotation);
  const table = command.annotation === "holeTable" || isTableKind(command.annotation);
  const balloon = command.annotation === "balloon";
  const hatch = isHatchKind(command.annotation);
  return (
    <Dialog
      title={title}
      onClose={closeCommand}
      onSubmit={editing ? () => applyAnnotation(command, true) : undefined}
      footer={editing ? <DialogButtons complete onOk={() => applyAnnotation(command, true)} onApply={() => applyAnnotation(command, false)} failed={Boolean(command.error)} onCancel={closeCommand} /> : <CloseButton onClose={closeCommand} />}
    >
      {command.annotation === "holeTable" && <HoleTableBlock editing={editing} picked={command.references.length > 0} />}
      {command.annotation === "partsList" && <PartsListBlock command={command} />}
      {command.annotation === "revisionTable" && <RevisionTableBlock command={command} />}
      {command.annotation === "tabularNote" && <TabularNoteBlock command={command} />}
      {balloon && <BalloonHint command={command} />}
      {hatch && <HatchBlock command={command} />}
      {!centre && !table && !balloon && !hatch && (
        <Block title="Origin">
          <Hint>{editing ? t("Drag to move") : t("Specify Location")}</Hint>
        </Block>
      )}
      {!centre && !table && !hatch && <LeaderBlock command={command} views={views} />}
      {command.annotation === "note" && <NoteBlock command={command} />}
      {command.annotation === "featureControlFrame" && <FrameBlock fields={command.fields} />}
      {command.annotation === "datumFeature" && <DatumBlock fields={command.fields} />}
      {command.annotation === "datumTarget" && <TargetBlock fields={command.fields} />}
      {command.annotation === "surfaceFinish" && <SurfaceBlock fields={command.fields} />}
      {command.annotation === "weld" && <WeldBlock fields={command.fields} />}
      {centre && <CentreBlock command={command} views={views} />}
      {command.error && <Problem text={command.error} />}
    </Dialog>
  );
}

function ToleranceBlock({ dialog }: { dialog: DimensionEditDialog }) {
  const form = dialog.tolerance;
  const set = (patch: Partial<ToleranceForm>) => updateCommand({ tolerance: { ...form, ...patch }, error: "" });
  const inputs = toleranceInputs(form.type);
  const one = form.type === "equalBilateral" ? "Value" : "Upper";
  return (
    <Block title="Tolerance">
      <Labelled label="Type" value={form.type} options={TOLERANCE_TYPES.filter(([type]) => type !== "fit" || takesFit(dialog.dimensionType))} onChange={(type) => updateCommand({ tolerance: withDeviations({ ...form, type }), error: "" })} />
      {inputs.upper && <Text label={one} value={form.upper} onChange={(upper) => set({ upper })} width="w-24" />}
      {inputs.lower && <Text label="Lower" value={form.lower} onChange={(lower) => set({ lower })} width="w-24" />}
      {inputs.fit && (
        <>
          <Field label="Fit Class">
            <input aria-label="Fit Class" list="iso286-classes" value={form.fit} onChange={(event) => set({ fit: event.target.value })} className={`${INPUT} w-24`} />
          </Field>
          <Labelled label="Fit Display" value={form.fitDisplay} options={[["class", "Class (H7)"], ["classDeviations", "Class and Deviations"], ["deviations", "Deviations Only"]]} onChange={(fitDisplay) => set({ fitDisplay })} />
          <datalist id="iso286-classes">
            {FIT_CLASSES.map((fit) => (
              <option key={fit} value={fit} />
            ))}
          </datalist>
        </>
      )}
      {inputs.precision && <Labelled label="Tolerance Precision" value={form.precision} options={[["", form.type === "fit" ? "As Needed (up to 4)" : "Default (3)"], ...[0, 1, 2, 3, 4, 5, 6].map((p) => [String(p), String(p)] as [string, string])]} onChange={(precision) => set({ precision })} />}
    </Block>
  );
}

/** Edit of a dimension, reduced to what the engine does: the text, precision, appended text and tolerance. */
export function DimensionEditDialogView({ dialog }: { dialog: DimensionEditDialog }) {
  const set = (patch: Partial<DimensionEditDialog>) => updateCommand({ ...patch, error: "" });
  return (
    <Dialog
      title="Edit Dimension"
      onClose={closeCommand}
      onSubmit={() => applyDimensionEdit(dialog, true)}
      footer={<DialogButtons complete onOk={() => applyDimensionEdit(dialog, true)} onApply={() => applyDimensionEdit(dialog, false)} failed={Boolean(dialog.error)} onCancel={closeCommand} />}
    >
      <Block title="Text">
        <Text label="Override Text" value={dialog.text} onChange={(text) => set({ text })} placeholder={dialog.measuredText} />
        <Labelled label="Nominal Precision" value={dialog.precision} options={[["", "Default (2)"], ...[0, 1, 2, 3, 4, 5, 6].map((p) => [String(p), String(p)] as [string, string])]} onChange={(precision) => set({ precision })} />
      </Block>
      <Block title="Appended Text">
        <Text label="Before" value={dialog.before} onChange={(before) => set({ before })} />
        <Text label="After" value={dialog.after} onChange={(after) => set({ after })} />
      </Block>
      {dialog.dimensionType !== "angular" && (
        <Block title="Dual Dimension">
          <Labelled label="Secondary Units" value={dialog.dual} options={[["", "As the Sheet"], ...DUAL_PLACEMENTS]} onChange={(dual) => set({ dual })} />
        </Block>
      )}
      <ToleranceBlock dialog={dialog} />
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}
