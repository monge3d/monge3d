// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import { lengthLabel, toUnits } from "../app/units";
import { useState, type ReactNode } from "react";

import * as app from "../app/controller";
import { store, useApp } from "../app/store";
import { CONSTRAINT_KINDS, CONSTRAINT_LABELS, describeConstraint, kindOf } from "../sketch/constraints";
import { constraintShortcut, withShortcut } from "../sketch/keys";
import { formatDimension, isAngular, isDimension, METHOD_LABELS, METHODS, type DimensionLabelMode, type DimensionMethod } from "../sketch/dimensions";
import { describeEntity, type SketchSession, type ToolId } from "../sketch/editor";
import { PRESSURE_ANGLES } from "../sketch/gear";
import { pointAt } from "../sketch/geometry";
import { FINDER_KINDS, FINDER_LABELS, type RelationFinder } from "../sketch/relations";
import { Block, Check, Choice, CloseButton, Dialog, DialogButtons, Field, NumberInput, SelectionStep } from "./Dialog";
import { dialogCorner } from "./dialogCorner";
import { Icon, type IconName } from "./icons";

const TITLES: Record<Exclude<ToolId, "select">, string> = {
  profile: "Profile",
  line: "Line",
  arc: "Arc",
  circle: "Circle",
  rectangle: "Rectangle",
  point: "Sketch Point",
  polygon: "Polygon",
  spline: "Studio Spline",
  ellipse: "Ellipse",
  fillet: "Fillet",
  chamfer: "Chamfer",
  trim: "Quick Trim",
  extend: "Quick Extend",
  corner: "Make Corner",
  offset: "Offset Curve",
  mirror: "Mirror Curve",
  pattern: "Pattern Curve",
  move: "Move Curve",
  paste: "Paste",
  project: "Project Curve",
  intersectPoint: "Intersection Point",
  intersectCurve: "Intersection Curve",
  derived: "Derived Lines",
  autoConstrain: "Auto Constrain",
  gear: "Gear",
  dimension: "Quick Dimension",
  constraint: "Geometric Constraints",
};

const DIMENSION_TITLES = { rapid: "Quick Dimension", linear: "Linear Dimension", radial: "Radial Dimension", angular: "Angular Dimension" };

/** A row of icon buttons of which one is pressed: how pop-up toolbars offer a choice. */
function Toggles<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, IconName, string][]; onChange(value: T): void }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1 px-1.5">
      <span className="w-24 text-xs text-[var(--text-dim)]">{t(label)}</span>
      {options.map(([option, icon, text]) => (
        <button
          key={option}
          type="button"
          title={t(text)}
          aria-label={text}
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={`rounded-[var(--radius-button)] border p-1 ${value === option ? "border-[var(--accent)] bg-[var(--active)]" : "border-transparent hover:bg-[var(--hover)]"}`}
        >
          <Icon name={icon} size={18} />
        </button>
      ))}
    </div>
  );
}

function Steps({ session }: { session: SketchSession }) {
  return (
    <>
      {session.steps.map((step) => (
        <SelectionStep key={step.label} label={step.label} count={step.count} required={step.required} active={step.active} onActivate={() => app.sketchActivateStep(step.index)} />
      ))}
    </>
  );
}

function inputMode(session: SketchSession): ReactNode {
  return (
    <Toggles
      label="Input Mode"
      value={session.options.inputMode}
      options={[["coordinate", "point", "Coordinate Mode"], ["parameter", "dimension", "Parameter Mode"]]}
      onChange={(mode) => app.sketchOptions({ inputMode: mode })}
    />
  );
}

