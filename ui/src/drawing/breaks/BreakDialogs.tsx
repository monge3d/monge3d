// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DrawingRendering, DrawingView, InheritPmi, ShadingTolerance, ViewReference } from "../../engine/types";
import { Block, Check, Choice, CloseButton, Dialog, DialogButtons, Field, NumberInput, Problem, SelectionStep } from "../../panels/Dialog";
import { includesPath, togglePath, type AssemblyPicking } from "../viewAssembly";
import { closeCommand } from "../drawing";
import {
  applyBreakOut,
  applyViewSettings,
  closeBoundary,
  inheritsPmi,
  showsAssembly,
  updateBreakOut,
  updateViewBreak,
  updateViewSettings,
  type BreakCommand,
  type BreakOutCommand,
  type ViewBreakCommand,
  type ViewSettingsDialog,
} from "./commands";
import { t } from "../../i18n/i18n";

const REFERENCES: [ViewReference, string][] = [
  ["sheetAndZone", "Sheet and Zone"],
  ["sheet", "Sheet"],
  ["zone", "Zone"],
  ["none", "None"],
];

/**
 * A list of the components under the view, each checked when in `list`; picked by its box, by a curve
 * of the view or by a row of the Assembly Navigator while its step is active.
 */
function ComponentList({ dialog, list, label }: { dialog: ViewSettingsDialog; list: "hidden" | "nonSectioned"; label: string }) {
  const chosen = dialog.assembly[list];
  const picking: AssemblyPicking = list;
  return (
    <SelectionStep
      label={`Select ${label}`}
      count={chosen.length}
      required={false}
      active={dialog.picking === picking}
      onActivate={() => updateViewSettings({ picking: dialog.picking === picking ? null : picking })}
    >
      <ul aria-label={label} className="max-h-32 overflow-y-auto">
        {dialog.components?.components.map((one) => (
          <li key={one.path.join("/")} style={{ paddingLeft: `${(one.depth - 1) * 12}px` }}>
            <Check
              label={list === "nonSectioned" && one.nonSectionedByDefault ? `${one.name} (${t("Non-Sectioned")})` : one.name}
              checked={includesPath(chosen, one.path)}
              onChange={() => updateViewSettings({ assembly: { ...dialog.assembly, [list]: togglePath(chosen, one.path) } })}
            />
          </li>
        ))}
      </ul>
    </SelectionStep>
  );
}

/** Exploded view, arrangement, hidden and non-sectioned components of a view of an assembly. */
function AssemblyBlock({ dialog }: { dialog: ViewSettingsDialog }) {
  const components = dialog.components;
  if (!components || !showsAssembly(dialog)) return null;
  const explosions: [string, string][] = [["", "None"], ...components.explosions.map((one): [string, string] => [String(one.id), one.name])];
  const arrangements: [string, string][] = [["", "Used Arrangement"], ...components.arrangements.map((one): [string, string] => [String(one.id), one.default ? `${one.name} (Default)` : one.name])];
  return (
    <Block title="Assembly">
      <Field label="Exploded View">
        <Choice
          label="Exploded View"
          value={dialog.assembly.explosion === null ? "" : String(dialog.assembly.explosion)}
          options={explosions}
          onChange={(value) => updateViewSettings({ assembly: { ...dialog.assembly, explosion: value === "" ? null : Number(value) } })}
        />
      </Field>
      {components.arrangements.length > 1 && (
        <Field label="Arrangement">
          <Choice
            label="Arrangement"
            value={dialog.assembly.arrangement === null ? "" : String(dialog.assembly.arrangement)}
            options={arrangements}
            onChange={(value) => updateViewSettings({ assembly: { ...dialog.assembly, arrangement: value === "" ? null : Number(value) } })}
          />
        </Field>
      )}
      <ComponentList dialog={dialog} list="hidden" label="Hidden Components" />
      {dialog.type === "section" && <ComponentList dialog={dialog} list="nonSectioned" label="Non-Sectioned" />}
    </Block>
  );
}

