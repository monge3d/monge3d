// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";

import * as curvature from "../app/curvature";
import {
  AXES,
  bandColour,
  combExtremes,
  continuityRows,
  CURVATURE_CHECKS,
  DEVIATION_COLOURS,
  deviationColour,
  deviationLargest,
  deviationLegendSource,
  deviationSummary,
  STEPPED_COLOURS,
  DRAFT_COLOURS,
  DRAW_DIRECTIONS,
  draftLegendSource,
  FACE_MEASURES,
  inflections,
  legendSource,
  LINE_IMAGES,
  LINE_THICKNESSES,
  negativeLimit,
  sectionPieces,
  shadeLegend,
  useCurvature,
  type CurvatureDialog,
  type CurvatureKind,
  type LineDirection,
} from "../app/curvature";
import { store } from "../app/store";
import { Block, Check, Choice, Dialog, DialogButtons, Field, NumberInput, Problem, SelectionStep } from "./Dialog";
import { Icon, type IconName } from "./icons";
import { t } from "../i18n/i18n";

const swatch = ([r, g, b]: number[]) => `rgb(${Math.round(r! * 255)} ${Math.round(g! * 255)} ${Math.round(b! * 255)})`;
const format = (value: number): string => (Number.isFinite(value) ? Number(value.toPrecision(4)).toString() : "∞");

const TITLES: Record<CurvatureKind, string> = {
  comb: "Curve Curvature",
  shade: "Face Curvature",
  reflection: "Reflection",
  draft: "Draft Analysis",
  section: "Section Analysis",
  continuity: "Surface Continuity",
  deviation: "Deviation Gauge",
};
const ICONS: Record<CurvatureKind, IconName> = {
  comb: "curveCurvature",
  shade: "faceCurvature",
  reflection: "reflection",
  draft: "draftAnalysis",
  section: "sectionAnalysis",
  continuity: "surfaceContinuity",
  deviation: "deviationGauge",
};
const DIRECTIONS: [LineDirection, string][] = [["horizontal", "Horizontal"], ["vertical", "Vertical"]];

/** A number field that keeps what is typed and passes on what reads as a number within its bounds. */
function Amount({ label, value, unit, min, max, onChange }: { label: string; value: number; unit: string; min: number; max: number; onChange(value: number): void }) {
  const [text, setText] = useState(String(value));
  return (
    <Field label={label}>
      <NumberInput
        label={label}
        value={text}
        unit={unit}
        onChange={(typed) => {
          setText(typed);
          const read = Number(typed);
          if (typed.trim() !== "" && Number.isFinite(read) && read >= min && read <= max) onChange(read);
        }}
      />
    </Field>
  );
}

function CombBlocks({ dialog }: { dialog: CurvatureDialog }) {
  if (dialog.analysis.kind !== "comb") return null;
  const settings = dialog.analysis.settings;
  const edges = dialog.results.flatMap((result) => (result.kind === "edge" ? [result.samples] : []));
  const extremes = combExtremes(edges);
  const turning = edges.reduce((count, samples) => count + inflections(samples).length, 0);
  return (
    <>
      <Block title="Curve">
        <SelectionStep label="Select Curve or Edge" count={dialog.refs.length} done={dialog.refs.length > 0} active />
      </Block>
      <Block title="Comb">
        <Amount label="Scale" value={settings.scale} unit="%" min={1} max={10000} onChange={(scale) => curvature.setCombSettings({ scale })} />
        <Amount label="Needles" value={settings.density} unit="" min={2} max={5000} onChange={(density) => curvature.setCombSettings({ density: Math.round(density) })} />
        <Check label="Reverse Direction" checked={settings.reverse} onChange={(reverse) => curvature.setCombSettings({ reverse })} />
        <Check label="Show Max/Min" checked={settings.peaks} onChange={(peaks) => curvature.setCombSettings({ peaks })} />
        <Check label="Show Inflections" checked={settings.inflections} onChange={(shown) => curvature.setCombSettings({ inflections: shown })} />
      </Block>
      {extremes && (
        <Block title="Analysis">
          <dl aria-label="Curvature extremes" className="grid grid-cols-[auto_1fr] gap-x-3 px-1.5 text-[13px]">
            <dt className="text-[var(--muted)]">{t("Maximum")}</dt>
            <dd>{`${format(extremes.maximum.value)} /mm, radius ${format(extremes.maximum.value > 0 ? 1 / extremes.maximum.value : Infinity)} mm`}</dd>
            <dt className="text-[var(--muted)]">{t("Minimum")}</dt>
            <dd>{`${format(extremes.minimum.value)} /mm, radius ${format(extremes.minimum.value > 0 ? 1 / extremes.minimum.value : Infinity)} mm`}</dd>
            <dt className="text-[var(--muted)]">{t("Inflections")}</dt>
            <dd aria-label="Inflections">{turning}</dd>
          </dl>
        </Block>
      )}
    </>
  );
}

