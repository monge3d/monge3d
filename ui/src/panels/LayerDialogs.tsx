// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";

import * as app from "../app/controller";
import { useApp } from "../app/store";
import { layerRows, parseLayer, SHOW_HIDE_LABELS, SHOW_HIDE_TYPES, type LayerState, type ShowHideType } from "../app/visibility";
import type { LayerDefaults } from "../engine/types";
import { Block, Check, Choice, CloseButton, Dialog, DialogButtons, Field, INPUT, SelectionStep } from "./Dialog";
import { Icon } from "./icons";
import { t } from "../i18n/i18n";

const STATES: [LayerState, string][] = [["work", "Work"], ["selectable", "Selectable"], ["visibleOnly", "Visible Only"], ["invisible", "Invisible"]];
const CELL = "border-b border-[var(--border)] px-1.5 py-px text-left";
const KINDS: [keyof Omit<LayerDefaults, "enabled">, string][] = [["solid", "Solids"], ["sketch", "Sketches"], ["curve", "Curves"], ["datum", "Datums"]];

/** A layer number edited in place, taken on Enter or when the field is left. */
function LayerField({ label, value, disabled, onCommit }: { label: string; value: number; disabled?: boolean; onCommit(layer: number): void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    const layer = parseLayer(text ?? "");
    if (layer !== null && layer !== value) onCommit(layer);
    setText(null);
  };
  return (
    <input
      aria-label={label}
      disabled={disabled}
      value={text ?? String(value)}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
      }}
      className={`${INPUT} w-14 text-right ${text !== null && parseLayer(text) === null ? "border-[var(--error)]" : ""}`}
    />
  );
}

