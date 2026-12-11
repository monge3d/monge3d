// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as kept from "../app/keptMeasurements";
import { lengthLabel, lengthText, storedFormula, toUnits, typedFormula, type Units } from "../app/units";
import { expressionValue, plainNumber } from "../commands/formula";
import { useEffect, useState, useSyncExternalStore } from "react";

import * as app from "../app/controller";
import { store, useApp, type MeasureAlong } from "../app/store";
import { MEASURE_FILTERS, componentBodyOfKey, isMeasuredSet, type MeasureItem, type MeasureMethod, type MeasureWhat } from "../app/measureItems";
import { EXPRESSION_SHOW, listedExpressions, type ExpressionShow } from "../app/expressionList";
import type { Expression, ExpressionType, ExpressionUnit, LineFont, SheetMetalPreferences, StepSchema, StlUnits } from "../engine/types";
import type { StlAssemblyOutput, StlCoordinates } from "../app/stlExport";
import { t } from "../i18n/i18n";
import { DXF_UNIT_CHOICES, DXF_UNIT_LENGTHS, dxfDefaultUnits, type DxfUnits } from "../sketch/dxfImport";
import { commonDisplay, DISPLAY_PALETTE, displayChange, LINE_FONTS, LINE_WIDTHS, NORMAL_WIDTH, widthLabel } from "../app/objectDisplay";
import type { Rgb } from "../theme";
import { DEFAULT_IMAGE, IMAGE_DPI, IMAGE_TYPES, lengthInPixels, SHEET_SIZES, type ImageOptions, type ImageUnits } from "../viewport/imageExport";
import { DEFAULT_IMAGE_SAMPLES, DEFAULT_RENDER_QUALITY, RENDER_QUALITIES, type RenderQuality } from "../render/rayTraceScene";
import { codecSupported, DEFAULT_ANIMATION_MOVIE, DEFAULT_MOVIE_SAMPLES, DEFAULT_TURNTABLE, FRAME_RATES, videoEncoderAvailable, type AnimationMovieOptions, type MovieCodec, type MovieSize, type TurntableAxis, type TurntableOptions } from "../render/movie";
import * as animation from "../app/animation";
import * as simulation from "../app/simulation";
import { CYCLES_LIMITS, DEFAULT_RESULTS_MOVIE, FRAMES_LIMITS, readResultsMovie } from "../app/resultsMovie";
import { Block, BUTTON_PRIMARY, Check, Choice, CloseButton, Dialog, DialogButtons, Field, INPUT, Problem, SelectionStep } from "./Dialog";
import { Icon } from "./icons";
import { CommitInput } from "./CommitInput";
import { AnimationDialog } from "./Animation";
import { PartFamilies } from "./PartFamilies";
import { LayerPanels } from "./LayerDialogs";
import { PartProperties } from "./PartProperties";
import { ClassSelection } from "./ClassSelection";
import { ShortcutKeys } from "./ShortcutKeys";
import { MaterialsDialog } from "./MaterialDialogs";
import { VisualMaterialDialog } from "./VisualMaterialDialog";
import { RayTracePreferencesDialog } from "./RayTracePreferences";
import { LightsDialog } from "./Lights";
import { ScenesPalette } from "./ScenesPalette";
import { Spinner } from "./Spinner";
import { useViewProjection } from "../viewport/viewScene";

const UNITS: [ExpressionUnit, string][] = [["length", "mm"], ["angle", "deg"], ["none", ""]];
const DIMENSIONALITY: [ExpressionUnit, string][] = [["length", "Length"], ["angle", "Angle"], ["none", "Constant"]];
const unitOf = (unit: ExpressionUnit, units?: Units): string => (unit === "length" ? lengthLabel(units) : (UNITS.find(([key]) => key === unit)?.[1] ?? ""));
/** The formula of a length expression of a part in inches as typed: a plain number is held in millimetres. */
const shownFormula = (expression: { formula: string; unit: ExpressionUnit; type?: "point" | "vector" }, units?: Units): string => {
  if (expression.type) return units === "in" ? expression.formula.replace(/\)\s*\[in\]\s*$/, ")") : expression.formula;
  if (expression.unit !== "length") return expression.formula;
  const plain = plainNumber(expression.formula);
  return Number.isFinite(plain) ? lengthText(plain, units) : typedFormula(expression.formula, units);
};
const typedIn = (formula: string, unit: ExpressionUnit, units?: Units, type: ExpressionType = "number"): string => {
  // The plain coordinates of a point typed in an inch part are inches: `point(...)[in]`.
  if (type === "point") return units === "in" && /\)\s*$/.test(formula) ? `${formula.trim()}[in]` : formula.trim();
  return type === "number" && unit === "length" ? storedFormula(formula, units) : formula;
};
const EXPRESSION_TYPES: [ExpressionType, string][] = [["number", "Number"], ["point", "Point"], ["vector", "Vector"]];
const typeLabel = (type?: ExpressionType): string => EXPRESSION_TYPES.find(([key]) => key === (type ?? "number"))![1];
const CELL = "border-b border-[var(--border)] px-1.5 py-px text-left";

/**
 * A cell of the table of expressions, edited in place: Enter keeps what was typed, Escape gives it up.
 * `locked` says why it cannot be edited now.
 */
export function Cell({ label, value, onCommit, locked }: { label: string; value: string; onCommit(text: string): void; locked?: string }) {
  const [text, setText] = useState<string | null>(null);
  if (locked) {
    return (
      <span aria-label={label} title={locked} className="block w-full truncate text-[var(--text-dim)]">
        {value || " "}
      </span>
    );
  }
  if (text === null) {
    return (
      <button type="button" aria-label={label} title={t("Double-click to edit")} onDoubleClick={() => setText(value)} className="w-full truncate text-left hover:bg-[var(--hover)]">
        {value || " "}
      </button>
    );
  }
  return (
    <input
      aria-label={label}
      autoFocus
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => setText(null)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          if (text !== value) onCommit(text);
          setText(null);
        }
        if (event.key === "Escape") setText(null);
        event.stopPropagation();
      }}
      className="w-full border border-[var(--accent)] bg-[var(--field)] px-1 outline-none"
    />
  );
}

/** A name for a new expression: `wanted` unless the part has it already, then with a number after it. */
const freeName = (wanted: string, taken: string[]): string => {
  const lower = new Set(taken.map((each) => each.toLowerCase()));
  if (!lower.has(wanted.toLowerCase())) return wanted;
  let n = 1;
  while (lower.has(`${wanted}_${n}`.toLowerCase())) n += 1;
  return `${wanted}_${n}`;
};

/** Create Interpart Expression: an expression of the part reading one of another part loaded. */
function InterpartExpression({ taken, onDone }: { taken: string[]; onDone(refusal: string): void }) {
  const doc = useApp("doc");
  const parts = useApp("openParts").filter((part) => part.doc !== doc);
  const document = useApp("document");
  const [source, setSource] = useState<number | null>(null);
  const [listed, setListed] = useState<Expression[] | null>(null);
  const [partName, setPartName] = useState("");
  const [chosen, setChosen] = useState("");
  const [name, setName] = useState("");
  const part = parts.find((each) => each.doc === source);
  // Read again whenever the session may have changed the source: a change of the part shown settles every part.
  useEffect(() => {
    if (source === null) return;
    let live = true;
    void app.interpartSource(source).then((read) => {
      if (!live) return;
      setListed(read.expressions);
      setPartName(read.partName);
    });
    return () => {
      live = false;
    };
  }, [source, document, part?.name, part?.dirty]);
  const expression = listed?.find((each) => each.name === chosen);
  const refusal = part && listed !== null ? app.interpartPartRefusal(partName, part.name) : "";
  const create = () => part && expression && name.trim() && !refusal && void app.createInterpartExpression(part, expression, name.trim()).then(onDone);
  return (
    <Block title={t("Create Interpart Expression")}>
      <Field label="Part">
        <select
          aria-label="Source part"
          value={source ?? ""}
          onChange={(event) => {
            setSource(event.target.value === "" ? null : Number(event.target.value));
            setListed(null);
            setChosen("");
          }}
          className={`${INPUT} w-48`}
        >
          <option value="">{t("Select a loaded part")}</option>
          {parts.map((each) => (
            <option key={each.doc} value={each.doc}>
              {each.name}
            </option>
          ))}
        </select>
      </Field>
      {parts.length === 0 && <p className="px-1.5 text-xs text-[var(--text-dim)]">{t("No other part loaded")}</p>}
      {source !== null && (
        <Field label="Expression">
          <select
            aria-label="Source expression"
            value={chosen}
            onChange={(event) => {
              setChosen(event.target.value);
              if (event.target.value) setName(freeName(event.target.value, taken));
            }}
            className={`${INPUT} w-48`}
          >
            <option value="">{listed === null ? t("Reading…") : listed.length === 0 ? t("The part has no expression") : t("Select an expression")}</option>
            {(listed ?? []).map((each) => (
              <option key={each.name} value={each.name} disabled={each.error !== ""}>
                {`${each.name} = ${each.error ? t("no value") : Number(each.value.toFixed(6))} ${unitOf(each.unit)}`}
              </option>
            ))}
          </select>
        </Field>
      )}
      {refusal && <p className="px-1.5 text-xs text-[var(--text-dim)]">{refusal}</p>}
      {expression && !refusal && (
        <div className="flex items-center gap-1 px-1.5">
          <input aria-label="Interpart expression name" value={name} onChange={(event) => setName(event.target.value)} className={`${INPUT} w-28`} />
          <span className="min-w-0 flex-1 truncate">= &quot;{partName}&quot;::{expression.name}</span>
          <button type="button" disabled={!name.trim()} onClick={create} className={BUTTON_PRIMARY}>
            {t("Create")}
          </button>
        </div>
      )}
    </Block>
  );
}