function body(session: SketchSession): ReactNode {
  const { tool, options, settings } = session;
  switch (tool) {
    case "profile":
      return (
        <>
          <Toggles label="Object Type" value={options.profileMode} options={[["line", "line", "Line"], ["arc", "arc", "Arc"]]} onChange={(profileMode) => app.sketchOptions({ profileMode })} />
          {inputMode(session)}
        </>
      );
    case "line":
      return inputMode(session);
    case "arc":
      return (
        <Toggles
          label="Arc Method"
          value={options.arcMethod}
          options={[["threePoint", "arc", "Arc by 3 Points"], ["centre", "snapCentre", "Arc by Center and Endpoints"]]}
          onChange={(arcMethod) => app.sketchOptions({ arcMethod })}
        />
      );
    case "circle":
      return (
        <Toggles
          label="Circle Method"
          value={options.circleMethod}
          options={[["centre", "snapCentre", "Circle by Center and Diameter"], ["threePoint", "circle", "Circle by 3 Points"]]}
          onChange={(circleMethod) => app.sketchOptions({ circleMethod })}
        />
      );
    case "rectangle":
      return (
        <Toggles
          label="Rectangle Method"
          value={options.rectangleMethod}
          options={[["twoPoint", "rectangle", "By 2 Points"], ["threePoint", "corner", "By 3 Points"], ["centre", "orient", "From Center"]]}
          onChange={(rectangleMethod) => app.sketchOptions({ rectangleMethod })}
        />
      );
    case "polygon":
      return (
        <>
        <Field label="Number of Sides">
          <Choice
            label="Number of Sides"
            value={String(options.polygonSides)}
            options={[3, 4, 5, 6, 7, 8, 9, 10, 12].map((sides) => [String(sides), String(sides)])}
            onChange={(sides) => app.sketchOptions({ polygonSides: Number(sides) })}
          />
        </Field>
        <Field label="Size">
          <Choice
            label="Size"
            value={options.polygonSize}
            options={[["inscribed", "Inscribed Radius"], ["circumscribed", "Circumscribed Radius"], ["side", "Side Length"]]}
            onChange={(polygonSize) => app.sketchOptions({ polygonSize })}
          />
        </Field>
        </>
      );
    case "spline":
      return (
        <>
          <Toggles
            label="Type"
            value={options.splineMethod}
            options={[["through", "spline", "Through Points"], ["poles", "point", "By Poles"]]}
            onChange={(splineMethod) => app.sketchOptions({ splineMethod })}
          />
          {options.splineMethod === "poles" && (
            <Field label="Degree">
              <Choice label="Degree" value={String(options.splineDegree)} options={[1, 2, 3, 4, 5].map((degree) => [String(degree), String(degree)])} onChange={(degree) => app.sketchOptions({ splineDegree: Number(degree) })} />
            </Field>
          )}
          <Check label="Closed" checked={options.splineClosed} onChange={(splineClosed) => app.sketchOptions({ splineClosed })} />
        </>
      );
    case "ellipse":
      return (
        <>
          <Check label="Closed" checked={options.ellipseClosed} onChange={(ellipseClosed) => app.sketchOptions({ ellipseClosed })} />
          {!options.ellipseClosed && (
            <>
              <Field label="Start Angle">
                <NumberInput label="Start Angle" unit="deg" value={options.ellipseStart} onChange={(ellipseStart) => app.sketchOptions({ ellipseStart })} />
              </Field>
              <Field label="End Angle">
                <NumberInput label="End Angle" unit="deg" value={options.ellipseEnd} onChange={(ellipseEnd) => app.sketchOptions({ ellipseEnd })} />
              </Field>
            </>
          )}
        </>
      );
    case "fillet":
      return (
        <>
          <Toggles
            label="Fillet Method"
            value={options.filletTrim ? "trim" : "untrim"}
            options={[["trim", "fillet", "Trim"], ["untrim", "arc", "Untrim"]]}
            onChange={(method) => app.sketchOptions({ filletTrim: method === "trim" })}
          />
          <Block title="Options">
            <Check label="Delete Third Curve" checked={options.filletDeleteThird} onChange={(filletDeleteThird) => app.sketchOptions({ filletDeleteThird })} />
            <Check label="Create Alternate Fillet" checked={options.filletAlternate} onChange={(filletAlternate) => app.sketchOptions({ filletAlternate })} />
          </Block>
        </>
      );
    case "chamfer":
      return (
        <>
          <Field label="Chamfer">
            <Choice
              label="Chamfer"
              value={options.chamferMethod}
              options={[["symmetric", "Symmetric"], ["asymmetric", "Asymmetric"], ["offsetAngle", "Offset and Angle"]]}
              onChange={(chamferMethod) => app.sketchOptions({ chamferMethod })}
            />
          </Field>
          <Check label="Trim Input Curves" checked={options.chamferTrim} onChange={(chamferTrim) => app.sketchOptions({ chamferTrim })} />
        </>
      );
    case "intersectPoint":
    case "intersectCurve":
      return (
        <>
          <SelectionStep label={session.tool === "intersectPoint" ? "Select Curve to Intersect" : "Select Face to Intersect"} count={0} active />
          <Block title="Settings">
            <Check label="Associative" checked={options.projectAssociative} onChange={(projectAssociative) => app.sketchOptions({ projectAssociative })} />
          </Block>
        </>
      );
    case "derived":
      return (
        <>
          <Steps session={session} />
          <Field label="Offset">
            <NumberInput label="Offset" unit={lengthLabel(app.context().units)} value={options.derivedOffset} onChange={(derivedOffset) => app.sketchOptions({ derivedOffset })} />
          </Field>
          <Field label="Length">
            <NumberInput label="Length" unit={lengthLabel(app.context().units)} value={options.derivedLength} onChange={(derivedLength) => app.sketchOptions({ derivedLength })} />
          </Field>
        </>
      );
    case "autoConstrain": {
      const kinds = FINDER_KINDS.filter((kind) => kind !== "symmetric");
      const all = (on: boolean) => app.sketchOptions({ autoKinds: { ...options.autoKinds, ...Object.fromEntries(kinds.map((kind) => [kind, on])) } });
      return (
        <>
          <Block title="Curves to Constrain">
            <Steps session={session} />
          </Block>
          <Block title="Constraints to Apply">
            {kinds.map((kind) => (
              <Check key={kind} label={FINDER_LABELS[kind]} checked={options.autoKinds[kind]} onChange={(on) => app.sketchOptions({ autoKinds: { ...options.autoKinds, [kind]: on } })} />
            ))}
            <div className="flex gap-1 px-1.5 py-1">
              <button type="button" className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 text-xs hover:bg-[var(--hover)]" onClick={() => all(true)}>
                {t("Set All")}
              </button>
              <button type="button" className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 text-xs hover:bg-[var(--hover)]" onClick={() => all(false)}>
                {t("Clear All")}
              </button>
            </div>
          </Block>
          <Block title="Settings">
            <Field label="Distance Tolerance">
              <NumberInput label="Distance Tolerance" unit={lengthLabel(app.context().units)} value={options.autoDistance} onChange={(autoDistance) => app.sketchOptions({ autoDistance })} />
            </Field>
            <Field label="Angle Tolerance">
              <NumberInput label="Angle Tolerance" unit="°" value={options.autoAngle} onChange={(autoAngle) => app.sketchOptions({ autoAngle })} />
            </Field>
          </Block>
        </>
      );
    }
    case "project":
      return (
        <>
          <SelectionStep label="Select Curve to Project" count={0} active />
          <Block title="Settings">
            <Check label="Associative" checked={options.projectAssociative} onChange={(projectAssociative) => app.sketchOptions({ projectAssociative })} />
          </Block>
        </>
      );
    case "trim":
      return <SelectionStep label="Select Curve to Trim" count={0} active />;
    case "extend":
      return <SelectionStep label="Select Curve to Extend" count={0} active />;
    case "corner":
      return <SelectionStep label="Select Curve" count={session.selection.length} active />;
    case "point":
      return <SelectionStep label="Specify Point" count={0} active />;
    case "dimension":
      return (
        <>
          <Block title="References">
            <Steps session={session} />
          </Block>
          <Block title="Measurement">
            <Field label="Method">
              <Choice
                label="Method"
                value={options.dimensionMethod}
                options={METHODS[options.dimensionCommand].map((method): [DimensionMethod, string] => [method, METHOD_LABELS[method]])}
                onChange={(dimensionMethod) => app.sketchOptions({ dimensionMethod })}
              />
            </Field>
          </Block>
          <Block title="Driving">
            <Check label="Reference" checked={options.dimensionReference} onChange={(dimensionReference) => app.sketchOptions({ dimensionReference })} />
          </Block>
          <Block title="Settings">
            <Field label="Dimension Label">
              <Choice
                label="Dimension Label"
                value={settings.labelMode}
                options={[["expression", "Expression"], ["name", "Name"], ["value", "Value"]] as [DimensionLabelMode, string][]}
                onChange={(labelMode) => app.sketchSettings({ labelMode })}
              />
            </Field>
          </Block>
        </>
      );
    case "constraint":
      return (
        <>
          <Block title="Constraint">
            <div role="group" aria-label="Constraint" className="grid grid-cols-7 gap-0.5 px-1">
              {CONSTRAINT_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  title={withShortcut(t(CONSTRAINT_LABELS[kind]), constraintShortcut(kind))}
                  aria-label={CONSTRAINT_LABELS[kind]}
                  aria-pressed={options.constraintKind === kind}
                  onClick={() => app.sketchOptions({ constraintKind: kind })}
                  className={`flex justify-center rounded-[var(--radius-button)] border p-1 ${options.constraintKind === kind ? "border-[var(--accent)] bg-[var(--active)]" : "border-transparent hover:bg-[var(--hover)]"}`}
                >
                  <Icon name={kind} size={19} />
                </button>
              ))}
            </div>
            <p className="px-1.5 text-xs text-[var(--text-dim)]">{t(CONSTRAINT_LABELS[options.constraintKind])}</p>
          </Block>
          <Block title="Geometry to Constrain">
            <Steps session={session} />
          </Block>
          <Block title="Settings">
            <Check label="Automatic Selection Progression" checked={options.autoProgress} onChange={(autoProgress) => app.sketchOptions({ autoProgress })} />
          </Block>
        </>
      );
    case "move":
      return (
        <>
          <Block title="Curve">
            <Steps session={{ ...session, steps: session.steps.slice(0, 1) }} />
          </Block>
          <Block title="Motion">
            <Steps session={{ ...session, steps: session.steps.slice(1) }} />
          </Block>
        </>
      );
    case "paste":
      return <Steps session={session} />;
    case "mirror":
      return (
        <>
          <Block title="Curve">
            <Steps session={{ ...session, steps: session.steps.slice(0, 1) }} />
          </Block>
          <Block title="Centerline">
            <Steps session={{ ...session, steps: session.steps.slice(1) }} />
          </Block>
          <Block title="Settings">
            <Check label="Convert Centerline to Reference" checked={options.mirrorToReference} onChange={(mirrorToReference) => app.sketchOptions({ mirrorToReference })} />
          </Block>
        </>
      );
    case "offset":
      return (
        <>
          <Block title="Curves to Offset">
            <Steps session={session} />
          </Block>
          <Block title={t("Offset")}>
            <Field label="Distance">
              <NumberInput label="Distance" unit={lengthLabel(app.context().units)} value={options.offsetDistance} onChange={(offsetDistance) => app.sketchOptions({ offsetDistance })} />
            </Field>
            <Check label="Reverse Direction" checked={options.offsetReverse} onChange={(offsetReverse) => app.sketchOptions({ offsetReverse })} />
            {!options.offsetAssociative && <Check label="Create Dimension" checked={options.offsetDimension} onChange={(offsetDimension) => app.sketchOptions({ offsetDimension })} />}
            {session.steps.length > 0 && (
              <>
                <Check label="Symmetric Offset" checked={options.offsetSymmetric} onChange={(offsetSymmetric) => app.sketchOptions({ offsetSymmetric })} />
                <Field label="Number of Copies">
                  <NumberInput label="Number of Copies" unit="" rule="count" value={options.offsetCopies} onChange={(offsetCopies) => app.sketchOptions({ offsetCopies })} />
                </Field>
              </>
            )}
          </Block>
          {session.steps.length > 0 && (
            <Block title="Settings">
              <Check label="Associative" checked={options.offsetAssociative} onChange={(offsetAssociative) => app.sketchOptions({ offsetAssociative })} />
            </Block>
          )}
        </>
      );
    case "pattern": {
      const linear = options.patternLayout === "linear";
      const length = lengthLabel(app.context().units);
      return (
        <>
          <Block title="Objects to Pattern">
            <Steps session={{ ...session, steps: session.steps.slice(0, 1) }} />
          </Block>
          <Block title="Pattern Definition">
            <Field label="Layout">
              <Choice label="Layout" value={options.patternLayout} options={[["linear", "Linear"], ["circular", "Circular"]]} onChange={(patternLayout) => app.sketchOptions({ patternLayout })} />
            </Field>
            <Steps session={{ ...session, steps: session.steps.slice(1, 2) }} />
            <Field label="Spacing">
              <Choice label="Spacing" value={options.patternSpacing} options={[["pitch", "Count and Pitch"], ["span", "Count and Span"]]} onChange={(patternSpacing) => app.sketchOptions({ patternSpacing })} />
            </Field>
            <Field label="Count">
              <NumberInput label="Count" unit="" rule="count" value={options.patternCount} onChange={(patternCount) => app.sketchOptions({ patternCount })} />
            </Field>
            {options.patternSpacing === "pitch" ? (
              <Field label={linear ? "Pitch Distance" : "Pitch Angle"}>
                <NumberInput label="Pitch" unit={linear ? length : "°"} value={options.patternPitch} onChange={(patternPitch) => app.sketchOptions({ patternPitch })} />
              </Field>
            ) : (
              <Field label={linear ? "Span Distance" : "Span Angle"}>
                <NumberInput label="Span" unit={linear ? length : "°"} value={options.patternSpan} onChange={(patternSpan) => app.sketchOptions({ patternSpan })} />
              </Field>
            )}
          </Block>
          {linear && session.steps.length > 0 && (
            <Block title="Direction 2">
              <Check label="Use Direction 2" checked={options.patternSecond} onChange={(patternSecond) => app.sketchOptions({ patternSecond })} />
              {options.patternSecond && (
                <>
                  <Steps session={{ ...session, steps: session.steps.slice(2) }} />
                  <Field label="Count">
                    <NumberInput label="Count 2" unit="" rule="count" value={options.patternCount2} onChange={(patternCount2) => app.sketchOptions({ patternCount2 })} />
                  </Field>
                  {options.patternSpacing === "pitch" ? (
                    <Field label="Pitch Distance">
                      <NumberInput label="Pitch 2" unit={length} value={options.patternPitch2} onChange={(patternPitch2) => app.sketchOptions({ patternPitch2 })} />
                    </Field>
                  ) : (
                    <Field label="Span Distance">
                      <NumberInput label="Span 2" unit={length} value={options.patternSpan2} onChange={(patternSpan2) => app.sketchOptions({ patternSpan2 })} />
                    </Field>
                  )}
                </>
              )}
            </Block>
          )}
          {session.steps.length > 0 && (
            <Block title="Settings">
              <Check label="Associative" checked={options.patternAssociative} onChange={(patternAssociative) => app.sketchOptions({ patternAssociative })} />
            </Block>
          )}
        </>
      );
    }
    case "gear":
      return gearBody(session);
    default:
      return null;
  }
}