function ShadeBlocks({ dialog }: { dialog: CurvatureDialog }) {
  if (dialog.analysis.kind !== "shade") return null;
  const settings = dialog.analysis.settings;
  const range = settings.range;
  return (
    <>
      <Block title="Face">
        <SelectionStep label="Select Face" count={dialog.refs.length} done={dialog.refs.length > 0} active />
      </Block>
      <Block title="Result Type">
        <Field label="Type">
          <Choice label="Type" value={settings.measure} options={FACE_MEASURES} onChange={(measure) => curvature.setShadeSettings({ measure, range: null })} />
        </Field>
        <Amount label="Number of Colors" value={settings.colours} unit="" min={2} max={24} onChange={(colours) => curvature.setShadeSettings({ colours: Math.round(colours) })} />
      </Block>
      <Block title="Legend">
        <Check label="Fix Data Range" checked={range !== null} onChange={(fixed) => curvature.setShadeSettings({ range: fixed ? shadeLegend(dialog.results, { ...settings, range: null }).range : null })} />
        {range && (
          <>
            <Amount key={`low ${settings.measure}`} label="Low" value={Number(range[0].toPrecision(6))} unit="" min={-1e9} max={1e9} onChange={(low) => low < range[1] && curvature.setShadeSettings({ range: [low, range[1]] })} />
            <Amount key={`high ${settings.measure}`} label="High" value={Number(range[1].toPrecision(6))} unit="" min={-1e9} max={1e9} onChange={(high) => high > range[0] && curvature.setShadeSettings({ range: [range[0], high] })} />
          </>
        )}
      </Block>
    </>
  );
}

function ReflectionBlocks({ dialog }: { dialog: CurvatureDialog }) {
  if (dialog.analysis.kind !== "reflection") return null;
  const settings = dialog.analysis.settings;
  return (
    <>
      <Block title="Face">
        <SelectionStep label="Select Face" count={dialog.refs.length} done={dialog.refs.length > 0} active />
      </Block>
      <Block title="Image">
        <Field label="Image">
          <Choice label="Image" value={settings.image} options={LINE_IMAGES} onChange={(image) => curvature.setReflectionSettings({ image })} />
        </Field>
        <Amount label="Number of Lines" value={settings.lines} unit="" min={2} max={64} onChange={(lines) => curvature.setReflectionSettings({ lines: Math.round(lines) })} />
        <Field label="Line Direction">
          <Choice label="Line Direction" value={settings.direction} options={DIRECTIONS} onChange={(direction) => curvature.setReflectionSettings({ direction })} />
        </Field>
        {settings.image === "black" && (
          <Field label="Line Thickness">
            <Choice label="Line Thickness" value={String(settings.thickness)} options={LINE_THICKNESSES} onChange={(thickness) => curvature.setReflectionSettings({ thickness: Number(thickness) })} />
          </Field>
        )}
      </Block>
    </>
  );
}