/** Layer Settings (Ctrl+L): the work layer, the status of each layer and the layers new features go on. */
function LayerSettings() {
  const document = useApp("document");
  const [all, setAll] = useState(false);
  const settings = document?.layers;
  const rows = layerRows(settings, document?.features ?? [], document?.bodies ?? [], all);
  const work = settings?.work ?? 1;
  const defaults = settings?.defaults;
  const setState = (layer: number, state: LayerState) => void (state === "work" ? app.setWorkLayer(layer) : app.setLayerStatus([layer], state));
  return (
    <Dialog title="Layer Settings" width={340} onClose={app.closePanel} footer={<CloseButton onClose={app.closePanel} />}>
      <Block title="Work Layer">
        <Field label="Work Layer">
          <LayerField label="Work Layer" value={work} disabled={!settings} onCommit={(layer) => void app.setWorkLayer(layer)} />
        </Field>
      </Block>
      <Block title="Layer">
        <Field label="Show">
          <Choice<"used" | "all"> label="Show" value={all ? "all" : "used"} options={[["used", "Layers with Objects"], ["all", "All Layers"]]} onChange={(value) => setAll(value === "all")} />
        </Field>
        <div className="max-h-64 overflow-y-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--panel)]">
          <table aria-label="Layers" className="w-full table-fixed text-[13px]">
            <thead className="sticky top-0 bg-[var(--chrome-strong)]">
              <tr>
                <th className={`${CELL} w-14 font-medium`}>{t("Layer")}</th>
                <th className={`${CELL} font-medium`}>{t("Status")}</th>
                <th className={`${CELL} w-20 font-medium`}>{t("Objects")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.layer} data-layer={row.layer} className={row.state === "work" ? "font-semibold" : ""}>
                  <td className={CELL}>{row.layer}</td>
                  <td className={CELL}>
                    <Choice<LayerState> label={`Status of layer ${row.layer}`} value={row.state} disabled={!settings || row.state === "work"} options={row.state === "work" ? STATES.slice(0, 1) : STATES} onChange={(state) => setState(row.layer, state)} />
                  </td>
                  <td className={CELL} aria-label={`Objects on layer ${row.layer}`}>
                    {row.count || ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Block>
      <Block title="Layers by Type">
        <Check label="New Features on the Layer of Their Type" checked={defaults?.enabled ?? false} onChange={(enabled) => void app.setLayerDefaults({ enabled })} />
        {KINDS.map(([kind, label]) => (
          <Field key={kind} label={label}>
            <LayerField label={`Layer of ${label}`} value={defaults?.[kind] ?? 1} disabled={!defaults?.enabled} onCommit={(layer) => void app.setLayerDefaults({ [kind]: layer })} />
          </Field>
        ))}
      </Block>
    </Dialog>
  );
}

/** Move to Layer: the features and bodies selected go to the destination layer. */
function MoveToLayer() {
  useApp("selection");
  const document = useApp("document");
  const objects = app.layerObjects();
  const count = objects.features.length + objects.bodies.length;
  const [text, setText] = useState(String(document?.layers?.work ?? 1));
  const layer = parseLayer(text);
  const rows = layerRows(document?.layers, document?.features ?? [], document?.bodies ?? []);
  const apply = () => (layer !== null ? app.moveToLayer(layer) : Promise.resolve(false));
  const ok = () => void apply().then((moved) => moved && app.closePanel());
  return (
    <Dialog title="Move to Layer" width={300} onClose={app.closePanel} onSubmit={ok} footer={<DialogButtons complete={layer !== null && count > 0} onOk={ok} onApply={() => void apply()} onCancel={app.closePanel} />}>
      <Block title="Objects">
        <SelectionStep label="Select Objects" count={count} active />
        {count === 0 && <p className="px-1.5 text-xs text-[var(--text-dim)]">{t("Select Objects")}</p>}
        {objects.features.map((id) => (
          <p key={`f${id}`} className="truncate px-1.5 text-xs">
            {app.featureLabel(id)}
          </p>
        ))}
        {objects.bodies.map((name) => (
          <p key={name} className="truncate px-1.5 text-xs">
            {app.bodyLabel(name)}
          </p>
        ))}
      </Block>
      <Block title="Destination Layer">
        <Field label="Destination Layer">
          <input aria-label="Destination Layer" autoFocus value={text} onChange={(event) => setText(event.target.value)} className={`${INPUT} w-14 text-right ${layer === null ? "border-[var(--error)]" : ""}`} />
        </Field>
        <ul aria-label="Layers with objects" className="mx-1.5 max-h-32 overflow-y-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--panel)] text-[13px]">
          {rows.map((row) => (
            <li key={row.layer}>
              <button type="button" onClick={() => setText(String(row.layer))} className={`w-full px-1.5 text-left hover:bg-[var(--hover)] ${row.layer === layer ? "bg-[var(--hover)]" : ""}`}>
                {row.layer} {STATES.find(([state]) => state === row.state)?.[1]} ({row.count})
              </button>
            </li>
          ))}
        </ul>
      </Block>
      <button type="submit" hidden />
    </Dialog>
  );
}

/** Show and Hide (Ctrl+W): every object of a type shown (+) or hidden (-) at once. */
function ShowHide() {
  useApp("bodyDisplay");
  useApp("document");
  useApp("datumsVisible");
  const line = (type: ShowHideType | "all", label: string) => {
    const { total, hidden } = app.showHideCount(type);
    return (
      <li key={type} data-type={type} className={`flex items-center justify-between gap-2 px-1.5 text-[13px] ${total === 0 ? "text-[var(--text-dim)]" : ""} ${type === "all" ? "border-b border-[var(--border)] font-medium" : ""}`}>
        <span>{t(label)}</span>
        <span className="flex items-center gap-1">
          <span className="w-12 text-right text-xs text-[var(--text-dim)]" aria-label={`Shown ${label}`}>
            {total > 0 ? `${total - hidden}/${total}` : ""}
          </span>
          <button type="button" aria-label={`Show ${label}`} title={t("Show")} disabled={hidden === 0} onClick={() => app.setTypeHidden(type, false)} className="rounded-[var(--radius-button)] px-1 enabled:hover:bg-[var(--hover)] disabled:opacity-40">
            <Icon name="show" size={13} />
          </button>
          <button type="button" aria-label={`Hide ${label}`} title={t("Hide")} disabled={total === hidden} onClick={() => app.setTypeHidden(type, true)} className="rounded-[var(--radius-button)] px-1 enabled:hover:bg-[var(--hover)] disabled:opacity-40">
            <Icon name="suppress" size={13} />
          </button>
        </span>
      </li>
    );
  };
  return (
    <Dialog title="Show and Hide" width={280} onClose={app.closePanel} footer={<CloseButton onClose={app.closePanel} />}>
      <Block title="Type">
        <ul aria-label="By type">
          {line("all", "All")}
          {SHOW_HIDE_TYPES.map((type) => line(type, SHOW_HIDE_LABELS[type]))}
        </ul>
      </Block>
    </Dialog>
  );
}

export function LayerPanels({ panel }: { panel: string | null }) {
  if (panel === "layerSettings") return <LayerSettings />;
  if (panel === "moveToLayer") return <MoveToLayer />;
  if (panel === "showHide") return <ShowHide />;
  return null;
}
