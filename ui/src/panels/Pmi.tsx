// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

import * as pmi from "../app/pmi";
import { flatPatterns } from "../app/flatPattern";
import { isPmiAnnotation, modelViews, PMI_ANNOTATION_TITLES, PMI_COMMAND_TITLES, PMI_METHODS, PMI_TOLERANCES, pmiLabel, shownIn, toleranceValues, usePmi, type PmiAnnotationDialog, type PmiDialog } from "../app/pmi";
import { DATUM_LETTERS, setPmiPreferences, togglePmiPreferences, usePmiPreferences, type PlaneDisplay } from "../app/pmiPreferences";
import { store, useApp, type MenuItem } from "../app/store";
import { CHARACTERISTICS, FORM_CHARACTERISTICS, LAYS } from "../drawing/annotations/annotation";
import type { AnnotationFields, GeometricCharacteristic, ListedPmi, PmiAnnotationType, PmiExtraFields, PmiMethod, PmiToleranceType, PmiType, SurfaceFinishType, SurfaceLay } from "../engine/types";
import { STANDARD_VIEWS } from "../viewport/views";
import type { IconName } from "./icons";
import { ModifiersBlock, RowsBlock, TargetBlock } from "../drawing/annotations/AnnotationDialogs";
import { Block, BUTTON_SECONDARY, Check, Choice, Dialog, DialogButtons, Field, INPUT, NumberInput, Problem, SelectionStep } from "./Dialog";
import { Icon } from "./icons";
import { t, tm } from "../i18n/i18n";

function Deviation({ label, value, onChange }: { label: string; value: number; onChange(value: number): void }) {
  const [text, setText] = useState(String(value));
  return (
    <Field label={label}>
      <NumberInput
        label={label}
        value={text}
        onChange={(typed) => {
          setText(typed);
          const read = Number(typed);
          if (typed.trim() !== "" && Number.isFinite(read)) onChange(read);
        }}
      />
    </Field>
  );
}

const TYPE_LABELS: Record<PmiType, string> = { linear: "Linear", radial: "Radial", angular: "Angular", chamfer: "Chamfer", thickness: "Thickness", arcLength: "Arc Length", ordinate: "Ordinate" };

const PMI_TYPE_ICONS: Record<PmiType, IconName> = {
  linear: "linearDimension",
  radial: "radialDimension",
  angular: "angularDimension",
  chamfer: "chamferDimension",
  thickness: "thicknessDimension",
  arcLength: "arcLengthDimension",
  ordinate: "ordinateDimension",
};

/** The selection steps of a dimension, first then second object. */
function referenceLabel(command: pmi.PmiCommand, count: number): string {
  if (count >= 2 || (count === 1 && command === "arcLength")) return "Objects";
  if (command === "chamfer") return count === 0 ? "Select Chamfer Face" : "Select Reference Face (optional)";
  if (command === "arcLength") return "Select Arc";
  if (command === "ordinate") return count === 0 ? "Select Ordinate Origin" : "Select Object";
  if (command === "angular" || command === "thickness") return count === 0 ? "Select First Object" : "Select Second Object";
  return count === 0 ? "Select First Object" : "Select Second Object (optional)";
}