function DraftBlocks({ dialog }: { dialog: CurvatureDialog }) {
  if (dialog.analysis.kind !== "draft") return null;
  const settings = dialog.analysis.settings;
  return (
    <>
      <Block title="Target">
        <SelectionStep label="Select Face" count={dialog.refs.length} done={dialog.refs.length > 0} active />
        <Check label="Reverse All" checked={settings.reverse} onChange={(reverse) => curvature.setDraftSettings({ reverse })} />
      </Block>
      <Block title="Draw Direction">
        <Field label="Specify Vector">
          <Choice label="Specify Vector" value={settings.direction} options={DRAW_DIRECTIONS} onChange={(direction) => curvature.setDraftSettings({ direction })} />
        </Field>
      </Block>
      <Block title="Limits">
        <Amount label="Positive Draft Limit Angle" value={settings.positive} unit="°" min={0} max={90} onChange={(positive) => curvature.setDraftSettings({ positive })} />
        <Check label="Couple Limits" checked={settings.couple} onChange={(couple) => curvature.setDraftSettings({ couple, negative: -settings.positive })} />
        {!settings.couple && <Amount label="Negative Draft Limit Angle" value={settings.negative} unit="°" min={-90} max={0} onChange={(negative) => curvature.setDraftSettings({ negative })} />}
      </Block>
    </>
  );
}

function SectionBlocks({ dialog }: { dialog: CurvatureDialog }) {
  if (dialog.analysis.kind !== "section") return null;
  const settings = dialog.analysis.settings;
  const pieces = sectionPieces(dialog.results);
  const extremes = combExtremes(pieces);
  return (
    <>
      <Block title="Target">
        <SelectionStep label="Select Face" count={dialog.refs.length} done={dialog.refs.length > 0} active />
      </Block>
      <Block title="Definition">
        <Field label="Parallel Planes">
          <Choice label="Parallel Planes" value={settings.direction} options={AXES} onChange={(direction) => curvature.setSectionSettings({ direction })} />
        </Field>
        <Amount label="Spacing" value={settings.spacing} unit="mm" min={1e-3} max={1e6} onChange={(spacing) => spacing > 0 && curvature.setSectionSettings({ spacing })} />
        <Amount label="Offset" value={settings.offset} unit="mm" min={-1e6} max={1e6} onChange={(offset) => curvature.setSectionSettings({ offset })} />
      </Block>
      <Block title="Analysis Display">
        <Check label="Show Comb" checked={settings.comb} onChange={(comb) => curvature.setSectionSettings({ comb })} />
        {settings.comb && (
          <>
            <Amount label="Needle Scale" value={settings.scale} unit="%" min={1} max={10000} onChange={(scale) => curvature.setSectionSettings({ scale })} />
            <Amount label="Number of Needles" value={settings.density} unit="" min={10} max={400} onChange={(density) => curvature.setSectionSettings({ density: Math.round(density) })} />
            <Check label="Peak" checked={settings.peaks} onChange={(peaks) => curvature.setSectionSettings({ peaks })} />
            <Check label="Inflection" checked={settings.inflections} onChange={(shown) => curvature.setSectionSettings({ inflections: shown })} />
          </>
        )}
      </Block>
      <Block title="Settings">
        <Field label="Needle Direction">
          <Choice label="Needle Direction" value={settings.inside ? "inside" : "outside"} options={[["inside", "Inside"], ["outside", "Outside"]]} onChange={(side) => curvature.setSectionSettings({ inside: side === "inside" })} />
        </Field>
      </Block>
      {extremes && (
        <Block title="Analysis">
          <dl aria-label="Section extremes" className="grid grid-cols-[auto_1fr] gap-x-3 px-1.5 text-[13px]">
            <dt className="text-[var(--muted)]">{t("Sections")}</dt>
            <dd aria-label="Sections">{pieces.length}</dd>
            <dt className="text-[var(--muted)]">{t("Maximum")}</dt>
            <dd>{`${format(extremes.maximum.value)} /mm`}</dd>
            <dt className="text-[var(--muted)]">{t("Minimum")}</dt>
            <dd>{`${format(extremes.minimum.value)} /mm`}</dd>
          </dl>
        </Block>
      )}
    </>
  );
}