/** Expressions dialog: the table of the named values of the part. */
function Expressions() {
  const document = useApp("document");
  const [interpart, setInterpart] = useState(false);
  const [show, setShow] = useState<ExpressionShow>("all");
  const [filter, setFilter] = useState("");
  const [name, setName] = useState("");
  const [formula, setFormula] = useState("");
  const [unit, setUnit] = useState<ExpressionUnit>("length");
  const [chosenType, setChosenType] = useState<ExpressionType>("number");
  const type = useApp("newExpressionType") ?? chosenType;
  const setType = (value: ExpressionType) => {
    setChosenType(value);
    store.set({ newExpressionType: null });
  };
  const [problem, setProblem] = useState("");
  const partUnits = document?.units;
  const sketch = useApp("sketch");
  const expressions = document?.expressions ?? [];
  // The sketch being edited holds its dimensions until Finish: they are changed there.
  const locked = (expression: Expression) => (expression.owner !== undefined && expression.owner === sketch?.featureId ? "Dimension of the sketch being edited" : undefined);
  const source = (expression: Expression) =>
    expression.owner === undefined ? "" : expression.parameter !== undefined ? `${app.parameterLabel(expression.parameter.replace(/\.value$/, ""))} of ${app.featureLabel(expression.owner)}. ` : `Dimension of ${app.featureLabel(expression.owner)}. `;
  // What owns an expression, as the reference describes it: Extrude (3) End Limit.
  const owner = (expression: Expression) =>
    expression.owner === undefined ? "" : expression.parameter !== undefined ? `${app.featureLabel(expression.owner)} ${t(app.parameterLabel(expression.parameter.replace(/\.value$/, "")))}` : `${app.featureLabel(expression.owner)} ${t("Dimension")}`;
  const used = (expression: Expression) => expression.usedBy.expressions.length + expression.usedBy.features.length > 0;
  const listed = listedExpressions(expressions, show, filter);
  const change = (request: Parameters<typeof app.changeExpression>[0]) => void app.changeExpression(request).then(setProblem);
  const add = () =>
    void app.changeExpression({ add: name, formula: typedIn(formula, unit, partUnits, type), unit: type === "number" ? unit : type === "point" ? "length" : "none", type }).then((refusal) => {
      setProblem(refusal);
      if (!refusal) {
        setName("");
        setFormula("");
      }
    });
  return (
    <Dialog title="Expressions" width={640} onClose={app.closePanel} onSubmit={() => name.trim() && formula.trim() && add()} footer={<CloseButton onClose={app.closePanel} />}>
      <Block title="Visibility">
        <Field label="Show">
          <Choice<ExpressionShow> label="Show" value={show} options={EXPRESSION_SHOW} onChange={(value) => setShow(value)} />
        </Field>
        <Field label="Filter">
          <input aria-label="Filter" value={filter} onChange={(event) => setFilter(event.target.value)} className={`${INPUT} w-40`} />
        </Field>
      </Block>
      <div className="max-h-72 overflow-y-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--panel)]">
        <table aria-label="Expressions" className="w-full table-fixed text-[13px]">
          <thead className="sticky top-0 bg-[var(--chrome-strong)]">
            <tr>
              <th className={`${CELL} w-28 font-medium`}>{t("Name")}</th>
              <th className={`${CELL} font-medium`}>{t("Formula")}</th>
              <th className={`${CELL} w-36 font-medium`}>{t("Source")}</th>
              <th className={`${CELL} w-24 font-medium`}>{t("Value")}</th>
              <th className={`${CELL} w-12 font-medium`}>{t("Units")}</th>
              <th className={`${CELL} w-20 font-medium`}>{t("Type")}</th>
              <th className={`${CELL} w-20 font-medium`}>{t("Status")}</th>
              <th className={`${CELL} w-8`} />
            </tr>
          </thead>
          <tbody>
            {listed.map((expression) => (
              <tr key={expression.name} title={source(expression) + (used(expression) ? `Used by: ${[...expression.usedBy.expressions, ...expression.usedBy.features.map((id) => app.featureLabel(id))].join(", ")}` : "Not used")}>
                <td className={CELL}>
                  <Cell label={`Name of ${expression.name}`} value={expression.name} locked={locked(expression)} onCommit={(to) => change({ rename: expression.name, to })} />
                </td>
                <td className={CELL}>
                  <Cell label={`Formula of ${expression.name}`} value={shownFormula(expression, partUnits)} locked={locked(expression) ?? (expression.measure ? t("Measured") : undefined)} onCommit={(text) => change({ update: expression.name, formula: typedIn(text, expression.unit, partUnits, expression.type) })} />
                </td>
                <td className={`${CELL} truncate text-[var(--text-dim)]`} title={owner(expression) || undefined} aria-label={`Source of ${expression.name}`}>
                  {owner(expression)}
                </td>
                <td className={`${CELL} truncate ${expression.error ? "text-[var(--error)]" : expression.outOfDate ? "text-[var(--error)]" : ""}`} title={expression.error || expression.outOfDate || undefined} aria-label={`Value of ${expression.name}`}>
                  {expression.error ? t("no value") : expression.xyz ? `(${expression.xyz.map((value) => Number((expression.type === "point" ? toUnits(value, partUnits) : value).toFixed(6))).join(", ")})` : Number((expressionValue(expression).length === 1 ? toUnits(expression.value, partUnits) : expression.value).toFixed(6))}
                </td>
                <td className={CELL}>{expression.type === "vector" ? "" : unitOf(expression.unit, partUnits)}</td>
                <td className={CELL} aria-label={`Type of ${expression.name}`}>{typeLabel(expression.type)}</td>
                <td className={`${CELL} truncate ${expression.outOfDate || expression.measureError ? "text-[var(--error)]" : ""}`} title={expression.outOfDate ?? expression.measureError} aria-label={`Status of ${expression.name}`}>
                  {expression.outOfDate ? t("Out of date") : expression.measureError ? t("Not measured") : expression.measure ? t("Measured") : ""}
                </td>
                <td className={CELL}>
                  <button
                    type="button"
                    aria-label={expression.owner !== undefined ? `Remove expression ${expression.name}` : `Delete ${expression.name}`}
                    title={
                      expression.parameter !== undefined
                        ? t("Feature parameter")
                        : expression.owner !== undefined
                          ? t("Remove Expression")
                          : t("Delete")
                    }
                    disabled={locked(expression) !== undefined || expression.parameter !== undefined}
                    onClick={() => change({ remove: expression.name })}
                    className="text-[var(--text-dim)] enabled:hover:text-[var(--error)] disabled:opacity-40"
                  >
                    <Icon name="delete" size={13} />
                  </button>
                </td>
              </tr>
            ))}
            {listed.length === 0 && (
              <tr>
                <td colSpan={8} className="px-2 py-2 text-xs text-[var(--text-dim)]">
                  {expressions.length === 0 ? t("No expression") : t("No expression matches.")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Block title="New Expression">
        <div className="flex items-center gap-1 px-1.5">
          <input aria-label="New expression name" placeholder={t("Name")} value={name} onChange={(event) => setName(event.target.value)} className={`${INPUT} w-28`} />
          <span>=</span>
          <input aria-label="New expression formula" placeholder={type === "number" ? t("Formula") : `${type}(x, y, z)`} value={formula} onChange={(event) => setFormula(event.target.value)} className={`${INPUT} min-w-0 flex-1`} />
          <Choice<ExpressionType> label="Type" value={type} options={EXPRESSION_TYPES} onChange={(value) => setType(value)} />
          {type === "number" && <Choice<ExpressionUnit> label="Dimensionality" value={unit} options={DIMENSIONALITY} onChange={(value) => setUnit(value)} />}
          <button type="button" disabled={!name.trim() || !formula.trim()} onClick={add} className={BUTTON_PRIMARY}>
            {t("Create")}
          </button>
        </div>
        <div className="px-1.5 pt-1">
          <button type="button" aria-pressed={interpart} onClick={() => setInterpart(!interpart)} className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px] hover:bg-[var(--hover)]">
            {t("Create Interpart Expression")}
          </button>
        </div>
      </Block>
      {interpart && (
        <InterpartExpression
          taken={expressions.map((each) => each.name)}
          onDone={(refusal) => {
            setProblem(refusal);
            if (!refusal) setInterpart(false);
          }}
        />
      )}
      <Problem text={problem} />
      <button type="submit" hidden />
    </Dialog>
  );
}

/** Information window. */
function Information() {
  const information = useApp("information");
  if (!information) return null;
  return (
    <Dialog title="Information" width={460} onClose={app.closePanel} footer={<CloseButton onClose={app.closePanel} />}>
      <div aria-label="Information text" className="max-h-96 select-text overflow-y-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] px-2 py-1 font-mono text-xs">
        <p className="font-semibold">{information.title}</p>
        {information.lines.map((line, index) => (
          <p key={index} className="break-words">
            {line}
          </p>
        ))}
      </div>
    </Dialog>
  );
}

function SaveAs() {
  const fileName = useApp("fileName");
  const [name, setName] = useState(fileName);
  const save = () => void app.savePart(name);
  return (
    <Dialog title="Save As" onClose={app.closePanel} onSubmit={save} footer={<DialogButtons complete={name.trim() !== ""} onOk={save} onCancel={app.closePanel} />}>
      <Block title="New File Name">
        <Field label="Name">
          <span className="flex items-center gap-1">
            <input aria-label="Name" autoFocus value={name} onChange={(event) => setName(event.target.value)} className={`${INPUT} w-36`} />
            <span className="text-xs text-[var(--text-dim)]">{t(".mprt")}</span>
          </span>
        </Field>
      </Block>
      <button type="submit" hidden />
    </Dialog>
  );
}

const STL_UNIT_CHOICES: [StlUnits, string][] = [["mm", "Millimeters"], ["in", "Inches"], ["m", "Meters"]];
const IMPORT_TO_CHOICES: [app.ImportTo, string][] = [["workPart", "Work Part"], ["newPart", "New Part"]];

function ImportTo({ value, onChange }: { value: app.ImportTo; onChange: (value: app.ImportTo) => void }) {
  return (
    <Block title="Import To">
      <Field label="Import To">
        <Choice<app.ImportTo> label="Import To" value={value} options={IMPORT_TO_CHOICES} onChange={onChange} />
      </Field>
    </Block>
  );
}

/** File > Import > STEP or IGES into a part that holds something: the bodies go to the work part, or to a new part. */
function ImportStep() {
  const [to, setTo] = useState<app.ImportTo>("workPart");
  const name = app.pendingImportName();
  const run = () => app.importPending(to);
  return (
    <Dialog title={/\.igs$|\.iges$/i.test(name) ? "Import IGES" : "Import STEP"} at={{ left: 280, top: 12 }} onClose={app.cancelImport} onSubmit={run} footer={<DialogButtons complete onOk={run} onCancel={app.cancelImport} />}>
      <Block title="File">
        <Field label="File Name">
          <span className="text-[13px]">{name}</span>
        </Field>
      </Block>
      <ImportTo value={to} onChange={setTo} />
      <button type="submit" hidden />
    </Dialog>
  );
}

/** File > Import > STL: the file has no unit, so the dialog asks it, and whether a closed mesh is made a solid. */
function ImportStl() {
  const [units, setUnits] = useState<StlUnits>(useApp("document")?.units ?? "mm");
  const [convert, setConvert] = useState(false);
  const [featureAngle, setFeatureAngle] = useState("30");
  const [to, setTo] = useState<app.ImportTo>("workPart");
  const asksWhere = app.importAsksWhere();
  const run = () => void app.importStl({ units, convert, featureAngle, to: asksWhere ? to : "workPart" });
  return (
    <Dialog title="Import STL" onClose={app.closePanel} onSubmit={run} footer={<DialogButtons complete onOk={run} onCancel={app.closePanel} />}>
      <Block title="File">
        <Field label="File Name">
          <span className="text-[13px]">{app.pendingStlName()}</span>
        </Field>
        <Field label="Units">
          <Choice<StlUnits> label="Units" value={units} options={STL_UNIT_CHOICES} onChange={(value) => setUnits(value)} />
        </Field>
      </Block>
      <Block title="Settings">
        <Check label="Convert to Solid when Closed" checked={convert} onChange={setConvert} />
        {!convert && (
          <Field label="Feature Angle">
            <span className="flex items-center gap-1">
              <input aria-label="Feature Angle" value={featureAngle} onChange={(event) => setFeatureAngle(event.target.value)} className={`${INPUT} w-24 text-right`} />
              <span className="w-6 text-xs text-[var(--text-dim)]">{t("deg")}</span>
            </span>
          </Field>
        )}
      </Block>
      {asksWhere && <ImportTo value={to} onChange={setTo} />}
      <button type="submit" hidden />
    </Dialog>
  );
}

/** Import DXF while a sketch is edited: the layers whose curves are taken, and the unit of the file. */
function ImportDxf() {
  const file = app.pendingDxfFile();
  const [units, setUnits] = useState<DxfUnits>(dxfDefaultUnits({ units: file?.units ?? "mm" }));
  const [layers, setLayers] = useState<string[]>(file?.layers.map((each) => each.name) ?? []);
  const run = () => void app.importDxf({ layers, unitLength: DXF_UNIT_LENGTHS[units] });
  return (
    <Dialog title="Import DXF" onClose={app.cancelDxf} onSubmit={run} footer={<DialogButtons complete={layers.length > 0} onOk={run} onCancel={app.cancelDxf} />}>
      <Block title="File">
        <Field label="File Name">
          <span className="text-[13px]">{file?.name ?? ""}</span>
        </Field>
        <Field label="Units">
          <Choice<DxfUnits> label={t("Units")} value={units} options={DXF_UNIT_CHOICES} onChange={(value) => setUnits(value)} />
        </Field>
      </Block>
      <Block title="Layers">
        {(file?.layers ?? []).map((layer) => (
          <Check
            key={layer.name}
            label={`${layer.name} (${layer.curves})`}
            checked={layers.includes(layer.name)}
            onChange={(on) => setLayers((was) => (on ? [...was, layer.name] : was.filter((name) => name !== layer.name)))}
          />
        ))}
      </Block>
      <button type="submit" hidden />
    </Dialog>
  );
}

function Export({ format }: { format: "step" | "stl" | "iges" | "3mf" }) {
  const fileName = useApp("fileName");
  const bodies = useApp("document")?.bodies.length ?? 0;
  useApp("selection");
  const [name, setName] = useState(fileName);
  const [binary, setBinary] = useState(true);
  const lengthUnit = useApp("document")?.units ?? "mm";
  const [tolerance, setTolerance] = useState(lengthUnit === "in" ? "0.003" : "0.08");
  const [angle, setAngle] = useState("30");
  const [adjacency, setAdjacency] = useState("0");
  const [normals, setNormals] = useState(true);
  const [units, setUnits] = useState<StlUnits>(useApp("document")?.units ?? "mm");
  const [perBody, setPerBody] = useState(false);
  const inAssembly = (useApp("assembly")?.occurrences ?? []).some((each) => each.path.length > 0);
  const [output, setOutput] = useState<StlAssemblyOutput>("one");
  const [coordinates, setCoordinates] = useState<StlCoordinates>("assembly");
  const hasPmi = (useApp("document")?.pmi?.length ?? 0) > 0;
  const [schema, setSchema] = useState<StepSchema>(hasPmi ? "ap242" : "ap214");
  const [pmi, setPmi] = useState(true);
  const stl = format === "stl";
  const meshed = stl || format === "3mf";
  useEffect(() => {
    if (!meshed) return;
    app.declareStepFilters(inAssembly ? ["component"] : ["body"], inAssembly ? "component" : "body");
    return () => app.declareStepFilters(null);
  }, [meshed, inAssembly]);
  const chosen = meshed ? (inAssembly ? app.selectedStlComponents().length : app.selectedStlBodies().length) : 0;
  const run = () => void app.exportPart(format, name, { binary, tolerance, angle, adjacency, normals, units, perBody, schema, pmi: (hasPmi || inAssembly) && pmi, output, coordinates, lengthUnit });
  const title = format === "step" ? "Export STEP" : format === "stl" ? "STL Export" : format === "3mf" ? "3MF Export" : "Export IGES";
  return (
    <Dialog title={title} onClose={app.closePanel} onSubmit={run} footer={<DialogButtons complete={name.trim() !== ""} onOk={run} onCancel={app.closePanel} />}>
      <Block title="Export To">
        <Field label="File Name">
          <span className="flex items-center gap-1">
            <input aria-label="File Name" autoFocus value={name} onChange={(event) => setName(event.target.value)} className={`${INPUT} w-32`} />
            <span className="text-xs text-[var(--text-dim)]">.{format === "iges" ? t("igs") : format}</span>
          </span>
        </Field>
        <Field label="Objects to Export">
          <span className="text-[13px]">{chosen > 0 ? `Select Object (${chosen})` : format !== "iges" && inAssembly ? t("Every component") : t("Every solid body")}</span>
        </Field>
      </Block>
      {format === "step" && (
        <Block title="Options">
          <Field label="Export As">
            <Choice<StepSchema> label="Export As" value={schema} options={[["ap214", "AP214"], ["ap242", "AP242"]]} onChange={(value) => setSchema(value)} />
          </Field>
          {schema === "ap242" && (hasPmi || inAssembly) && <Check label="Include PMI" checked={pmi} onChange={setPmi} />}
        </Block>
      )}
      {meshed && (
        <Block title="Options">
          {stl && (
            <Field label="Output File Type">
              <Choice label="Output File Type" value={binary ? "binary" : "text"} options={[["binary", "Binary"], ["text", "Text"]]} onChange={(value) => setBinary(value === "binary")} />
            </Field>
          )}
          <Field label="Chordal Tolerance">
            <span className="flex items-center gap-1">
              <input aria-label="Chordal Tolerance" value={tolerance} onChange={(event) => setTolerance(event.target.value)} className={`${INPUT} w-24 text-right`} />
              <span className="w-6 text-xs text-[var(--text-dim)]">{t(lengthUnit)}</span>
            </span>
          </Field>
          <Field label="Angular Tolerance">
            <span className="flex items-center gap-1">
              <input aria-label="Angular Tolerance" value={angle} onChange={(event) => setAngle(event.target.value)} className={`${INPUT} w-24 text-right`} />
              <span className="w-6 text-xs text-[var(--text-dim)]">{t("deg")}</span>
            </span>
          </Field>
          {stl && (
            <Field label="Adjacency Tolerance">
              <span className="flex items-center gap-1">
                <input aria-label="Adjacency Tolerance" value={adjacency} onChange={(event) => setAdjacency(event.target.value)} className={`${INPUT} w-24 text-right`} />
                <span className="w-6 text-xs text-[var(--text-dim)]">{t(lengthUnit)}</span>
              </span>
            </Field>
          )}
          <Field label="Units">
            <Choice<StlUnits> label="Units" value={units} options={STL_UNIT_CHOICES} onChange={(value) => setUnits(value)} />
          </Field>
          {stl && <Check label="Write Facet Normals" checked={normals} onChange={setNormals} />}
          {!stl ? null : inAssembly ? (
            <>
              <Field label="Output">
                <Choice<StlAssemblyOutput> label="Output" value={output} options={[["one", "One File"], ["perComponent", "One File per Component"]]} onChange={(value) => setOutput(value)} />
              </Field>
              {output === "perComponent" && (
                <Field label="Coordinates">
                  <Choice<StlCoordinates> label="Coordinates" value={coordinates} options={[["assembly", "Assembly"], ["part", "Part"]]} onChange={(value) => setCoordinates(value)} />
                </Field>
              )}
            </>
          ) : (
            (chosen === 0 ? bodies : chosen) > 1 && <Check label="One File per Body" checked={perBody} onChange={setPerBody} />
          )}
        </Block>
      )}
      <button type="submit" hidden />
    </Dialog>
  );
}

function ExportImage() {
  const fileName = useApp("fileName");
  const [name, setName] = useState(fileName);
  const [options, setOptions] = useState<ImageOptions>(DEFAULT_IMAGE);
  const [width, setWidth] = useState("1920");
  const set = (change: Partial<ImageOptions>) => setOptions((kept) => ({ ...kept, ...change }));
  const run = () => void app.exportImage(name, options, width);
  return (
    <Dialog title="Export Image" onClose={app.closePanel} onSubmit={run} footer={<DialogButtons complete={name.trim() !== ""} onOk={run} onCancel={app.closePanel} />}>
      <Block title="Export To">
        <Field label="File Name">
          <span className="flex items-center gap-1">
            <input aria-label="File Name" autoFocus value={name} onChange={(event) => setName(event.target.value)} className={`${INPUT} w-32`} />
            <span className="text-xs text-[var(--text-dim)]">.{IMAGE_TYPES[options.format].extension}</span>
          </span>
        </Field>
        <Field label="File Type">
          <Choice label="File Type" value={options.format} options={[["png", "PNG"], ["jpeg", "JPEG"]]} onChange={(format) => set({ format, background: format === "jpeg" && options.background === "transparent" ? "white" : options.background })} />
        </Field>
      </Block>
      <Block title="Options">
        <Field label="Image Size">
          <Choice label="Image Size" value={options.size} options={[["window", "Graphics Window"], ["x2", "2 x Window"], ["x4", "4 x Window"], ["custom", "Custom Width"]]} onChange={(size) => set({ size })} />
        </Field>
        {options.size === "custom" && (
          <Field label="Width">
            <span className="flex items-center gap-1">
              <input aria-label="Width" value={width} onChange={(event) => setWidth(event.target.value)} className={`${INPUT} w-24 text-right`} />
              <span className="w-6 text-xs text-[var(--text-dim)]">{t("px")}</span>
            </span>
          </Field>
        )}
        <Field label="Background">
          <Choice label="Background" value={options.background} options={[["current", "Current"], ["white", "White"], ...(options.format === "png" ? ([["transparent", "Transparent"]] as [ImageOptions["background"], string][]) : [])]} onChange={(background) => set({ background })} />
        </Field>
        <Check label="Smooth Edges" checked={options.smooth} onChange={(smooth) => set({ smooth })} />
        <Check label="Include Datums and Coordinate Systems" checked={options.datums} onChange={(datums) => set({ datums })} />
      </Block>
      <button type="submit" hidden />
    </Dialog>
  );
}

const NO_ENCODER = "No video encoder";

function useAv1(): boolean {
  const [av1, setAv1] = useState(false);
  useEffect(() => {
    let live = true;
    void codecSupported("av1").then((supported) => live && setAv1(supported));
    return () => {
      live = false;
    };
  }, []);
  return av1;
}

const codecChoices = (av1: boolean): [MovieCodec, string][] => [["vp9", "WebM VP9"], ...(av1 ? ([["av1", "WebM AV1"]] as [MovieCodec, string][]) : [])];
const rateChoices = FRAME_RATES.map((rate) => [String(rate), `${rate}`] as [string, string]);

function MovieName({ name, setName }: { name: string; setName(name: string): void }) {
  return (
    <Field label="File Name">
      <span className="flex items-center gap-1">
        <input aria-label="File Name" autoFocus value={name} onChange={(event) => setName(event.target.value)} className={`${INPUT} w-32`} />
        <span className="text-xs text-[var(--text-dim)]">{t(".webm")}</span>
      </span>
    </Field>
  );
}

const TURNTABLE_AXES: [TurntableAxis, string][] = [
  ["screen", "Screen Vertical"],
  ["partX", "XC of the Part"],
  ["partY", "YC of the Part"],
  ["partZ", "ZC of the Part"],
  ["vector", "Specified Vector"],
];

function Turntable() {
  const fileName = useApp("fileName");
  const progress = useApp("movieProgress");
  const av1 = useAv1();
  const [name, setName] = useState(`${fileName}_turntable`);
  const [options, setOptions] = useState<TurntableOptions>(DEFAULT_TURNTABLE);
  const [texts, setTexts] = useState({ seconds: "8", width: "1280", height: "720", ...TRACE_TEXTS });
  const set = (change: Partial<TurntableOptions>) => setOptions((kept) => ({ ...kept, ...change }));
  const available = videoEncoderAvailable();
  const rendering = useMovieRendering();
  const vector = useApp("turntableVector");
  const picking = useApp("turntablePicking");
  const axisReady = options.axis !== "vector" || vector !== null;
  const run = () => void app.exportTurntable(name, { ...options, vector, ...rendering.options }, texts);
  const chooseAxis = (axis: TurntableAxis) => {
    set({ axis });
    app.pickForTurntable(axis === "vector" && vector === null);
  };
  return (
    <Dialog title="Turntable" width={320} onClose={app.cancelTurntable} onSubmit={run} footer={<DialogButtons complete={available && axisReady && name.trim() !== "" && progress === null} onOk={run} onCancel={app.cancelTurntable} />}>
      {!available && <Problem text={NO_ENCODER} />}
      <Block title="Export To">
        <MovieName name={name} setName={setName} />
        <Field label="Format">
          <Choice label="Format" value={options.codec} options={codecChoices(av1)} onChange={(codec) => set({ codec })} />
        </Field>
      </Block>
      <Block title="Rotation">
        <Field label="Axis">
          <Choice label="Axis" value={options.axis} options={TURNTABLE_AXES} onChange={chooseAxis} />
        </Field>
        {options.axis === "vector" && (
          <SelectionStep
            label="Specify Vector"
            count={vector ? 1 : 0}
            active={picking}
            onActivate={() => app.pickForTurntable(!picking)}
            trailing={
              vector && (
                <button type="button" aria-label="Reverse Direction" title={t("Reverse Direction")} onClick={() => app.setTurntableVector([-vector[0], -vector[1], -vector[2]])} className="rounded-[var(--radius-button)] p-0.5 text-[var(--dim)] hover:bg-[var(--hover)]">
                  <Icon name="reverse" size={15} />
                </button>
              )
            }
          />
        )}
        <Field label="Direction">
          <Choice label="Direction" value={options.direction} options={[["counterclockwise", "Counterclockwise"], ["clockwise", "Clockwise"]]} onChange={(direction) => set({ direction })} />
        </Field>
        <Field label="Duration">
          <span className="flex items-center gap-1">
            <input aria-label="Duration" value={texts.seconds} onChange={(event) => setTexts({ ...texts, seconds: event.target.value })} className={`${INPUT} w-24 text-right`} />
            <span className="w-6 text-xs text-[var(--text-dim)]">s</span>
          </span>
        </Field>
      </Block>
      <Block title="Movie">
        <MovieRendering rendering={rendering} texts={texts} setTexts={(typed) => setTexts({ ...texts, ...typed })} />
        <Field label="Size">
          <Choice label="Size" value={options.size} options={MOVIE_SIZES} onChange={(size) => set({ size })} />
        </Field>
        {options.size === "custom" && (
          <>
            <PixelsField label="Width" value={texts.width} onChange={(width) => setTexts({ ...texts, width })} />
            <PixelsField label="Height" value={texts.height} onChange={(height) => setTexts({ ...texts, height })} />
          </>
        )}
        <Field label="Frames per Second">
          <Choice label="Frames per Second" value={String(options.frameRate)} options={rateChoices} onChange={(rate) => set({ frameRate: Number(rate) })} />
        </Field>
        <Field label="Background">
          <Choice label="Background" value={options.background} options={[["current", "Current"], ["white", "White"]]} onChange={(background) => set({ background })} />
        </Field>
        {!rendering.traced && <Check label="Include Datums and Coordinate Systems" checked={options.datums} onChange={(datums) => set({ datums })} />}
      </Block>
      {progress && <MovieProgress progress={progress} />}
      <button type="submit" hidden />
    </Dialog>
  );
}

const TRACE_TEXTS = { samples: String(DEFAULT_MOVIE_SAMPLES), noise: "2", ratio: "95" };

/**
 * The rendering of an image or a movie: the current style, or ray traced at a quality whenever this
 * browser can trace, Studio being entered for it.
 */
function useTracedRendering(samples: number): { traceable: boolean; traced: boolean; choose(traced: boolean): void; quality: RenderQuality; setQuality(quality: RenderQuality): void; options: { samples: number | undefined; quality: RenderQuality } } {
  const rayTraced = useApp("rayTraced");
  const rayTraceProblem = useApp("rayTraceProblem");
  const [chosen, choose] = useState(rayTraced);
  const [quality, setQuality] = useState<RenderQuality>(DEFAULT_RENDER_QUALITY);
  const traceable = rayTraceProblem === null;
  const traced = traceable && chosen;
  return { traceable, traced, choose, quality, setQuality, options: { samples: traced ? samples : undefined, quality } };
}

const useMovieRendering = () => useTracedRendering(DEFAULT_MOVIE_SAMPLES);

function MovieRendering({ rendering, texts, setTexts }: { rendering: ReturnType<typeof useTracedRendering>; texts: typeof TRACE_TEXTS; setTexts(texts: Partial<typeof TRACE_TEXTS>): void }) {
  const typed = (label: string, key: keyof typeof TRACE_TEXTS, unit = "") => (
    <Field label={label}>
      <span className="flex items-center gap-1">
        <input aria-label={label} value={texts[key]} onChange={(event) => setTexts(Object.fromEntries([[key, event.target.value]]) as Partial<typeof TRACE_TEXTS>)} className={`${INPUT} w-24 text-right`} />
        {unit && <span className="w-6 text-xs text-[var(--text-dim)]">{unit}</span>}
      </span>
    </Field>
  );
  return (
    <>
      <Field label="Rendering">
        <Choice label="Rendering" value={rendering.traced ? "rayTraced" : "raster"} options={rendering.traceable ? RENDERINGS : RENDERINGS.slice(0, 1)} onChange={(value) => rendering.choose(value === "rayTraced")} />
      </Field>
      {rendering.traced && (
        <Field label="Quality">
          <Choice label="Quality" value={rendering.quality} options={RENDER_QUALITIES} onChange={rendering.setQuality} />
        </Field>
      )}
      {rendering.traced && rendering.quality === "custom" && (
        <>
          {typed("Samples", "samples")}
          {typed("Noise Threshold", "noise", "%")}
          {typed("Pixel Completion Ratio", "ratio", "%")}
        </>
      )}
    </>
  );
}

function MovieProgress({ progress }: { progress: { done: number; total: number; samples?: { done: number; total: number } } }) {
  const traced = progress.samples;
  const share = traced && progress.done < progress.total ? (progress.done + traced.done / traced.total) / progress.total : progress.done / progress.total;
  return (
    <div role="progressbar" aria-label="Frames rendered" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} className="mx-1.5 flex flex-col gap-1 text-xs text-[var(--muted)]">
      <span>
        {t("Frame")} {traced ? Math.min(progress.done + 1, progress.total) : progress.done} {t("of")} {progress.total}
        {traced && `, sample ${traced.done} of ${traced.total}`}
      </span>
      <span className="h-1.5 overflow-hidden rounded-full bg-[var(--inset)]">
        <span className="block h-full bg-[var(--copper)]" style={{ width: `${100 * share}%` }} />
      </span>
    </div>
  );
}

function PixelsField({ label, value, onChange, unit = "pixels" }: { label: string; value: string; onChange(value: string): void; unit?: ImageUnits }) {
  return (
    <Field label={label}>
      <span className="flex items-center gap-1">
        <input aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={`${INPUT} w-24 text-right`} />
        <span className="w-6 text-xs text-[var(--text-dim)]">{t(unit === "mm" ? "mm" : unit === "inches" ? "in" : "px")}</span>
      </span>
    </Field>
  );
}

const MOVIE_SIZES: [MovieSize, string][] = [["window", "Graphics Window"], ["720p", "HD 1280 x 720"], ["1080p", "Full HD 1920 x 1080"], ["4k", "4K 3840 x 2160"], ["custom", "Custom"]];

/** Animation Movie, Render tab: an animation saved with the part, computed and rendered frame by frame as it plays. */
function AnimationMovie() {
  const fileName = useApp("fileName");
  const progress = useApp("movieProgress");
  const studies = useApp("document")?.animations ?? [];
  const { phase, progress: computed } = animation.useAnimation();
  const av1 = useAv1();
  const [options, setOptions] = useState<AnimationMovieOptions>(() => {
    const first = studies[0];
    return { ...DEFAULT_ANIMATION_MOVIE, study: first?.name ?? "", frameRate: first && (FRAME_RATES as readonly number[]).includes(first.fps) ? first.fps : DEFAULT_ANIMATION_MOVIE.frameRate };
  });
  const [name, setName] = useState(`${fileName}_${options.study || "animation"}`);
  const [texts, setTexts] = useState({ width: "1280", height: "720", ...TRACE_TEXTS });
  const set = (change: Partial<AnimationMovieOptions>) => setOptions((kept) => ({ ...kept, ...change }));
  const available = videoEncoderAvailable();
  const rendering = useMovieRendering();
  const study = studies.find((each) => each.name === options.study);
  const working = progress !== null || phase === "computing";
  const run = () => void animation.exportAnimationMovie(name, { ...options, ...rendering.options }, texts);
  return (
    <Dialog title="Animation Movie" width={320} onClose={animation.cancelAnimationMovie} onSubmit={run} footer={<DialogButtons complete={available && study !== undefined && name.trim() !== "" && !working} onOk={run} onCancel={animation.cancelAnimationMovie} />}>
      {!available && <Problem text={NO_ENCODER} />}
      {studies.length === 0 && <Problem text="No animation" />}
      <Block title={t("Animation")}>
        <Field label="Animation">
          <Choice label="Animation" value={options.study} options={studies.map((each): [string, string] => [each.name, each.name])} onChange={(value) => set({ study: value })} />
        </Field>
        {study && (
          <p className="px-1.5 text-xs text-[var(--muted)]">
            {study.duration} s, {study.tracks.length} {study.tracks.length === 1 ? t("track") : t("tracks")}{t(", computed again at the frame rate of the movie")}
          </p>
        )}
      </Block>
      <Block title="Export To">
        <MovieName name={name} setName={setName} />
        <Field label="Format">
          <Choice label="Format" value={options.codec} options={codecChoices(av1)} onChange={(codec) => set({ codec })} />
        </Field>
      </Block>
      <Block title="Movie">
        <MovieRendering rendering={rendering} texts={texts} setTexts={(typed) => setTexts({ ...texts, ...typed })} />
        <Field label="Size">
          <Choice label="Size" value={options.size} options={MOVIE_SIZES} onChange={(size) => set({ size })} />
        </Field>
        {options.size === "custom" && (
          <>
            <PixelsField label="Width" value={texts.width} onChange={(width) => setTexts({ ...texts, width })} />
            <PixelsField label="Height" value={texts.height} onChange={(height) => setTexts({ ...texts, height })} />
          </>
        )}
        <Field label="Frames per Second">
          <Choice label="Frames per Second" value={String(options.frameRate)} options={rateChoices} onChange={(rate) => set({ frameRate: Number(rate) })} />
        </Field>
        <Field label="Background">
          <Choice label="Background" value={options.background} options={[["current", "Current"], ["white", "White"]]} onChange={(background) => set({ background })} />
        </Field>
        {!rendering.traced && <Check label="Include Datums and Coordinate Systems" checked={options.datums} onChange={(datums) => set({ datums })} />}
      </Block>
      {phase === "computing" && progress === null && (
        <div className="mx-1.5 flex flex-col gap-1 text-xs text-[var(--muted)]">
          <span>{t("Computing the frames")}</span>
          <progress aria-label="Computing" value={computed} max={1} className="h-1.5 w-full" />
        </div>
      )}
      {progress && <MovieProgress progress={progress} />}
      <button type="submit" hidden />
    </Dialog>
  );
}

/** High Resolution Image, Render tab: the graphics window rendered off screen at a chosen size, in the current style, as PNG. */
const RENDERINGS: ["raster" | "rayTraced", string][] = [["raster", "Current Style"], ["rayTraced", "Ray Traced Studio"]];

function RenderImage() {
  const fileName = useApp("fileName");
  const progress = useApp("imageProgress");
  const [name, setName] = useState(`${fileName}_render`);
  const [options, setOptions] = useState<ImageOptions>({ ...DEFAULT_IMAGE, size: "x2", datums: false });
  const [texts, setTexts] = useState({ width: "3840", height: "2160", ...TRACE_TEXTS, samples: String(DEFAULT_IMAGE_SAMPLES) });
  const rendering = useTracedRendering(DEFAULT_IMAGE_SAMPLES);
  const set = (change: Partial<ImageOptions>) => setOptions((kept) => ({ ...kept, ...change }));
  const traced = rendering.traced;
  const [units, setUnits] = useState<ImageUnits>("pixels");
  const [dpi, setDpi] = useState(150);
  const [sheet, setSheet] = useState("");
  const pixels = (text: string) => String(lengthInPixels(text, units, dpi) ?? text);
  const run = () => void app.exportImage(name, { ...options, ...rendering.options }, pixels(texts.width), pixels(texts.height), texts);
  const chooseUnits = (next: ImageUnits) => {
    const inUnits = (px: number) => (next === "pixels" ? String(px) : String(Math.round((next === "mm" ? (px / dpi) * 25.4 : px / dpi) * 10) / 10));
    const [width, height] = [lengthInPixels(texts.width, units, dpi), lengthInPixels(texts.height, units, dpi)];
    setTexts({ ...texts, ...(width ? { width: inUnits(width) } : {}), ...(height ? { height: inUnits(height) } : {}) });
    setUnits(next);
    setSheet("");
  };
  const chooseSheet = (chosen: string) => {
    const found = SHEET_SIZES.find(([each]) => each === chosen);
    setSheet(chosen);
    if (!found) return;
    setUnits("mm");
    setTexts({ ...texts, width: String(found[1]), height: String(found[2]) });
  };
  return (
    <Dialog title="High Resolution Image" width={320} onClose={app.cancelImage} onSubmit={run} footer={<DialogButtons complete={name.trim() !== "" && progress === null} onOk={run} onCancel={app.cancelImage} />}>
      <Block title="Export To">
        <Field label="File Name">
          <span className="flex items-center gap-1">
            <input aria-label="File Name" autoFocus value={name} onChange={(event) => setName(event.target.value)} className={`${INPUT} w-32`} />
            <span className="text-xs text-[var(--text-dim)]">{`.${IMAGE_TYPES[options.format].extension}`}</span>
          </span>
        </Field>
        <Field label="Format">
          <Choice label="Format" value={options.format} options={[["png", "PNG"], ["jpeg", "JPEG"]]} onChange={(format) => set({ format })} />
        </Field>
      </Block>
      <Block title="Image">
        <MovieRendering rendering={rendering} texts={texts} setTexts={(typed) => setTexts({ ...texts, ...typed })} />
        <Field label="Image Size">
          <Choice label="Image Size" value={options.size} options={[["window", "Graphics Window"], ["x2", "2 x Window"], ["x4", "4 x Window"], ["frame", "Width and Height"]]} onChange={(size) => set({ size })} />
        </Field>
        {options.size === "frame" && (
          <>
            <Field label="Units">
              <Choice label="Units" value={units} options={[["pixels", "Pixels"], ["mm", "Millimeters"], ["inches", "Inches"]]} onChange={chooseUnits} />
            </Field>
            <Field label="Sheet Size">
              <Choice label="Sheet Size" value={sheet} options={[["", "Custom"], ...SHEET_SIZES.map(([each]): [string, string] => [each, each])]} onChange={chooseSheet} />
            </Field>
            {units !== "pixels" && (
              <Field label="Dots per Inch">
                <Choice label="Dots per Inch" value={String(dpi)} options={IMAGE_DPI.map((each): [string, string] => [String(each), String(each)])} onChange={(value) => setDpi(Number(value))} />
              </Field>
            )}
            <PixelsField label="Width" unit={units} value={texts.width} onChange={(width) => (setSheet(""), setTexts({ ...texts, width }))} />
            <PixelsField label="Height" unit={units} value={texts.height} onChange={(height) => (setSheet(""), setTexts({ ...texts, height }))} />
          </>
        )}
        <Field label="Background">
          <Choice label="Background" value={options.background} options={options.format === "jpeg" ? [["current", "Current"], ["white", "White"]] : [["current", "Current"], ["white", "White"], ["transparent", "Transparent"]]} onChange={(background) => set({ background })} />
        </Field>
        {!traced && <Check label="Smooth Edges" checked={options.smooth} onChange={(smooth) => set({ smooth })} />}
        {!traced && <Check label="Include Datums and Coordinate Systems" checked={options.datums} onChange={(datums) => set({ datums })} />}
      </Block>
      {progress && <SampleProgress progress={progress} />}
      <button type="submit" hidden />
    </Dialog>
  );
}

function SampleProgress({ progress }: { progress: { done: number; total: number } }) {
  return (
    <div role="progressbar" aria-label="Samples rendered" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} className="mx-1.5 flex flex-col gap-1 text-xs text-[var(--muted)]">
      <span>
        {t("Sample")} {progress.done} {t("of")} {progress.total}
      </span>
      <span className="h-1.5 overflow-hidden rounded-full bg-[var(--inset)]">
        <span className="block h-full bg-[var(--copper)]" style={{ width: `${(100 * progress.done) / progress.total}%` }} />
      </span>
    </div>
  );
}