function DimensionDialog({ dialog }: { dialog: PmiDialog }) {
  const laid = dialog.laid;
  const type = dialog.editing !== null || dialog.command !== "rapid" ? (dialog.command === "rapid" ? (laid?.type ?? "linear") : dialog.command) : null;
  const complete = laid !== null && !dialog.error;
  const values = toleranceValues(dialog.tolerance);
  const ok = () => void pmi.applyPmi().then((done) => done && pmi.closePmiDialog());
  if (dialog.planeOnly) return <PlaneOnlyDialog choice={dialog} laid={laid} complete={complete} error={dialog.error} onOk={ok} />;
  return (
    <Dialog
      title={dialog.editing === null ? PMI_COMMAND_TITLES[dialog.command] : dialog.reassociating ? `Reassociate ${dialog.editing}` : dialog.editing}
      icon="dimension"
      width={320}
      onClose={pmi.closePmiDialog}
      onSubmit={ok}
      footer={<DialogButtons complete={complete} onOk={ok} onApply={dialog.editing === null ? () => void pmi.applyPmi() : undefined} onCancel={pmi.closePmiDialog} />}
    >
      <Block title="References">
        <SelectionStep label={referenceLabel(type ?? dialog.command, dialog.refs.length)} count={dialog.refs.length} done={dialog.refs.length > 0} active={dialog.editing === null || dialog.reassociating} />
      </Block>
      <PlaneBlock disabled={!laid} choice={dialog} laid={laid} />
      <Block title="Measurement">
        {type === null ? (
          <Field label="Method">
            <span aria-label="Inferred type">{laid ? tm(`Inferred: ${TYPE_LABELS[laid.type]}`) : t("Inferred")}</span>
          </Field>
        ) : (
          PMI_METHODS[type].length > 1 && (
            <Field label="Method">
              <Choice<PmiMethod> label="Method" value={dialog.method ?? laid?.method ?? PMI_METHODS[type][0]![0]} options={PMI_METHODS[type]} onChange={(method) => pmi.setPmiDialog({ method })} />
            </Field>
          )
        )}
        <Field label="Value">
          <span aria-label="Measured value">{laid ? laid.laid.measuredText : "-"}</span>
        </Field>
      </Block>
      {type !== "chamfer" && laid?.type !== "chamfer" && (
      <Block title="Tolerance">
        <Field label="Type">
          <Choice<"none" | PmiToleranceType> label="Tolerance Type" value={dialog.tolerance} options={PMI_TOLERANCES} onChange={(tolerance) => pmi.setPmiDialog({ tolerance })} />
        </Field>
        {values.upper && <Deviation label="Upper Tolerance" value={dialog.upper} onChange={(upper) => pmi.setPmiDialog({ upper })} />}
        {values.lower && <Deviation label="Lower Tolerance" value={dialog.lower} onChange={(lower) => pmi.setPmiDialog({ lower })} />}
        <Field label="Decimal Places">
          <Choice
            label="Decimal Places"
            value={String(dialog.precision)}
            options={[0, 1, 2, 3, 4, 5, 6].map((n): [string, string] => [String(n), String(n)])}
            onChange={(precision) => pmi.setPmiDialog({ precision: Number(precision) })}
          />
        </Field>
      </Block>
      )}
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

type LaidOnPlane = Parameters<typeof pmi.activePlaneOf>[0];

/** Which plane the PMI is on: the candidate's rank, or Specified for the plane of a face. */
function planeRank(laid: LaidOnPlane): string | null {
  const index = pmi.activePlaneOf(laid);
  const count = laid?.planes?.length ?? 0;
  if (index === null || count === 0) return null;
  return index < 0 ? t("Specified") : t("{n} of {count}", { n: index + 1, count });
}

/** The Orientation of the Origin group: Alternate Plane, Specify Plane (a planar face clicked), Lock Plane. */
function Orientation({ disabled, choice, laid, lock = true }: { disabled: boolean; choice: pmi.PlaneChoice; laid: LaidOnPlane; lock?: boolean }) {
  const locked = pmi.pmiState().lockedPlane !== null;
  const rank = planeRank(laid);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-1.5 text-[13px]">
        <span className="text-[var(--muted)]">{t("Orientation")}</span>
        <button type="button" className={BUTTON_SECONDARY} disabled={disabled || locked} title={t("Alternate Plane")} onClick={pmi.alternatePlane}>
          {t("Alternate Plane")}
        </button>
        {rank !== null && <span aria-label={t("Annotation plane")} className="text-xs text-[var(--muted)]">{rank}</span>}
      </div>
      <SelectionStep label="Specify Plane" count={choice.planeOn ? 1 : 0} done={choice.planeOn !== null} active={choice.specifying} required={false} onActivate={locked ? undefined : pmi.toggleSpecifyPlane} />
      {lock && <Check label="Lock Plane" checked={locked} onChange={() => pmi.togglePlaneLock()} />}
    </>
  );
}

function PlaneBlock({ disabled, choice, laid, children }: { disabled: boolean; choice: pmi.PlaneChoice; laid: LaidOnPlane; children?: ReactNode }) {
  return (
    <Block title="Origin">
      <Orientation disabled={disabled} choice={choice} laid={laid} />
      {children}
    </Block>
  );
}

/** Edit Annotation Plane: the plane of a kept PMI alone; its references and its fields stay as they are. */
function PlaneOnlyDialog({ choice, laid, complete, error, onOk }: { choice: pmi.PlaneChoice; laid: LaidOnPlane; complete: boolean; error: string; onOk(): void }) {
  return (
    <Dialog title="Edit Annotation Plane" icon="dimension" width={300} onClose={pmi.closePmiDialog} onSubmit={onOk} footer={<DialogButtons complete={complete} onOk={onOk} onCancel={pmi.closePmiDialog} />}>
      <Block title="Orientation">
        <Orientation disabled={!laid} choice={choice} laid={laid} lock={false} />
      </Block>
      {error && <Problem text={error} />}
    </Dialog>
  );
}

const PLANE_DISPLAYS: [PlaneDisplay, string][] = [
  ["all", "All Available Planes"],
  ["active", "Active Plane Only"],
  ["none", "None"],
];

/** PMI Preferences: the defaults of new PMI and how PMI are shown; each change is kept at once. */
function PmiPreferencesDialog() {
  const { preferences } = usePmiPreferences();
  const values = toleranceValues(preferences.tolerance);
  const close = () => togglePmiPreferences(false);
  return (
    <Dialog title="PMI Preferences" icon="preferences" width={320} onClose={close} onSubmit={close} footer={<DialogButtons complete onOk={close} onCancel={close} />}>
      <Block title="Annotation Plane">
        <Field label="Display">
          <Choice<PlaneDisplay> label="Annotation Plane Display" value={preferences.planeDisplay} options={PLANE_DISPLAYS} onChange={(planeDisplay) => setPmiPreferences({ planeDisplay })} />
        </Field>
      </Block>
      <Block title="Display">
        <Check label="Show PMI Perpendicular to View Plane" checked={preferences.showEdgeOn} onChange={(showEdgeOn) => setPmiPreferences({ showEdgeOn })} />
      </Block>
      <Block title="Dimension">
        <Field label="Decimal Places">
          <Choice
            label="Decimal Places"
            value={String(preferences.precision)}
            options={[0, 1, 2, 3, 4, 5, 6].map((n): [string, string] => [String(n), String(n)])}
            onChange={(precision) => setPmiPreferences({ precision: Number(precision) })}
          />
        </Field>
        <Field label="Tolerance Type">
          <Choice<"none" | PmiToleranceType> label="Tolerance Type" value={preferences.tolerance} options={PMI_TOLERANCES} onChange={(tolerance) => setPmiPreferences({ tolerance })} />
        </Field>
        {values.upper && <Deviation label="Upper Tolerance" value={preferences.upper} onChange={(upper) => setPmiPreferences({ upper })} />}
        {values.lower && <Deviation label="Lower Tolerance" value={preferences.lower} onChange={(lower) => setPmiPreferences({ lower })} />}
      </Block>
      <Block title="GD&T">
        <Field label="Datum Label Starting Letter">
          <Choice<string> label="Datum Label Starting Letter" value={preferences.datumStart} options={[...DATUM_LETTERS].map((letter): [string, string] => [letter, letter])} onChange={(datumStart) => setPmiPreferences({ datumStart })} />
        </Field>
      </Block>
    </Dialog>
  );
}

const SURFACE_SYMBOLS: [SurfaceFinishType, string][] = [
  ["basic", "Open (Basic)"],
  ["removal", "Material Removal Required"],
  ["noRemoval", "Material Removal Prohibited"],
];

/** The Attributes of a surface finish symbol, as the drawing's Surface Finish Symbol has them. */
function SurfaceAttributes({ dialog }: { dialog: PmiAnnotationDialog }) {
  return (
    <Block title="Attributes">
      <Field label="Material Removal">
        <Choice<SurfaceFinishType> label="Material Removal" value={dialog.symbol} options={SURFACE_SYMBOLS} onChange={(symbol) => pmi.setPmiAnnotation({ symbol })} />
      </Field>
      <Field label="Ra (µm)">
        <input aria-label="Ra (µm)" value={dialog.ra} placeholder="3.2" onChange={(event) => pmi.setPmiAnnotation({ ra: event.target.value })} className={`${INPUT} w-20`} />
      </Field>
      <Field label="Production Method">
        <input aria-label="Production Method" value={dialog.process} placeholder={t("milled")} onChange={(event) => pmi.setPmiAnnotation({ process: event.target.value })} className={`${INPUT} w-28`} />
      </Field>
      <Field label="Lay Direction">
        <Choice<SurfaceLay | ""> label="Lay Direction" value={dialog.lay} options={LAYS} onChange={(lay) => pmi.setPmiAnnotation({ lay })} />
      </Field>
      <Check label="All Around" checked={dialog.allAround} onChange={(allAround) => pmi.setPmiAnnotation({ allAround })} />
    </Block>
  );
}

const SELECTION_LABELS: Record<PmiAnnotationType, string> = {
  datumFeature: "Select Datum Face",
  datumTarget: "Select Target Face",
  featureControlFrame: "Select Toleranced Face",
  note: "Select Terminating Object (optional)",
  surfaceFinish: "Select Face",
  holeCallout: "Select Hole Face",
};

const ZONES: ["" | "diameter" | "sphericalDiameter", string][] = [
  ["", "None"],
  ["diameter", "Ø Diameter"],
  ["sphericalDiameter", "SØ Spherical Diameter"],
];

const MATERIALS: ["" | "M" | "L", string][] = [
  ["", "None"],
  ["M", "Ⓜ Maximum Material"],
  ["L", "Ⓛ Least Material"],
];

/** Primary, secondary and tertiary datums: a letter of a datum feature symbol of the part, or typed, and its material modifier. */
function DatumReferences({ dialog }: { dialog: PmiAnnotationDialog }) {
  const letters = pmi.datumLetters();
  const setDatum = (index: number, patch: { letter?: string; modifier?: "M" | "L" | undefined }) => {
    const datums = dialog.datums.map((datum, k) => {
      if (k !== index) return datum;
      const next = { ...datum, ...patch };
      if (next.modifier === undefined) delete next.modifier;
      return next;
    });
    pmi.setPmiAnnotation({ datums });
  };
  if (FORM_CHARACTERISTICS.includes(dialog.characteristic)) {
    return (
      <Block title="Datum References">
        <div className="px-1.5 text-xs text-[var(--muted)]">{t("A form tolerance has no datum")}</div>
      </Block>
    );
  }
  return (
    <Block title="Datum References">
      <datalist id="pmi-datum-letters">
        {letters.map((letter) => (
          <option key={letter} value={letter} />
        ))}
      </datalist>
      {["Primary", "Secondary", "Tertiary"].map((name, index) => (
        <Field key={name} label={name}>
          <span className="flex gap-1">
            <input aria-label={`${name} Datum`} list="pmi-datum-letters" value={dialog.datums[index]?.letter ?? ""} maxLength={5} onChange={(event) => setDatum(index, { letter: event.target.value.toUpperCase() })} className={`${INPUT} w-14`} />
            <select aria-label={`${name} Datum Modifier`} value={dialog.datums[index]?.modifier ?? ""} onChange={(event) => setDatum(index, { modifier: event.target.value === "M" || event.target.value === "L" ? event.target.value : undefined })} className={`${INPUT} w-16`}>
              <option value="">-</option>
              <option value="M">Ⓜ</option>
              <option value="L">Ⓛ</option>
            </select>
          </span>
        </Field>
      ))}
    </Block>
  );
}

/** The fields of a frame's first row with its modifiers and lower rows, as the drawing's blocks show them. */
const frameFieldsOf = (dialog: PmiAnnotationDialog): AnnotationFields => ({ ...dialog.extra, characteristic: dialog.characteristic });

/** A change from the drawing's blocks: the datum letter is the dialog's own, the rest its extra fields. */
function setFields(patch: Partial<AnnotationFields>): void {
  const { letter, ...rest } = patch;
  if (letter !== undefined) pmi.setPmiAnnotation({ letter });
  if (Object.keys(rest).length > 0) pmi.setPmiExtra(rest as Partial<PmiExtraFields>);
}

/** Datum Feature Symbol and Feature Control Frame: on a leader to the first face selected, or attached to a PMI dimension. */
function AnnotationDialog({ dialog }: { dialog: PmiAnnotationDialog }) {
  const laid = dialog.laid;
  const complete = laid !== null && !dialog.error;
  const ok = () => void pmi.applyPmiAnnotation().then((done) => done && pmi.closePmiDialog());
  const kept = pmi.pmiDimensionNames();
  if (dialog.planeOnly) return <PlaneOnlyDialog choice={dialog} laid={laid} complete={complete} error={dialog.error} onOk={ok} />;
  // A dimension deleted under the symbol or frame edited stays offered, so that the choice shows what it is attached to.
  const dimensions = dialog.dimension !== null && !kept.includes(dialog.dimension) ? [...kept, dialog.dimension] : kept;
  const attachLabel = dialog.kind === "datumFeature" ? "Feature of Size" : "Stack Under";
  const frame = dialog.kind === "featureControlFrame";
  const attachable = dialog.kind === "datumFeature" || frame;
  const note = dialog.kind === "note";
  return (
    <Dialog
      title={dialog.editing === null ? PMI_ANNOTATION_TITLES[dialog.kind] : dialog.reassociating ? `Reassociate ${dialog.editing}` : dialog.editing}
      icon={dialog.kind}
      width={340}
      onClose={pmi.closePmiDialog}
      onSubmit={ok}
      footer={<DialogButtons complete={complete} onOk={ok} onApply={dialog.editing === null ? () => void pmi.applyPmiAnnotation() : undefined} onCancel={pmi.closePmiDialog} />}
    >
      <Block title="Associated Objects">
        <SelectionStep
          label={dialog.refs.length === 0 ? SELECTION_LABELS[dialog.kind] : note ? "Leader To" : "Faces"}
          count={dialog.refs.length}
          required={!note}
          done={dialog.refs.length > 0 || dialog.dimension !== null}
          active={dialog.editing === null || dialog.reassociating}
        />
        {dialog.kind === "datumTarget" && <SelectionStep label="Specify Point" count={dialog.at ? 1 : 0} done={dialog.at !== null} active={dialog.refs.length > 0} />}
        {note && dialog.refs.length > 0 && (
          <button type="button" className={`${BUTTON_SECONDARY} mx-1.5 self-start`} title={t("Remove Leader")} onClick={pmi.clearPmiLeader}>
            {t("Remove Leader")}
          </button>
        )}
        {attachable && (
          <Field label={attachLabel}>
            <Choice<string>
              label={attachLabel}
              value={dialog.dimension ?? ""}
              options={[["", "None: leader to the face"], ...dimensions.map((name): [string, string] => [name, name])]}
              onChange={(dimension) => pmi.setPmiAnnotation({ dimension: dimension === "" ? null : dimension })}
            />
          </Field>
        )}
      </Block>
      {dialog.dimension === null && dialog.kind !== "datumTarget" && (
        <PlaneBlock disabled={!laid || dialog.screen} choice={dialog} laid={laid}>
          {note && <Check label="Parallel to Screen" checked={dialog.screen} onChange={(screen) => pmi.setPmiAnnotation({ screen })} />}
        </PlaneBlock>
      )}
      {dialog.kind === "surfaceFinish" && (
        <Block title="Leader">
          <Field label="Type">
            <Choice<"plain" | "none"> label="Leader Type" value={dialog.standing ? "none" : "plain"} options={[["plain", "Plain"], ["none", "None: on the face"]]} onChange={(type) => pmi.setPmiAnnotation({ standing: type === "none" })} />
          </Field>
        </Block>
      )}
      {note ? (
        <Block title="Text Input">
          <textarea
            aria-label="Note text"
            autoFocus
            rows={4}
            value={dialog.text}
            placeholder={t("Note")}
            onChange={(event) => pmi.setPmiAnnotation({ text: event.target.value })}
            onKeyDown={(event) => event.stopPropagation()}
            className="mx-1.5 resize-y rounded-[var(--radius-field)] border border-[var(--border)] bg-[var(--field)] px-1.5 py-1 font-[osifont,sans-serif] text-[13px] outline-none focus:border-[var(--accent)]"
          />
        </Block>
      ) : dialog.kind === "surfaceFinish" ? (
        <SurfaceAttributes dialog={dialog} />
      ) : frame ? (
        <>
          <Block title="Frame">
            <Field label="Characteristic">
              <Choice<GeometricCharacteristic> label="Characteristic" value={dialog.characteristic} options={CHARACTERISTICS} onChange={(characteristic) => pmi.setPmiAnnotation({ characteristic })} />
            </Field>
            <Field label="Zone Shape">
              <Choice label="Zone Shape" value={dialog.zone} options={ZONES} onChange={(zone) => pmi.setPmiAnnotation({ zone })} />
            </Field>
            <Field label="Tolerance Value">
              <input aria-label="Tolerance Value" value={dialog.tolerance} onChange={(event) => pmi.setPmiAnnotation({ tolerance: event.target.value })} className={`${INPUT} w-24`} />
            </Field>
            <Field label="Material Condition">
              <Choice label="Material Condition" value={dialog.material} options={MATERIALS} onChange={(material) => pmi.setPmiAnnotation({ material })} />
            </Field>
          </Block>
          <DatumReferences dialog={dialog} />
          <ModifiersBlock fields={frameFieldsOf(dialog)} set={setFields} />
          <RowsBlock fields={frameFieldsOf(dialog)} set={setFields} />
          {dialog.dimension === null && (
            <Block title="Leader">
              <Field label="All Around">
                <Choice<"" | "allAround" | "allOver">
                  label="All Around"
                  value={dialog.extra.around ?? ""}
                  options={[["", "None"], ["allAround", "All Around"], ["allOver", "All Over"]]}
                  onChange={(around) => pmi.setPmiExtra({ around: around || undefined })}
                />
              </Field>
            </Block>
          )}
        </>
      ) : dialog.kind === "datumTarget" ? (
        <TargetBlock fields={{ ...dialog.extra, letter: dialog.letter }} set={setFields} />
      ) : dialog.kind === "holeCallout" ? (
        dialog.laid?.laid.lines && (
          <Block title="Callout">
            {dialog.laid.laid.lines.map((line) => (
              <span key={line} aria-label="Callout line" className="px-1.5 font-[osifont,sans-serif] text-[13px]">
                {line}
              </span>
            ))}
          </Block>
        )
      ) : (
        <Block title="Datum Identifier">
          <Field label="Letter">
            <input aria-label="Letter" value={dialog.letter} maxLength={2} onChange={(event) => pmi.setPmiAnnotation({ letter: event.target.value.toUpperCase() })} className={`${INPUT} w-14`} />
          </Field>
        </Block>
      )}
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** The PMI dialogs, and the PMI drawn in the graphics window whether the application is on or not. */
export function PmiDialogs() {
  const { dialog, annotation } = usePmi();
  const { open } = usePmiPreferences();
  useEffect(() => pmi.followPmi(), []);
  return (
    <>
      {open && <PmiPreferencesDialog />}
      {annotation ? <AnnotationDialog key={`${annotation.kind}:${annotation.editing ?? ""}`} dialog={annotation} /> : dialog ? <DimensionDialog key={`${dialog.command}:${dialog.editing ?? ""}`} dialog={dialog} /> : null}
    </>
  );
}

function openMenuAt(event: MouseEvent, items: MenuItem[]): void {
  event.preventDefault();
  const main = document.querySelector("main")!.getBoundingClientRect();
  store.set({ menu: { x: event.clientX - main.left, y: event.clientY - main.top, items } });
}

const ROW = "flex w-[calc(100%-2*var(--row-inset))] mx-[var(--row-inset)] cursor-default items-center gap-1.5 rounded-[var(--radius-row)] px-2 py-0.5 text-left text-[13px]";

/** A PMI of the PMI Navigator: a retained one is reassociated by a double-click. */
function PmiRow({ each }: { each: ListedPmi }) {
  const { workView, selected, dialog, annotation } = usePmi();
  const inWork = shownIn(each, workView);
  const retained = each.retained !== undefined;
  const title = each.error !== undefined ? `Not measured: ${each.error}` : retained ? `Retained: ${each.retained}. Double-click: Reassociate` : inWork ? "Double-click: Edit" : `Not shown in ${workView}`;
  return (
    <li
      role="treeitem"
      aria-selected={selected === each.name || dialog?.editing === each.name || annotation?.editing === each.name}
      className={`${ROW} ${selected === each.name ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"} ${inWork ? "" : "text-[var(--dim)]"}`}
      title={title}
      onClick={() => pmi.selectPmi(each.name)}
      onDoubleClick={() => pmi.editPmi(each.name)}
      onContextMenu={(event) => {
        pmi.selectPmi(each.name);
        openMenuAt(event, pmi.pmiMenu(each.name));
      }}
    >
      <Icon name={isPmiAnnotation(each) ? each.type : PMI_TYPE_ICONS[each.type]} size={13} />
      <span className="truncate">{pmiLabel(each)}</span>
      {each.error !== undefined && <span className="text-xs text-[var(--error)]">{t("not found")}</span>}
      {retained && <span className="text-xs text-[var(--error)]">{t("retained")}</span>}
    </li>
  );
}

/** The shortcut menu of a model view: Save keeps the orientation of the window in a user view that is the work view. */
function viewMenu(view: string, work: boolean, user: boolean): MenuItem[] {
  const standard = STANDARD_VIEWS.some((each) => each.label === view);
  return [
    { label: "Make Work View", action: () => pmi.makeWorkView(view) },
    ...(work && (standard || user) ? [{ label: "Reset Orientation", action: () => pmi.makeWorkView(view) }] : []),
    ...(work && user ? [{ label: "Save", icon: "save" as const, action: () => void pmi.saveModelView(view) }] : []),
    { label: "Add View", action: () => void pmi.addModelView() },
  ];
}

/** The PMI Navigator: the model views, the work view in bold, the PMI of the part, and those retained under their own node. */
export function PmiNavigator() {
  const { listed, workView } = usePmi();
  const named = useApp("namedViews");
  const features = useApp("document")?.features;
  const live = listed.filter((each) => each.retained === undefined);
  const retained = listed.filter((each) => each.retained !== undefined);
  const views = modelViews(named, flatPatterns(features ?? []).map((pattern) => pattern.view));
  return (
    <div aria-label="PMI Navigator" className="flex w-full min-w-0 flex-col overflow-y-auto bg-[var(--panel)] py-1 text-[var(--text)]">
      <div className="px-2 pt-1 text-xs font-medium text-[var(--muted)]" onContextMenu={(event) => openMenuAt(event, [{ label: "Add View", action: () => void pmi.addModelView() }])}>
        {t("Model Views")}
      </div>
      <ul role="tree" aria-label="Model Views">
        {views.map((view) => (
          <li
            key={view}
            role="treeitem"
            aria-selected={view === workView}
            title={t("Double-click: Make Work View")}
            className={`${ROW} hover:bg-[var(--hover)] ${view === workView ? "font-semibold" : ""}`}
            onDoubleClick={() => pmi.makeWorkView(view)}
            onContextMenu={(event) => openMenuAt(event, viewMenu(view, view === workView, named.some((each) => each.name === view)))}
          >
            <Icon name="namedView" size={13} />
            <span className="truncate">{view === workView ? `${view} (Work)` : view}</span>
          </li>
        ))}
      </ul>
      <div className="px-2 pt-2 text-xs font-medium text-[var(--muted)]">{t("PMI")}</div>
      <ul role="tree" aria-label="PMI">
        {listed.length === 0 && <li className="px-2 text-xs text-[var(--dim)]">{t("No PMI")}</li>}
        {live.map((each) => (
          <PmiRow key={each.name} each={each} />
        ))}
        {retained.length > 0 && (
          <li role="treeitem" aria-expanded="true" aria-selected="false" className="flex flex-col">
            <div className={`${ROW} text-[var(--muted)]`} title={t("PMI whose references are gone")}>
              <Icon name="warning" size={13} />
              <span className="truncate">{`Retained (${retained.length})`}</span>
            </div>
            <ul role="group" aria-label="Retained" className="pl-3">
              {retained.map((each) => (
                <PmiRow key={each.name} each={each} />
              ))}
            </ul>
          </li>
        )}
      </ul>
    </div>
  );
}