function gearBody(session: SketchSession): ReactNode {
  const { options } = session;
  const units = app.context().units;
  const length = lengthLabel(units);
  const meshing = session.steps[1]?.count === 1;
  const type = options.gearType;
  const number = (label: string, key: keyof typeof options, unit = "") => (
    <Field label={label}>
      <NumberInput label={label} unit={unit} value={String(options[key])} onChange={(value) => app.sketchOptions({ [key]: value } as Partial<typeof options>)} />
    </Field>
  );
  const types: [typeof type, string][] = meshing ? [["external", "External"], ["internal", "Internal"]] : [["external", "External"], ["internal", "Internal"], ["rack", "Rack"]];
  return (
    <>
      <Block title={t("Type")}>
        <Field label="Type">
          <Choice label="Type" value={type} options={types} onChange={(gearType) => app.sketchOptions({ gearType })} />
        </Field>
      </Block>
      <Block title="Center Point">
        <Steps session={{ ...session, steps: session.steps.slice(0, 1) }} />
        {!meshing && number("Rotation", "gearRotation", "°")}
      </Block>
      {session.steps.length > 1 && (
        <Block title="Mesh With">
          <Steps session={{ ...session, steps: session.steps.slice(1) }} />
          {meshing && number("Angle", "gearMeshAngle", "°")}
        </Block>
      )}
      <Block title="Teeth">
        {!meshing && (units === "in" ? number("Diametral Pitch", "gearDiametralPitch", "1/in") : number("Module", "gearModule", "mm"))}
        {number("Number of Teeth", "gearTeeth")}
        {!meshing && (
          <Field label="Pressure Angle">
            <Choice label="Pressure Angle" value={options.gearPressureAngle} options={PRESSURE_ANGLES.map((angle): [string, string] => [angle, `${angle}°`])} onChange={(gearPressureAngle) => app.sketchOptions({ gearPressureAngle })} />
          </Field>
        )}
        {type !== "rack" && number("Profile Shift", "gearShift")}
        {number("Backlash", "gearBacklash", length)}
      </Block>
      <Block title="Tooth Proportions">
        {number("Addendum", "gearAddendum")}
        {number("Dedendum", "gearDedendum")}
        {number("Root Fillet", "gearFillet")}
      </Block>
      {type !== "rack" && <Block title={type === "internal" ? "Rim" : "Bore"}>{type === "internal" ? number("Rim Diameter", "gearBore", length) : number("Bore Diameter", "gearBore", length)}</Block>}
    </>
  );
}