/** Record: what the recording will be; OK starts it, Stop Recording on the ribbon saves it. */
function RecordMovie() {
  const fileName = useApp("fileName");
  const av1 = useAv1();
  const [name, setName] = useState(`${fileName}_movie`);
  const [codec, setCodec] = useState<MovieCodec>("vp9");
  const [rate, setRate] = useState("30");
  const available = videoEncoderAvailable();
  const run = () => void app.startRecording(name, codec, Number(rate));
  return (
    <Dialog title="Record Movie" width={320} onClose={app.closePanel} onSubmit={run} footer={<DialogButtons complete={available && name.trim() !== ""} okLabel="Record" onOk={run} onCancel={app.closePanel} />}>
      {!available && <Problem text={NO_ENCODER} />}
      <Block title="Export To">
        <MovieName name={name} setName={setName} />
        <Field label="Format">
          <Choice label="Format" value={codec} options={codecChoices(av1)} onChange={(value: MovieCodec) => setCodec(value)} />
        </Field>
      </Block>
      <Block title="Settings">
        <Field label="Capture Area">
          <Choice label="Capture Area" value="graphics" options={[["graphics", "Graphics Window"]]} onChange={() => undefined} />
        </Field>
        <Field label="Frames per Second">
          <Choice label="Frames per Second" value={rate} options={rateChoices} onChange={setRate} />
        </Field>
      </Block>
      <button type="submit" hidden />
    </Dialog>
  );
}