/** View style Settings: hidden lines, smooth edges, view and scale labels; a detail view has only its label's Reference to Show. */
function ViewSettingsView({ dialog, views }: { dialog: ViewSettingsDialog; views: DrawingView[] }) {
  const view = views.find((one) => one.id === dialog.view);
  const reference = (
    <Choice
      label="Reference to Show"
      value={dialog.reference}
      options={REFERENCES}
      onChange={(value) => updateViewSettings({ reference: value as ViewReference })}
    />
  );
  if (dialog.type === "detail") {
    return (
      <Dialog
        title={`Settings: ${view?.name ?? "view"}`}
        onClose={closeCommand}
        onSubmit={() => applyViewSettings(dialog, true)}
        footer={<DialogButtons complete onOk={() => applyViewSettings(dialog, true)} onApply={() => applyViewSettings(dialog, false)} failed={Boolean(dialog.error)} onCancel={closeCommand} />}
      >
        <Block title="Label">{reference}</Block>
        {dialog.error && <Problem text={dialog.error} />}
      </Dialog>
    );
  }
  return (
    <Dialog
      title={`Settings: ${view?.name ?? "view"}`}
      onClose={closeCommand}
      onSubmit={() => applyViewSettings(dialog, true)}
      footer={<DialogButtons complete onOk={() => applyViewSettings(dialog, true)} onApply={() => applyViewSettings(dialog, false)} failed={Boolean(dialog.error)} onCancel={closeCommand} />}
    >
      <Block title="Hidden Lines">
        <Choice
          label="Hidden Lines"
          value={dialog.hidden ? "dashed" : "invisible"}
          options={[
            ["invisible", "Invisible"],
            ["dashed", "Dashed"],
          ]}
          onChange={(value) => updateViewSettings({ hidden: value === "dashed" })}
        />
      </Block>
      <Block title="Smooth Edges">
        <Check label="Show Smooth Edges" checked={dialog.smooth} onChange={(smooth) => updateViewSettings({ smooth })} />
      </Block>
      <Block title="Shading">
        <Choice
          label="Rendering Style"
          value={dialog.rendering}
          options={[
            ["wireframe", "Wireframe"],
            ["shaded", "Fully Shaded"],
          ]}
          onChange={(value) => updateViewSettings({ rendering: value as DrawingRendering })}
        />
        {dialog.rendering === "shaded" && (
          <>
            <Field label="Visible Wire Color">
              <input aria-label="Visible Wire Color" type="color" value={dialog.wireColor} onChange={(event) => updateViewSettings({ wireColor: event.target.value })} className="h-6 w-10" />
            </Field>
            <Choice
              label="Shading Tolerance"
              value={dialog.shadingTolerance}
              options={[
                ["coarse", "Coarse"],
                ["standard", "Standard"],
                ["fine", "Fine"],
              ]}
              onChange={(value) => updateViewSettings({ shadingTolerance: value as ShadingTolerance })}
            />
          </>
        )}
      </Block>
      <Block title="Label">
        <Check label="Show View Label" checked={dialog.label} onChange={(label) => updateViewSettings({ label })} />
        <Check label="Show Scale Label" checked={dialog.scaleLabel} onChange={(scaleLabel) => updateViewSettings({ scaleLabel })} />
        {dialog.type === "section" && reference}
      </Block>
      {inheritsPmi(dialog.type) && (
        <Block title="PMI">
          <Choice
            label="Inherit PMI"
            value={dialog.pmi}
            options={[
              ["none", "None"],
              ["modelView", "From Model View"],
              ["parallel", "All Parallel to View"],
            ]}
            onChange={(value) => updateViewSettings({ pmi: value as InheritPmi })}
          />
        </Block>
      )}
      <AssemblyBlock dialog={dialog} />
      <Block title="General">
        <Check label="Automatic Update" checked={dialog.autoUpdate} onChange={(autoUpdate) => updateViewSettings({ autoUpdate })} />
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

function BreakOutView({ command, views }: { command: BreakOutCommand; views: DrawingView[] }) {
  const view = views.find((one) => one.id === command.view);
  const complete = command.closed && command.depth !== null;
  const boundary = command.view === null ? t("Select a view first") : command.sketch ? `Sketch curves (${command.sketch.length})` : command.closed ? `Closed, ${command.points.length} points` : command.points.length === 0 ? "Click on the view" : `${command.points.length} points`;
  const depth = command.depth === null ? (command.closed ? "Pick an arc centre or an end of an edge" : "After the boundary") : typeof command.depth === "number" ? `${command.depth} mm` : `${command.depth.point === "center" ? "Arc centre" : "Edge end"}`;
  return (
    <Dialog
      title="Break-Out Section"
      onClose={closeCommand}
      onSubmit={() => applyBreakOut(command, true)}
      footer={<DialogButtons complete={complete} onOk={() => applyBreakOut(command, true)} onApply={() => applyBreakOut(command, false)} failed={Boolean(command.error)} onCancel={closeCommand} />}
    >
      <Block title="View">
        <Field label="Select View">
          <span data-breakout-view className="text-[13px]">{view ? view.name : t("Click a base or projected view")}</span>
        </Field>
      </Block>
      <Block title="Boundary">
        {!command.sketch && (
          <Choice
            label="Curve"
            value={command.spline ? "spline" : "polyline"}
            options={[
              ["spline", "Spline"],
              ["polyline", "Polyline"],
            ]}
            onChange={(value) => updateBreakOut({ spline: value === "spline" })}
          />
        )}
        <Field label="Points">
          <span data-breakout-boundary className="text-[13px]">{boundary}</span>
        </Field>
        <div className="flex gap-1 px-1.5">
          {!command.closed && command.points.length >= 3 && (
            <button type="button" className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[12px] hover:bg-[var(--hover)]" onClick={closeBoundary}>
              {t("Close Boundary")}
            </button>
          )}
          {command.points.length > 0 && (
            <button type="button" className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[12px] hover:bg-[var(--hover)]" onClick={() => updateBreakOut({ points: [], closed: false, sketch: null, depth: null, depthAt: null })}>
              {t("Draw Again")}
            </button>
          )}
        </div>
      </Block>
      <Block title="Base Point">
        <Field label="Depth">
          <span data-breakout-depth className="text-[13px]">{depth}</span>
        </Field>
        <Check label="Reverse Direction" checked={command.reversed} onChange={(reversed) => updateBreakOut({ reversed })} />
      </Block>
      {command.error && <Problem text={command.error} />}
    </Dialog>
  );
}

function ViewBreakView({ command, views }: { command: ViewBreakCommand; views: DrawingView[] }) {
  const view = views.find((one) => one.id === command.view);
  return (
    <Dialog title="View Break" onClose={closeCommand} footer={<CloseButton onClose={closeCommand} />}>
      <Block title="View">
        <Field label="Select View">
          <span data-break-view className="text-[13px]">{view ? view.name : t("Click a base, projected or section view")}</span>
        </Field>
      </Block>
      <Block title="Break">
        <Choice label="Type" value="regular" options={[["regular", "Regular"]]} onChange={() => {}} disabled />
        <Choice
          label="Direction"
          value={command.direction}
          options={[
            ["horizontal", "Horizontal"],
            ["vertical", "Vertical"],
          ]}
          onChange={(direction) => updateViewBreak({ direction, first: null })}
        />
        <Field label="Break Lines">
          <span data-break-step className="text-[13px]">{command.view === null ? t("Select a view first") : command.first ? t("Click the second line") : t("Click the first line")}</span>
        </Field>
      </Block>
      <Block title="Settings">
        <Choice
          label="Style"
          value={command.style}
          options={[
            ["zigzag", "Simple, with a zigzag"],
            ["freehand", "Freehand"],
          ]}
          onChange={(style) => updateViewBreak({ style })}
        />
        <Field label="Gap">
          <NumberInput label="Gap" value={command.gap} onChange={(gap) => updateViewBreak({ gap })} />
        </Field>
      </Block>
      {command.error && <Problem text={command.error} />}
    </Dialog>
  );
}

export function BreakDialog({ command, views }: { command: BreakCommand; views: DrawingView[] }) {
  if (command.kind === "viewSettings") return <ViewSettingsView dialog={command} views={views} />;
  if (command.kind === "breakOut") return <BreakOutView command={command} views={views} />;
  return <ViewBreakView command={command} views={views} />;
}