/** Clear of the sketch where a corner of the graphics window allows: a dialog over the curves hides what the command needs. */
function cornerClearOf(session: SketchSession, width: number): { left: number; top: number } {
  const main = document.querySelector("main")?.getBoundingClientRect();
  if (!main) return { left: 12, top: 12 };
  const points = session.data.entities.filter((entity) => entity.type === "point").flatMap((entity) => {
    const at = app.sketchToScreen(pointAt(session.data.entities, entity.id));
    return at ? [at] : [];
  });
  return dialogCorner(points, { width: main.width, height: main.height }, { width, height: session.tool === "dimension" ? 420 : 260 });
}

/** The dialog or pop-up toolbar of the sketch command in progress. */
export function SketchToolDialog() {
  const session = useApp("sketch");
  if (!session || session.tool === "select") return null;
  const title = session.tool === "dimension" ? DIMENSION_TITLES[session.options.dimensionCommand] : TITLES[session.tool];
  return <ToolDialog key={title} session={session} title={title} />;
}

function ToolDialog({ session, title }: { session: SketchSession; title: string }) {
  const { tool } = session;
  const applies = tool === "mirror" || tool === "offset" || tool === "pattern" || tool === "spline" || tool === "autoConstrain" || tool === "gear";
  const close = () => app.sketchTool("select");
  const width = tool === "constraint" || tool === "dimension" || applies ? 290 : 250;
  // Read once, when the dialog opens, as the dialog itself does.
  const [at] = useState(() => cornerClearOf(session, width));
  return (
    <Dialog
      key={title}
      title={title}
      helpTitle={tool === "chamfer" ? "Sketch Chamfer" : undefined}
      onClose={close}
      width={width}
      at={at}
      onSubmit={() => applies && session.complete && app.sketchApplyTool(true)}
      footer={applies ? <DialogButtons complete={session.complete} onOk={() => app.sketchApplyTool(true)} onApply={() => app.sketchApplyTool(false)} onCancel={close} /> : <CloseButton onClose={close} />}
    >
      {body(session)}
    </Dialog>
  );
}