const PALETTE: Rgb[] = DISPLAY_PALETTE.map(([, rgb]) => [...rgb] as Rgb);
const PALETTE_NAMES = DISPLAY_PALETTE.map(([name]) => name);

/** Edit Object Display: the colour, line font, width, layer and translucency of bodies, faces, edges, sketches, datums, curves, points and components. */
function ObjectDisplay() {
  const selection = useApp("selection");
  useApp("document");
  useApp("assembly");
  const [held, setHeld] = useState<typeof selection | null>(null);
  // The objects a change was made to: the selection is let go so that they show their display, not the highlight, and stay those edited until others are selected.
  const [edited, setEdited] = useState<typeof selection | null>(null);
  const [seen, setSeen] = useState(selection);
  if (seen !== selection) {
    setSeen(selection);
    if (selection.length > 0 && !held) setEdited(null);
  }
  const objects = held ?? (selection.length === 0 && edited ? edited : selection);
  const targets = app.displayTargets(objects);
  const taken = targets.filter((target) => !target.refused);
  const common = commonDisplay(taken.map((target) => target.shown));
  // Inherit: the next object selected gives its display to those held, which are selected again.
  useEffect(() => {
    if (!held) return;
    const source = selection.find((target) => !held.some((each) => JSON.stringify(each) === JSON.stringify(target)));
    if (!source) return;
    // Released once done: `inheritDisplay` selects the held objects again first, so no source is found meanwhile.
    void app.inheritDisplay(held, source).finally(() => setHeld(null));
  }, [selection, held]);
  const takes = (kinds: string[]) => taken.some((target) => kinds.some((kind) => kind in target.object));
  const lines = takes(["body", "edge", "feature", "component"]);
  const shaded = takes(["body", "face", "feature", "component", "componentFace"]);
  const layered = takes(["body", "feature"]);
  const none = taken.length === 0;
  const apply = (change: Parameters<typeof app.setObjectsDisplay>[1]) => {
    setEdited([...objects]);
    return app.setObjectsDisplay(targets, change, true);
  };
  const set = (patch: Parameters<typeof displayChange>[0]) => apply(displayChange(patch));
  const [sliding, setSliding] = useState<string | null>(null);
  const commit = (patch: Parameters<typeof displayChange>[0]) =>
    set(patch).finally(() => {
      setSliding(null);
      app.previewObjectsDisplay(targets, null);
    });
  const preview = (look: Parameters<typeof app.previewObjectsDisplay>[1]) => {
    if (look && objects !== edited) setEdited([...objects]);
    app.previewObjectsDisplay(targets, look);
  };
  const colour = common.colour === "mixed" ? null : (common.colour ?? PALETTE[0]!);
  const hex = colour ? `#${colour.map((value) => value.toString(16).padStart(2, "0")).join("")}` : "";
  const fromHex = (text: string): Rgb | null => {
    const match = /^#?([0-9a-f]{6})$/i.exec(text.trim());
    if (!match) return null;
    const value = parseInt(match[1]!, 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  };
  const [typed, setTyped] = useState<string | null>(null);
  const translucency = common.translucency === "mixed" ? "" : String(common.translucency ?? 0);
  return (
    <Dialog title="Edit Object Display" width={340} onClose={app.closePanel} footer={<CloseButton onClose={app.closePanel} />}>
      <Block title="Objects">
        <SelectionStep label={held ? "Select Object to Inherit From" : "Select Objects"} count={held ? 0 : taken.length} active />
        {targets.map((target) => (
          <p key={`${target.refused ?? ""}${JSON.stringify(target.object)}`} className={`truncate px-1.5 text-xs ${target.refused ? "text-[var(--text-dim)]" : ""}`}>
            {target.label}
          </p>
        ))}
        <span className="flex gap-1 px-1.5 py-0.5">
          <button type="button" aria-pressed={held !== null} disabled={none} onClick={() => setHeld(held ? null : [...objects])} className={`${BUTTON_PRIMARY} ${held ? "ring-1 ring-[var(--accent)]" : ""}`}>
            {t("Inherit")}
          </button>
          <button type="button" disabled={none} onClick={() => void apply({ color: null, translucency: null, font: null, width: null })} className={BUTTON_PRIMARY}>
            {t("Reset")}
          </button>
        </span>
      </Block>
      <Block title="Basic">
        <Field label="Layer">
          <input aria-label="Layer" type="number" min={1} max={256} disabled={!layered} placeholder="" value={common.layer === "mixed" ? "" : (common.layer ?? 1)} onChange={(event) => { const layer = Math.round(Number(event.target.value)); if (event.target.value !== "" && layer >= 1 && layer <= 256) void app.setObjectsLayer(targets, layer); }} className={`${INPUT} w-16 text-right`} />
        </Field>
        <Field label="Color">
          <span className="flex flex-col gap-1">
            <span role="group" aria-label="Color" className="flex flex-wrap gap-0.5">
              {PALETTE.map((each, index) => (
                <button key={index} type="button" aria-label={PALETTE_NAMES[index]} title={PALETTE_NAMES[index]} disabled={none} onClick={() => set({ colour: index === 0 ? undefined : each })} style={{ background: `rgb(${each.join(" ")})` }} className={`h-4 w-4 rounded-[var(--radius-button)] border transition-transform duration-100 enabled:hover:z-10 enabled:hover:scale-125 ${colour?.join() === each.join() ? "border-[var(--text)]" : "border-[var(--border)]"}`} />
              ))}
            </span>
            <span className="flex items-center gap-1">
              <CommitInput type="color" aria-label="Color Value" disabled={none} value={hex || "#000000"} onPreview={(shown) => preview(shown === null ? null : { colour: fromHex(shown) ?? undefined })} onCommit={(chosen) => { const rgb = fromHex(chosen); return rgb ? commit({ colour: rgb }) : app.previewObjectsDisplay(targets, null); }} className="h-6 w-10 rounded-[var(--radius-field)] bg-transparent" />
              <input aria-label="Color Hex" disabled={none} value={typed ?? hex} placeholder="" onChange={(event) => setTyped(event.target.value)} onBlur={() => { const rgb = typed === null ? null : fromHex(typed); setTyped(null); if (rgb) set({ colour: rgb }); }} onKeyDown={(event) => { if (event.key === "Enter") (event.target as HTMLInputElement).blur(); }} className={`${INPUT} w-20`} />
            </span>
          </span>
        </Field>
        <Field label="Line Font">
          <Choice label="Line Font" disabled={!lines} value={common.font === "mixed" ? "" : (common.font ?? "solid")} options={[...(common.font === "mixed" ? [["", ""] as [string, string]] : []), ...LINE_FONTS]} onChange={(font: string) => font !== "" && set({ font: font as LineFont })} />
        </Field>
        <Field label="Width">
          <Choice label="Width" disabled={!lines} value={common.width === "mixed" ? "" : String(common.width ?? NORMAL_WIDTH)} options={[...(common.width === "mixed" ? [["", ""] as [string, string]] : []), ...LINE_WIDTHS.map((width): [string, string] => [String(width), widthLabel(width)])]} onChange={(width: string) => width !== "" && set({ width: Number(width) })} />
        </Field>
      </Block>
      <Block title="Shaded Display">
        <Field label="Translucency">
          <span className="flex items-center gap-1">
            <CommitInput
              type="range"
              aria-label="Translucency"
              min={0}
              max={100}
              step={1}
              disabled={!shaded}
              value={translucency === "" ? "0" : translucency}
              onPreview={(shown) => {
                setSliding(shown);
                preview(shown === null ? null : { translucency: Number(shown) });
              }}
              onCommit={(chosen) => commit({ translucency: Number(chosen) })}
              className="w-28"
            />
            <span className="w-8 text-right text-xs">{sliding ?? translucency}</span>
          </span>
        </Field>
      </Block>
    </Dialog>
  );
}

const SHEET_METAL_FIELDS: [keyof SheetMetalPreferences, string, string][] = [
  ["thickness", "Material Thickness", "mm"],
  ["radius", "Bend Radius", "mm"],
  ["reliefDepth", "Relief Depth", "mm"],
  ["reliefWidth", "Relief Width", "mm"],
  ["neutralFactor", "Neutral Factor", ""],
];

const FLAT_PATTERN_TYPES: [string, string][] = [
  ["bendUpCentre", "Bend-up Centerlines"],
  ["bendDownCentre", "Bend-down Centerlines"],
  ["bendTangent", "Bend Tangent Lines"],
  ["interiorCutout", "Interior Cutout Curves"],
];

/** Export Flat Pattern to DXF: the exterior always, the geometry types checked besides it. */
function ExportFlatPatternDialog() {
  const fileName = useApp("fileName");
  const features = useApp("document")?.features ?? [];
  const pattern = [...features].reverse().find((feature) => (feature.type as string) === "sheetFlatPattern" && !feature.suppressed && feature.error === "");
  const view = (pattern?.info as unknown as { flatPattern?: { view?: string } } | undefined)?.flatPattern?.view;
  const [name, setName] = useState(`${fileName}_flat`);
  const [kinds, setKinds] = useState<string[]>(FLAT_PATTERN_TYPES.map(([kind]) => kind));
  const run = () => void app.exportFlatPattern(name, kinds);
  return (
    <Dialog title="Export Flat Pattern" onClose={app.closePanel} onSubmit={run} footer={<DialogButtons complete={name.trim() !== "" && view !== undefined} onOk={run} onCancel={app.closePanel} />}>
      <Block title="Output File">
        <Field label="Type">
          <span className="text-[13px]">{t("DXF")}</span>
        </Field>
        <Field label="File Name">
          <span className="flex items-center gap-1">
            <input aria-label="File Name" autoFocus value={name} onChange={(event) => setName(event.target.value)} className={`${INPUT} w-32`} />
            <span className="text-xs text-[var(--text-dim)]">{t(".dxf")}</span>
          </span>
        </Field>
        <Field label="Flat Pattern">
          <span className="text-[13px]">{view ?? t("None: make one with Flat Pattern")}</span>
        </Field>
      </Block>
      <Block title="Flat Pattern Geometry Types">
        {FLAT_PATTERN_TYPES.map(([kind, label]) => (
          <Check key={kind} label={label} checked={kinds.includes(kind)} onChange={(on) => setKinds(on ? [...kinds, kind] : kinds.filter((other) => other !== kind))} />
        ))}
      </Block>
    </Dialog>
  );
}

/** Sheet Metal Preferences, Part Properties reduced to Value Entry: the values of the part its sheet metal features follow. */
function SheetMetalPreferencesDialog() {
  const doc = useApp("doc");
  const given = useApp("document")?.sheetMetal;
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(SHEET_METAL_FIELDS.map(([key]) => [key, String(given?.[key] ?? "")])));
  const [error, setError] = useState("");
  const numbers = Object.fromEntries(SHEET_METAL_FIELDS.map(([key]) => [key, Number(values[key])])) as Record<keyof SheetMetalPreferences, number>;
  const complete = SHEET_METAL_FIELDS.every(([key]) => values[key]?.trim() !== "" && Number.isFinite(numbers[key]));
  const apply = async (close: boolean) => {
    if (doc === null || !complete) return;
    setError("");
    await app.run(async () => {
      try {
        await app.engine.setSheetMetalPreferences(doc, numbers);
        await app.refresh();
        if (close) app.closePanel();
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    });
  };
  return (
    <Dialog title="Sheet Metal Preferences" onClose={app.closePanel} onSubmit={() => void apply(true)} footer={<DialogButtons complete={complete} onOk={() => void apply(true)} onApply={() => void apply(false)} onCancel={app.closePanel} />}>
      <Block title="Global Parameters">
        {SHEET_METAL_FIELDS.map(([key, label, unit]) => (
          <Field key={key} label={label}>
            <span className="flex items-center gap-1">
              <input aria-label={label} inputMode="decimal" value={values[key] ?? ""} onChange={(event) => setValues({ ...values, [key]: event.target.value })} className={`${INPUT} w-20 text-right`} />
              <span className="w-6 text-xs">{unit}</span>
            </span>
          </Field>
        ))}
      </Block>
      <Problem text={error} />
    </Dialog>
  );
}

/** The dialogs that are not modelling commands. */
export function Panels() {
  const panel = useApp("panel");
  if (panel === "expressions") return <Expressions />;
  if (panel === "partFamilies") return <PartFamilies />;
  if (panel === "information") return <Information />;
  if (panel === "saveAs") return <SaveAs />;
  if (panel === "sheetMetalPreferences") return <SheetMetalPreferencesDialog />;
  if (panel === "exportFlatPattern") return <ExportFlatPatternDialog />;
  if (panel === "exportStep") return <Export format="step" />;
  if (panel === "exportImage") return <ExportImage />;
  if (panel === "animation") return <AnimationDialog />;
  if (panel === "turntable") return <Turntable />;
  if (panel === "recordMovie") return <RecordMovie />;
  if (panel === "animationMovie") return <AnimationMovie />;
  if (panel === "resultsMovie") return <ResultsMovie />;
  if (panel === "renderImage") return <RenderImage />;
  if (panel === "rayTracePreferences") return <RayTracePreferencesDialog />;
  if (panel === "lights") return <LightsDialog />;
  if (panel === "scenes") return <ScenesPalette />;
  if (panel === "exportStl") return <Export format="stl" />;
  if (panel === "importStl") return <ImportStl />;
  if (panel === "importStep") return <ImportStep />;
  if (panel === "exportIges") return <Export format="iges" />;
  if (panel === "export3mf") return <Export format="3mf" />;
  if (panel === "importDxf") return <ImportDxf />;
  if (panel === "objectDisplay") return <ObjectDisplay />;
  if (panel === "assignMaterials" || panel === "manageMaterials") return <MaterialsDialog manage={panel === "manageMaterials"} />;
  if (panel === "visualMaterial") return <VisualMaterialDialog />;
  if (panel === "classSelection") return <ClassSelection />;
  if (panel === "partProperties") return <PartProperties />;
  if (panel === "shortcutKeys") return <ShortcutKeys />;
  return <LayerPanels panel={panel} />;
}

/** What a measurement shows while the engine has not answered. */
function Computing() {
  return (
    <span className="inline-flex items-center gap-1.5 text-[var(--text-dim)]">
      <Spinner />
      {t("Computing…")}
    </span>
  );
}

const MEASURE_WHATS: [MeasureWhat, string][] = [
  ["object", "Object"],
  ["point", "Point"],
  ["vector", "Vector"],
  ["objectSet", "Object Set"],
  ["pointSet", "Point Set"],
];

const MEASURE_STEPS: Record<MeasureWhat, string> = { object: "Select Object", point: "Specify Point", vector: "Specify Vector", vectorPoints: "Specify Vector", objectSet: "Select Object Set", pointSet: "Specify Point Set" };

const MEASURE_METHODS: [MeasureMethod, string][] = [
  ["free", "Free"],
  ["pairs", "Object Pairs"],
  ["chain", "Object Chain"],
  ["reference", "From Reference Object"],
];

const PROJECTION_CHOICES: [MeasureAlong, string][] = [
  ["none", "None"],
  ["object", "Inferred Vector"],
  ["twoPoints", "Two Points"],
  ["+X", "XC Axis"],
  ["+Y", "YC Axis"],
  ["+Z", "ZC Axis"],
  ["-X", "-XC Axis"],
  ["-Y", "-YC Axis"],
  ["-Z", "-ZC Axis"],
  ["coefficients", "By Coefficients"],
];

/** How the List names an item: a set by what it holds. */
function itemLabel(item: MeasureItem): string {
  if (isMeasuredSet(item)) return `${item.points ? "Point Set" : "Object Set"} (${item.members.length})`;
  return "label" in item ? item.label : app.describeTarget(item);
}

const LIST_BUTTON = "rounded-[var(--radius-button)] px-1 text-[var(--text-dim)] hover:bg-[var(--hover)] disabled:opacity-40";

/** A row of a List: its number, its name, and the buttons that edit it. */
function ListRow({ number, text, onRemove, onUp }: { number: number | null; text: string; onRemove: () => void; onUp?: (() => void) | undefined }) {
  const tag = number === null ? text : String(number);
  return (
    <li className="flex items-center gap-1">
      <span className="min-w-0 flex-1 truncate">{number === null ? text : `${number}. ${text}`}</span>
      {onUp && (
        <button type="button" aria-label={`Move Up ${tag}`} title={t("Move Up")} disabled={number === 1} onClick={onUp} className={LIST_BUTTON}>
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
            <path d="M5 8.5v-7M2 4.5l3-3 3 3" />
          </svg>
        </button>
      )}
      <button type="button" aria-label={`Remove ${tag}`} title={t("Remove")} onClick={onRemove} className={LIST_BUTTON}>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
          <path d="M2 2l6 6M8 2l-6 6" />
        </svg>
      </button>
    </li>
  );
}

/** I, J and K of a projection vector By Coefficients. */
function Coefficients({ values }: { values: [string, string, string] }) {
  return (
    <>
      {(["I", "J", "K"] as const).map((name, axis) => (
        <Field key={name} label={name}>
          <input aria-label={name} value={values[axis]} onChange={(event) => app.setMeasureComponents(values.map((value, k) => (k === axis ? event.target.value : value)) as [string, string, string])} className={`${INPUT} w-24`} />
        </Field>
      ))}
    </>
  );
}

/** Measure: what is selected, and every measure that applies to it. */
export function MeasureDialog() {
  const measure = useApp("measure");
  const document = useApp("document");
  const components = (useApp("assembly")?.occurrences ?? []).some((each) => each.path.length > 0);
  if (!measure) return null;
  const body = measure.kind === "body";
  return (
    <Dialog
      title={body ? "Measure Body" : "Measure"}
      width={340}
      onClose={app.closeMeasure}
      footer={
        measure.editing !== null ? (
          <DialogButtons complete={!measure.pending && measure.at !== null && measure.bodies.length > 0} onOk={() => void app.createMeasuredCentroid()} onCancel={app.closeMeasure} />
        ) : measure.annotation ? (
          <DialogButtons complete={!measure.pending && measure.at !== null && measure.results.length > 0} onOk={() => void kept.keepMeasurement().then((done) => done && app.closeMeasure())} onApply={() => void kept.keepMeasurement()} onCancel={app.closeMeasure} />
        ) : (
          <CloseButton onClose={app.closeMeasure} />
        )
      }
    >
      {body ? (
        <>
          <Block title="Body">
            <SelectionStep label="Select Body" count={measure.bodies.length} active />
            {((document?.bodies.length ?? 0) > 1 || measure.bodies.length > 1 || components) && (
              <ul aria-label="List" className="mx-1.5 text-xs">
                {measure.bodies.map((name, index) => (
                  <ListRow key={name} number={index + 1} text={app.measureBodyLabel(name)} onRemove={() => app.removeMeasureBody(name)} />
                ))}
              </ul>
            )}
          </Block>
          {measure.bodies.length <= 1 && !measure.bodies.some((name) => componentBodyOfKey(name)) && (
            <Block title="Material">
              <p aria-label="Material" className="px-1.5 text-[13px]">
                {measure.pending ? <Computing /> : measure.material || t("None: Assign Materials (Tools tab) sets it")}
              </p>
            </Block>
          )}
          <Block title="Settings">
            <Check label="Associative" checked={measure.associative} onChange={app.setMeasureAssociative} />
            {measure.associative && measure.editing === null && !measure.bodies.some((name) => componentBodyOfKey(name)) && <Check label="Fix at Current Timestamp" checked={measure.fixed} onChange={app.setMeasureFixed} />}
            {measure.editing === null && <Check label="Display Annotation" checked={measure.annotation} onChange={app.setMeasureAnnotation} />}
          </Block>
        </>
      ) : (
        <>
          <Block title="Measure What">
            <div role="group" aria-label="Measure What" className="flex flex-wrap gap-1 px-1.5 pb-1">
              {MEASURE_WHATS.map(([what, text]) => (
                <button key={what} type="button" aria-pressed={measure.what === what || (what === "vector" && measure.what === "vectorPoints")} onClick={() => app.setMeasureWhat(what)} className={`rounded-[var(--radius-button)] border px-2 py-0.5 text-[13px] ${measure.what === what ? "border-[var(--accent)] bg-[var(--active)]" : "border-[var(--border)] hover:bg-[var(--hover)]"}`}>
                  {text}
                </button>
              ))}
            </div>
            <SelectionStep label={MEASURE_STEPS[measure.what]} count={measure.what === "vector" ? (measure.alongObject ? 1 : 0) : measure.what === "vectorPoints" ? (measure.alongPoints?.length ?? 0) : measure.objects.length} active />
            {(measure.what === "objectSet" || measure.what === "pointSet") && (
              <button type="button" disabled={!measure.openSet} onClick={app.newMeasureSet} className="mx-1.5 rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px] hover:bg-[var(--hover)] disabled:opacity-50">
                {t("New Set")}
              </button>
            )}
            <ul aria-label="List" className="mx-1.5 text-xs">
              {measure.objects.map((item, index) => (
                <ListRow key={index} number={index + 1} text={itemLabel(item)} onRemove={() => app.removeMeasureItem(index)} onUp={measure.method === "free" ? undefined : () => app.moveMeasureItem(index)} />
              ))}
              {measure.alongObject && <ListRow number={null} text={`Vector: ${measure.alongObject.label}`} onRemove={() => app.removeMeasureItem(null)} />}
              {measure.along === "twoPoints" && (measure.alongPoints?.length ?? 0) === 2 && <ListRow number={null} text={t("Vector: Two Points")} onRemove={() => app.setMeasureAlong("none")} />}
            </ul>
            <Field label="Measurement Method">
              <Choice label="Measurement Method" value={measure.method} options={MEASURE_METHODS} onChange={app.setMeasureMethod} />
            </Field>
          </Block>
          <Block title="Settings">
            <Field label="Projection Vector">
              <Choice label="Projection Vector" value={measure.along} options={PROJECTION_CHOICES} onChange={app.setMeasureAlong} />
            </Field>
            {measure.along === "coefficients" && <Coefficients values={measure.alongComponents ?? ["0", "0", "1"]} />}
            <Check label="Use Underlying Geometry" title="Measure to the infinite plane, line or full circle under the selected face or edge" checked={measure.underlying} onChange={app.setMeasureUnderlying} />
            <Check label="Associative" checked={measure.associative} onChange={app.setMeasureAssociative} />
            {measure.associative && <Check label="Fix at Current Timestamp" checked={measure.fixed} onChange={app.setMeasureFixed} />}
            <Check label="Display Annotation" checked={measure.annotation} onChange={app.setMeasureAnnotation} />
          </Block>
          <Block title="Results Filter">
            <div role="group" aria-label="Results Filter" className="flex flex-wrap gap-1 px-1.5 pb-1">
              {MEASURE_FILTERS.map(([filter, text]) => (
                <button key={filter} type="button" aria-pressed={measure.filters[filter]} onClick={() => app.toggleMeasureFilter(filter)} className={`rounded-[var(--radius-button)] border px-2 py-0.5 text-[13px] ${measure.filters[filter] ? "border-[var(--accent)] bg-[var(--active)]" : "border-[var(--border)] hover:bg-[var(--hover)]"}`}>
                  {t(text)}
                </button>
              ))}
            </div>
          </Block>
        </>
      )}
      <Block title="Results">
        {measure.pending && (
          <p aria-label="Pending" className="px-1.5 text-[13px]">
            <Computing />
          </p>
        )}
        <dl aria-label="Results" hidden={measure.pending} className="grid grid-cols-[minmax(0,7.5rem)_1fr_auto_auto] gap-x-2 px-1.5 text-[13px]">
          {measure.results.map((result) => (
            <div key={result.label} className="contents">
              <dt className="break-words text-[var(--text-dim)]">{result.label}</dt>
              <dd data-result={result.label} className="min-w-0 select-text break-words">
                {result.value.split(/(?<=,) /).map((part, k) => (
                  <span key={k} className={part.length <= 24 ? "whitespace-nowrap" : undefined}>
                    {k > 0 ? " " : ""}
                    {part}
                  </span>
                ))}
              </dd>
              <button type="button" aria-label={`Copy ${result.label}`} title={t("Copy Value")} onClick={() => app.copyMeasuredValue(result)} className="rounded-[var(--radius-button)] px-1 text-[var(--text-dim)] hover:bg-[var(--hover)]">
                {/* A drawn glyph, not text: the Results read as text stay label and value. */}
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
                  <rect x="3.5" y="3.5" width="7" height="7" rx="1" />
                  <path d="M1.5 8.5v-6a1 1 0 0 1 1-1h6" />
                </svg>
              </button>
              {result.measure ? (
                <button type="button" aria-label={`Create Expression ${result.label}`} title={t("Create Expression")} onClick={() => void app.createMeasuredExpression(result)} className="rounded-[var(--radius-button)] px-1 text-[var(--text-dim)] hover:bg-[var(--hover)]">
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
                    <path d="M5 1.5H3.5v9M1.5 5h3.5M6.5 5.5l4 5M10.5 5.5l-4 5" />
                  </svg>
                </button>
              ) : (
                <span />
              )}
            </div>
          ))}
        </dl>
        {!measure.pending && measure.note && <p className="px-1.5 text-xs text-[var(--text-dim)]">{measure.note}</p>}
        {body && measure.editing === null && (
          <button type="button" disabled={measure.pending || !measure.at || measure.bodies.length === 0} onClick={() => void app.createMeasuredCentroid()} className="mx-1.5 mt-1 rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px] hover:bg-[var(--hover)] disabled:opacity-50">
            {t("Create Point at Center of Mass")}
          </button>
        )}
      </Block>
      <Problem text={measure.error} />
    </Dialog>
  );
}

/** The first result of a measurement, written in the graphics window where it was taken. */
export function MeasureLabel() {
  const measure = useApp("measure");
  const view = useViewProjection();
  // The label follows the view.
  const tick = useSyncExternalStore(
    (listener) => view.onViewChange(listener),
    () => app.viewStamp(),
  );
  void tick;
  if (!measure?.at || measure.pending || measure.results.length === 0) return null;
  const at = view.projectPoint(measure.at);
  if (!at) return null;
  const shown = measure.results.slice(0, measure.kind === "body" ? 3 : 2);
  return (
    <div role="status" aria-label="Measurement" style={{ left: at[0] + 12, top: at[1] - 12 }} className="pointer-events-none absolute z-10 rounded-[var(--radius-field)] border border-[var(--accent)] bg-[var(--panel)] px-1.5 py-0.5 text-xs text-[var(--text)] shadow">
      {shown.map((result) => (
        <p key={result.label}>
          {result.label} = {result.value}
        </p>
      ))}
    </div>
  );
}

/** Export Animation, Results tab: cycles of the animation of the results written as a movie. */
function ResultsMovie() {
  const fileName = useApp("fileName");
  const progress = useApp("movieProgress");
  const { scale } = simulation.useSimulation();
  const av1 = useAv1();
  const [kept, setKept] = useState({ codec: DEFAULT_RESULTS_MOVIE.codec, size: DEFAULT_RESULTS_MOVIE.size, frameRate: DEFAULT_RESULTS_MOVIE.frameRate });
  const [scaleType, setScaleType] = useState(scale.type);
  const [name, setName] = useState(`${fileName}_results`);
  const [texts, setTexts] = useState({ frames: String(DEFAULT_RESULTS_MOVIE.frames), cycles: String(DEFAULT_RESULTS_MOVIE.cycles), width: String(DEFAULT_RESULTS_MOVIE.width), height: String(DEFAULT_RESULTS_MOVIE.height), scale: String(scale.value) });
  const type = (change: Partial<typeof texts>) => setTexts((before) => ({ ...before, ...change }));
  const available = videoEncoderAvailable();
  const run = () => {
    const read = readResultsMovie(kept, texts, scaleType);
    if ("error" in read) return void store.set({ status: read.error });
    void simulation.exportResultsMovie(name, read);
  };
  const whole = (label: string, key: "frames" | "cycles", [low, high]: readonly [number, number]) => (
    <Field label={label}>
      <input aria-label={label} type="number" min={low} max={high} step={1} value={texts[key]} onChange={(event) => type(key === "frames" ? { frames: event.target.value } : { cycles: event.target.value })} className={`${INPUT} w-20 text-right`} />
    </Field>
  );
  return (
    <Dialog title="Export Animation" width={320} onClose={simulation.cancelResultsMovie} onSubmit={run} footer={<DialogButtons complete={available && name.trim() !== "" && progress === null} onOk={run} onCancel={simulation.cancelResultsMovie} />}>
      {!available && <Problem text={NO_ENCODER} />}
      <Block title="Export To">
        <MovieName name={name} setName={setName} />
        <Field label="Format">
          <Choice label="Format" value={kept.codec} options={codecChoices(av1)} onChange={(codec) => setKept({ ...kept, codec })} />
        </Field>
      </Block>
      <Block title={t("Animation")}>
        {whole("Frames per Cycle", "frames", FRAMES_LIMITS)}
        {whole("Cycles", "cycles", CYCLES_LIMITS)}
        <Field label="Frames per Second">
          <Choice label="Frames per Second" value={String(kept.frameRate)} options={rateChoices} onChange={(rate) => setKept({ ...kept, frameRate: Number(rate) })} />
        </Field>
        <Field label="Scale">
          <span className="flex items-center gap-1">
            <Choice label="Scale Type" value={scaleType} options={[["percent", "% of Model"], ["absolute", "Absolute"]]} onChange={(chosen) => setScaleType(chosen)} />
            <input aria-label="Deformation Scale" value={texts.scale} onChange={(event) => type({ scale: event.target.value })} className={`${INPUT} w-16 text-right`} />
          </span>
        </Field>
      </Block>
      <Block title="Movie">
        <Field label="Size">
          <Choice label="Size" value={kept.size} options={MOVIE_SIZES} onChange={(size) => setKept({ ...kept, size })} />
        </Field>
        {kept.size === "custom" && (
          <>
            <PixelsField label="Width" value={texts.width} onChange={(width) => type({ width })} />
            <PixelsField label="Height" value={texts.height} onChange={(height) => type({ height })} />
          </>
        )}
      </Block>
      {progress && <MovieProgress progress={progress} />}
      <button type="submit" hidden />
    </Dialog>
  );
}