const CHECK_LABELS: [curvature.Continuity, string, string][] = [
  ["g0", "G0 (Position)", "mm"],
  ["g1", "G1 (Tangent)", "°"],
  ["g2", "G2 (Curvature)", "1/mm"],
];

const place = (at: number[]): string => `(${at.map((value) => format(Number(value.toFixed(3)))).join(", ")})`;

function ContinuityBlocks({ dialog }: { dialog: CurvatureDialog }) {
  if (dialog.analysis.kind !== "continuity") return null;
  const settings = dialog.analysis.settings;
  const rows = continuityRows(dialog.results, settings);
  const checks = CHECK_LABELS.filter(([check]) => settings[check]);
  const unit = (check: curvature.Continuity, base: string) => (check === "g2" && settings.check === "gaussian" ? "1/mm²" : base);
  return (
    <>
      <Block title="Comparison Objects">
        <SelectionStep label="Select Edges or Faces" count={dialog.refs.length} done={dialog.refs.length > 0} active />
      </Block>
      <Block title="Continuity Checking">
        {CHECK_LABELS.map(([check, label]) => (
          <Check key={check} label={label} checked={settings[check]} onChange={(on) => curvature.setContinuitySettings(check === "g0" ? { g0: on } : check === "g1" ? { g1: on } : { g2: on })} />
        ))}
        {settings.g2 && (
          <Field label="Curvature Check">
            <Choice label="Curvature Check" value={settings.check} options={CURVATURE_CHECKS} onChange={(check) => curvature.setContinuitySettings({ check })} />
          </Field>
        )}
      </Block>
      <Block title="Analysis Display">
        <Check label="Show Continuity Needles" checked={settings.showNeedles} onChange={(showNeedles) => curvature.setContinuitySettings({ showNeedles })} />
        <Amount label="Needle Scale" value={settings.scale} unit="%" min={1} max={10000} onChange={(scale) => curvature.setContinuitySettings({ scale })} />
        <Amount label="Needles" value={settings.density} unit="" min={2} max={5000} onChange={(density) => curvature.setContinuitySettings({ density: Math.round(density) })} />
        <Check label="Show Label" checked={settings.label} onChange={(label) => curvature.setContinuitySettings({ label })} />
        <Check label="Tolerance Markup" checked={settings.markup} onChange={(markup) => curvature.setContinuitySettings({ markup })} />
        <Check label="Show Out of Tolerance Only" checked={settings.outOfToleranceOnly} onChange={(outOfToleranceOnly) => curvature.setContinuitySettings({ outOfToleranceOnly })} />
      </Block>
      <Block title="Tolerances">
        <Amount label="Distance" value={settings.distanceTolerance} unit="mm" min={0} max={1e6} onChange={(distanceTolerance) => curvature.setContinuitySettings({ distanceTolerance })} />
        <Amount label="Angle" value={settings.angleTolerance} unit="°" min={0} max={180} onChange={(angleTolerance) => curvature.setContinuitySettings({ angleTolerance })} />
        <Amount label="Curvature" value={settings.curvatureTolerance} unit="" min={0} max={1e6} onChange={(curvatureTolerance) => curvature.setContinuitySettings({ curvatureTolerance })} />
      </Block>
      {rows.length > 0 && checks.length > 0 && (
        <Block title="Analysis">
          <table aria-label="Continuity" className="w-full px-1.5 text-[12px]">
            <thead>
              <tr className="text-left text-[var(--muted)]">
                <th className="font-normal">{t("Edge")}</th>
                {checks.map(([check, , base]) => (
                  <th key={check} className="font-normal">{`${check.toUpperCase()} (${unit(check, base)})`}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={`${row.edge} ${index}`} title={row.edge} className={row.within ? "" : "text-[var(--error)]"}>
                  <td>{index + 1}</td>
                  {checks.map(([check]) => (
                    <td key={check} className="[font-family:var(--font-mono)]">
                      {format(row.maxima[check]?.value ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <dl aria-label="Continuity maxima" className="grid grid-cols-[auto_1fr] gap-x-3 px-1.5 text-[12px]">
            {checks.map(([check, , base]) => {
              const top = rows.reduce<curvature.Extreme | null>((best, row) => (row.maxima[check] && (!best || row.maxima[check]!.value > best.value) ? row.maxima[check]! : best), null);
              return top ? (
                <div key={check} className="contents">
                  <dt className="text-[var(--muted)]">{`${check.toUpperCase()} ${t("Maximum")}`}</dt>
                  <dd>{`${format(top.value)} ${unit(check, base)} ${place(top.at)}`}</dd>
                </div>
              ) : null;
            })}
          </dl>
        </Block>
      )}
    </>
  );
}

function DeviationBlocks({ dialog }: { dialog: CurvatureDialog }) {
  if (dialog.analysis.kind !== "deviation") return null;
  const settings = dialog.analysis.settings;
  const targets = settings.split;
  const references = dialog.refs.length - targets;
  const summary = deviationSummary(dialog.results, settings);
  const share = (count: number) => (summary && summary.nodes > 0 ? `${count} (${format((100 * count) / summary.nodes)} %)` : String(count));
  return (
    <>
      <Block title="Objects to Compare">
        <SelectionStep label="Select Object" count={targets} done={targets > 0} active={dialog.step !== 1} onActivate={() => curvature.setDeviationStep(0)} />
        <SelectionStep label="Select Reference Object" count={references} done={references > 0} active={dialog.step === 1} onActivate={() => curvature.setDeviationStep(1)} />
      </Block>
      <Block title="Analysis Display">
        <Field label="Colors">
          <Choice label="Colors" value={settings.colours} options={DEVIATION_COLOURS} onChange={(colours) => curvature.setDeviationSettings({ colours })} />
        </Field>
        <Check label="Absolute Value" checked={settings.absolute} onChange={(absolute) => curvature.setDeviationSettings({ absolute })} />
      </Block>
      <Block title="Tolerance">
        <Amount label="Inner" value={settings.inner} unit="mm" min={0} max={1e6} onChange={(inner) => curvature.setDeviationSettings({ inner, outer: Math.max(inner, settings.outer) })} />
        <Amount key={`outer ${settings.outer}`} label="Outer" value={settings.outer} unit="mm" min={0} max={1e6} onChange={(outer) => outer >= settings.inner && curvature.setDeviationSettings({ outer })} />
      </Block>
      {summary && (
        <Block title="Analysis">
          <dl aria-label="Deviation" className="grid grid-cols-[auto_1fr] gap-x-3 px-1.5 text-[12px]">
            <dt className="text-[var(--muted)]">{t("Maximum")}</dt>
            <dd>{`${format(summary.maximum.value)} mm ${place(summary.maximum.at)}`}</dd>
            <dt className="text-[var(--muted)]">{t("Minimum")}</dt>
            <dd>{`${format(summary.minimum.value)} mm ${place(summary.minimum.at)}`}</dd>
            <dt className="text-[var(--muted)]">{t("Mean")}</dt>
            <dd>{`${format(summary.mean)} mm`}</dd>
            <dt className="text-[var(--muted)]">{t("Total Samples")}</dt>
            <dd>{summary.nodes}</dd>
            <dt className="text-[var(--muted)]">{t("Inside Inner Tolerance")}</dt>
            <dd>{share(summary.inner)}</dd>
            <dt className="text-[var(--muted)]">{t("Inside Outer Tolerance")}</dt>
            <dd>{share(summary.outer)}</dd>
            <dt className="text-[var(--muted)]">{t("Out of Tolerance")}</dt>
            <dd>{share(summary.beyond)}</dd>
          </dl>
        </Block>
      )}
    </>
  );
}

/** The colours of the Deviation Gauge shown, from the largest positive value on top to the largest negative one. */
function DeviationLegend() {
  const state = useCurvature();
  const source = deviationLegendSource(state);
  if (!source) return null;
  const { settings } = source;
  const largest = deviationLargest(source.results, settings);
  const rows: [number[], string][] =
    settings.colours === "stepped"
      ? [
          [STEPPED_COLOURS.positive[2]!, `> ${format(settings.outer)}`],
          [STEPPED_COLOURS.positive[1]!, `${format(settings.inner)} to ${format(settings.outer)}`],
          [STEPPED_COLOURS.positive[0]!, `0 to ${format(settings.inner)}`],
          ...(settings.absolute
            ? []
            : ([
                [STEPPED_COLOURS.negative[0]!, `${format(-settings.inner)} to 0`],
                [STEPPED_COLOURS.negative[1]!, `${format(-settings.outer)} to ${format(-settings.inner)}`],
                [STEPPED_COLOURS.negative[2]!, `< ${format(-settings.outer)}`],
              ] as [number[], string][])),
        ]
      : [1, 0.75, 0.5, 0.25, 0, ...(settings.absolute ? [] : [-0.25, -0.5, -0.75, -1])].map((part) => [deviationColour(part * largest, settings, largest), format(part * largest)]);
  return (
    <div role="figure" aria-label="Deviation legend" className="pointer-events-none fixed right-4 bottom-12 z-20 rounded-[var(--radius-field)] bg-[var(--chrome)]/90 p-2 text-[11px] text-[var(--text)] shadow">
      <p className="mb-1 font-medium">{`${t("Deviation")} (mm)`}</p>
      {rows.map(([colour, text], index) => (
        <div key={index} className="flex items-center gap-1.5">
          <span className="block h-3 w-3" style={{ background: swatch(colour) }} />
          <span className="[font-family:var(--font-mono)]">{text}</span>
        </div>
      ))}
    </div>
  );
}

function AnalysisDialog({ dialog }: { dialog: CurvatureDialog }) {
  const kind = dialog.analysis.kind;
  const complete = dialog.refs.length > 0 && dialog.results.length > 0 && !dialog.error;
  const ok = () => void curvature.applyCurvature().then((done) => done && curvature.closeCurvature());
  return (
    <Dialog
      title={TITLES[kind]}
      icon={ICONS[kind]}
      width={310}
      onClose={curvature.closeCurvature}
      onSubmit={ok}
      footer={<DialogButtons complete={complete} onOk={ok} onApply={() => void curvature.applyCurvature()} onCancel={curvature.closeCurvature} />}
    >
      <CombBlocks dialog={dialog} />
      <ShadeBlocks dialog={dialog} />
      <ReflectionBlocks dialog={dialog} />
      <DraftBlocks dialog={dialog} />
      <SectionBlocks dialog={dialog} />
      <ContinuityBlocks dialog={dialog} />
      <DeviationBlocks dialog={dialog} />
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}


/** The four draft regions, positive outside on top, with their limit angles. */
function DraftLegend() {
  const state = useCurvature();
  const settings = draftLegendSource(state);
  if (!settings) return null;
  const rows: [number, string][] = [
    [0, `> ${format(settings.positive)}°`],
    [1, `0° to ${format(settings.positive)}°`],
    [2, `${format(negativeLimit(settings))}° to 0°`],
    [3, `< ${format(negativeLimit(settings))}°`],
  ];
  return (
    <div role="figure" aria-label="Draft legend" className="pointer-events-none fixed right-44 bottom-12 z-20 rounded-[var(--radius-field)] bg-[var(--chrome)]/90 p-2 text-[11px] text-[var(--text)] shadow">
      <p className="mb-1 font-medium">{t("Draft Angle")}</p>
      {rows.map(([band, text]) => (
        <div key={band} className="flex items-center gap-1.5">
          <span className="block h-3 w-3" style={{ background: swatch(DRAFT_COLOURS[band]!) }} />
          <span className="[font-family:var(--font-mono)]">{text}</span>
        </div>
      ))}
    </div>
  );
}

/** The colour bands of the face analysis shown, highest on top, as the graphics window carries it. */
function Legend() {
  const state = useCurvature();
  const source = legendSource(state);
  if (!source) return null;
  const { limits } = shadeLegend(source.results, source.settings);
  const bands = source.settings.colours;
  const unit = source.settings.measure === "radius" ? "mm" : source.settings.measure === "gaussian" ? "1/mm²" : "1/mm";
  const title = FACE_MEASURES.find(([value]) => value === source.settings.measure)![1];
  return (
    <div role="figure" aria-label="Curvature legend" className="pointer-events-none fixed right-4 bottom-12 z-20 rounded-[var(--radius-field)] bg-[var(--chrome)]/90 p-2 text-[11px] text-[var(--text)] shadow">
      <p className="mb-1 font-medium">{`${title} (${unit})${source.settings.range ? ", fixed" : ""}`}</p>
      <div className="flex gap-1.5">
        <div className="flex w-3 flex-col-reverse">
          {Array.from({ length: bands }, (_, band) => {
            const [r, g, b] = bandColour(band, bands);
            return <span key={band} className="block h-3" style={{ background: `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})` }} />;
          })}
        </div>
        <div className="flex flex-col-reverse justify-between [font-family:var(--font-mono)]">
          {limits.map((limit, index) => (
            <span key={index} className="leading-none">
              {format(limit)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

const detailOf = (object: curvature.CurvatureObject): string => {
  if (object.analysis.kind === "shade") return FACE_MEASURES.find(([value]) => value === (object.analysis.settings as curvature.ShadeSettings).measure)![1];
  return "";
};

/**
 * Analysis node of the Part Navigator: the analysis objects saved with the part. The check box shows
 * or hides one; double-click or the shortcut menu edits it, the menu deletes it. An object whose
 * edges or faces are gone stays, marked out of date.
 */
export function AnalysisFolder() {
  const { objects } = useCurvature();
  const [open, setOpen] = useState(true);
  if (objects.length === 0) return null;
  return (
    <div aria-label="Analysis" className="shrink-0 border-t border-[var(--border)] text-[13px]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-1 px-2 py-0.5 text-left font-medium hover:bg-[var(--hover)]">
        <span className="w-3 text-[10px]">{open ? "▾" : "▸"}</span>
        <Icon name="faceCurvature" size={13} />
        {t("Analysis")}
      </button>
      {open &&
        objects.map((object) => {
          const detail = detailOf(object);
          return (
            <div
              key={object.name}
              data-analysis={object.name}
              className="flex items-center gap-1 py-0.5 pr-2 pl-6 hover:bg-[var(--hover)]"
              onDoubleClick={() => curvature.editObject(object.name)}
              onContextMenu={(event) => {
                event.preventDefault();
                const main = document.querySelector("main")!.getBoundingClientRect();
                store.set({
                  menu: {
                    x: event.clientX - main.left,
                    y: event.clientY - main.top,
                    items: [
                      { label: object.visible ? "Hide" : "Show", action: () => void curvature.setObjectVisible(object.name, !object.visible) },
                      { label: "Edit", action: () => curvature.editObject(object.name) },
                      { label: "Delete", icon: "delete", action: () => void curvature.deleteObject(object.name) },
                    ],
                  },
                });
              }}
            >
              <input type="checkbox" aria-label={`Show ${object.name}`} checked={object.visible} onChange={(event) => void curvature.setObjectVisible(object.name, event.target.checked)} />
              <Icon name={ICONS[object.analysis.kind]} size={13} />
              <span className="truncate">{object.name}</span>
              {detail && <span className="truncate text-[var(--text-dim)]">{`(${detail})`}</span>}
              {object.lost && (
                <span title={t("Reference lost")} className="text-[var(--text-dim)]">
                  {t("out of date")}
                </span>
              )}
            </div>
          );
        })}
    </div>
  );
}

export function CurvatureDialogs() {
  const { dialog } = useCurvature();
  useEffect(() => curvature.followCurvature(), []);
  return (
    <>
      {dialog && <AnalysisDialog key={dialog.analysis.kind} dialog={dialog} />}
      <Legend />
      <DraftLegend />
      <DeviationLegend />
    </>
  );
}