/** Show/Remove Constraints: the constraints of the selected objects, or of the whole sketch. */
export function RelationsDialog() {
  const session = useApp("sketch");
  const open = useApp("relationsOpen");
  if (!session || !open) return null;
  const { data } = session;
  const selected = new Set(session.selection.filter((item) => item.kind === "entity").map((item) => item.id));
  const related = (refs: number[]) => selected.size === 0 || refs.some((ref) => selected.has(ref) || data.entities.some((entity) => selected.has(entity.id) && [entity.p1, entity.p2, entity.center].includes(ref)));
  const listed = data.constraints.filter((constraint) => !isDimension(constraint) && kindOf(constraint.type) && related(constraint.refs) && !(constraint.type === "fixed" && Object.values(data.csys).includes(constraint.refs[0]!)));
  const highlighted = new Set(session.selection.filter((item) => item.kind === "constraint").map((item) => item.id));
  const close = () => store.set({ relationsOpen: false });
  return (
    <Dialog title="Show/Remove Constraints" onClose={close} width={320} at={{ left: 12, top: 330 }} footer={<CloseButton onClose={close} />}>
      <Block title={selected.size === 0 ? "All in Active Sketch" : t("Selected Objects ({count})", { count: selected.size })}>
        <ul aria-label="Constraints" className="max-h-56 overflow-y-auto text-[13px]">
          {listed.length === 0 && <li className="px-1.5 text-[var(--text-dim)]">{t("No constraint")}</li>}
          {listed.map((constraint) => (
            <li key={constraint.id}>
              <button
                type="button"
                aria-pressed={highlighted.has(constraint.id)}
                onClick={() => app.sketchSelect({ kind: "constraint", id: constraint.id }, highlighted.has(constraint.id))}
                onMouseEnter={() => app.sketchHover({ kind: "constraint", id: constraint.id })}
                onMouseLeave={() => app.sketchHover(null)}
                className={`w-full px-1.5 py-0.5 text-left ${highlighted.has(constraint.id) ? "bg-[var(--row-selected)]" : "hover:bg-[var(--row-preselected)]"}`}
              >
                {describeConstraint(data, constraint, (entity) => describeEntity(data, entity))}
              </button>
            </li>
          ))}
        </ul>
        <div className="flex gap-1.5 px-1.5">
          <button type="button" disabled={highlighted.size === 0} onClick={() => app.sketchRemoveConstraints([...highlighted])} className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px] disabled:opacity-50">
            {t("Remove Highlighted")}
          </button>
          <button type="button" disabled={listed.length === 0} onClick={() => app.sketchRemoveConstraints(listed.map((constraint) => constraint.id))} className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px] disabled:opacity-50">
            {t("Remove Listed")}
          </button>
        </div>
      </Block>
    </Dialog>
  );
}

/** Relation Finder Settings: which relations the geometry is searched for, and which sizes a curve being drawn takes from another. */
export function FinderDialog() {
  const session = useApp("sketch");
  const open = useApp("finderOpen");
  if (!session || !open) return null;
  const { settings } = session;
  const close = () => store.set({ finderOpen: false });
  const all = (on: boolean) => app.sketchSettings({ finder: Object.fromEntries(FINDER_KINDS.map((kind) => [kind, on])) as RelationFinder });
  return (
    <Dialog title="Relation Finder Settings" onClose={close} width={300} at={{ left: 12, top: 330 }} footer={<CloseButton onClose={close} />}>
      <Block title="Relations to Find">
        {FINDER_KINDS.map((kind) => (
          <Check key={kind} label={FINDER_LABELS[kind]} checked={settings.finder[kind]} onChange={(checked) => app.sketchSettings({ finder: { ...settings.finder, [kind]: checked } })} />
        ))}
        <div className="flex gap-1.5 px-1.5">
          <button type="button" onClick={() => all(true)} className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px]">
            {t("Set All")}
          </button>
          <button type="button" onClick={() => all(false)} className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px]">
            {t("Clear All")}
          </button>
        </div>
      </Block>
      <Block title="Inferred while Sketching">
        <Check label="Infer Equal Length" checked={settings.inferEqualLength} onChange={(checked) => app.sketchSettings({ inferEqualLength: checked })} />
        <Check label="Infer Equal Radius" checked={settings.inferEqualRadius} onChange={(checked) => app.sketchSettings({ inferEqualRadius: checked })} />
      </Block>
    </Dialog>
  );
}

/** Animate Dimension: a dimension driven between two limits, the sketch shown at each step until Stop; nothing is changed. */
export function AnimateDimensionDialog() {
  const session = useApp("sketch");
  const dialog = useApp("animateDimension");
  if (!session || !dialog) return null;
  const dimensions = app.sketchAnimatable();
  const chosen = dimensions.find((dimension) => dimension.id === dialog.dimension);
  const units = app.context().units;
  const unit = chosen && isAngular(chosen.type) ? "°" : lengthLabel(units);
  const label = (dimension: (typeof dimensions)[number]) => `${dimension.name ? `${dimension.name} = ` : ""}${formatDimension(dimension, typeof dimension.value === "number" ? dimension.value : 0, "value", units)}`;
  const close = () => {
    app.sketchStopAnimation();
    store.set({ animateDimension: null });
  };
  if (dialog.playing) {
    return (
      <Dialog title="Animate Dimension" onClose={close} width={300} at={{ left: 12, top: 330 }} footer={<button type="button" onClick={() => app.sketchStopAnimation()} className="rounded-[var(--radius-button)] border border-[var(--border)] px-3 py-0.5 text-[13px]">{t("Stop")}</button>}>
        <Block title="Animation">
          <Field label="Step">
            <output aria-label="Step">{`${dialog.playing.step} / ${dialog.playing.steps}`}</output>
          </Field>
        </Block>
      </Dialog>
    );
  }
  return (
    <Dialog title="Animate Dimension" onClose={close} width={300} at={{ left: 12, top: 330 }} footer={<DialogButtons complete={chosen !== undefined} onOk={() => void app.sketchPlayAnimation(false)} onApply={() => void app.sketchPlayAnimation(true)} onCancel={close} />}>
      <Block title={t("Dimension")}>
        <Field label="Dimension">
          <Choice label="Dimension" value={String(dialog.dimension)} options={dimensions.map((dimension) => [String(dimension.id), label(dimension)])} onChange={(id) => app.sketchAnimationOptions({ dimension: Number(id) })} />
        </Field>
      </Block>
      <Block title="Limits">
        <Field label="Lower Limit">
          <NumberInput label="Lower Limit" unit={unit} value={dialog.lower} onChange={(lower) => app.sketchAnimationOptions({ lower })} />
        </Field>
        <Field label="Upper Limit">
          <NumberInput label="Upper Limit" unit={unit} value={dialog.upper} onChange={(upper) => app.sketchAnimationOptions({ upper })} />
        </Field>
        <Field label="Steps/Cycle">
          <NumberInput label="Steps/Cycle" unit="" value={dialog.steps} onChange={(steps) => app.sketchAnimationOptions({ steps })} />
        </Field>
      </Block>
      <Block title="Display">
        <Check label="Display Dimensions" checked={dialog.display} onChange={(display) => app.sketchAnimationOptions({ display })} />
      </Block>
    </Dialog>
  );
}

/** Edit Parameters: every driving dimension of the sketch with a number, its value typed or slid between half and twice it. */
export function SketchParametersDialog() {
  const session = useApp("sketch");
  const open = useApp("sketchParametersOpen");
  if (!session || !open) return null;
  return <SketchParameters session={session} />;
}

function SketchParameters({ session }: { session: SketchSession }) {
  const close = () => store.set({ sketchParametersOpen: false });
  const units = app.context().units;
  const dimensions = session.data.constraints.filter((constraint) => isDimension(constraint) && typeof constraint.value === "number");
  // A slider's range is set from the value it had when the dialog opened, so that sliding does not move it.
  const [opened] = useState(() => new Map(dimensions.map((dimension) => [dimension.id, isAngular(dimension.type) ? (dimension.value as number) : toUnits(dimension.value as number, units)])));
  const base = (id: number, shown: number) => opened.get(id) ?? shown;
  return (
    <Dialog title="Edit Parameters" onClose={close} width={320} at={{ left: 12, top: 330 }} footer={<CloseButton onClose={close} />}>
      <Block title="Dimensions">
        {dimensions.length === 0 && <p className="px-1.5 text-[13px] text-[var(--text-dim)]">{t("The sketch has no dimension with a value")}</p>}
        {dimensions.map((dimension) => {
          const value = dimension.value as number;
          const angular = isAngular(dimension.type);
          const shown = angular ? value : toUnits(value, units);
          const label = `${dimension.name ? `${dimension.name} = ` : ""}${formatDimension(dimension, value, "value", units)}`;
          return (
            <div key={dimension.id} className="flex items-center gap-1.5 px-1.5 text-[13px]">
              <span className="w-24 truncate">{label}</span>
              <input
                type="range"
                aria-label={`Slider of ${label}`}
                min={base(dimension.id, shown) / 2}
                max={base(dimension.id, shown) * 2}
                step={base(dimension.id, shown) / 100}
                value={shown}
                onChange={(event) => app.sketchSetDimension(dimension.id, event.target.value)}
                className="min-w-0 flex-1"
              />
              <input
                aria-label={`Value of ${label}`}
                defaultValue={String(Number(shown.toFixed(6)))}
                key={value}
                onKeyDown={(event) => event.key === "Enter" && app.sketchSetDimension(dimension.id, event.currentTarget.value)}
                className="w-16 rounded-[var(--radius-field)] border border-[var(--border)] bg-[var(--field)] px-1 text-right"
              />
              <span className="text-xs text-[var(--text-dim)]">{angular ? "°" : lengthLabel(units)}</span>
            </div>
          );
        })}
      </Block>
    </Dialog>
  );
}
