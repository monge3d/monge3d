// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId } from "react";

import * as options from "../app/loadOptions";
import type { LoadAs, LoadScope, PartVersions } from "../app/loadOptionsModel";
import { desktop } from "../desktop";
import { Block, BUTTON_TEXT, Dialog, DialogButtons, INPUT } from "./Dialog";
import { t } from "../i18n/i18n";

const PART_VERSIONS: [PartVersions, string][] = [
  ["asSaved", "As Saved"],
  ["fromFolder", "From Folder"],
  ["fromSearchFolders", "From Search Folders"],
];
const SCOPES: [LoadScope, string][] = [
  ["all", "All Components"],
  ["structure", "Structure Only"],
];
const LOADS: [LoadAs, string][] = [
  ["automatic", "Automatic"],
  ["exact", "Fully Load"],
  ["partial", "Partially Load"],
  ["lightweight", "Minimally Load - Lightweight"],
];

function Choice<T extends string>({ label, value, choices, onChange }: { label: string; value: T; choices: [T, string][]; onChange(value: T): void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2 py-0.5">
      <label htmlFor={id} className="w-24 shrink-0 text-[13px]">
        {t(label)}
      </label>
      <select id={id} className={`${INPUT} min-w-0 flex-1`} value={value} onChange={(event) => onChange(event.target.value as T)}>
        {choices.map(([choice, text]) => (
          <option key={choice} value={choice}>
            {t(text)}
          </option>
        ))}
      </select>
    </div>
  );
}

const NOTE = "pt-1 text-[12px] text-[var(--muted)]";

/** Assembly Load Options: how the next files open. Part Versions only where parts are files of a work folder. */
export function LoadOptionsDialog() {
  const { draft, note } = options.useLoadOptions();
  if (!draft) return null;
  const footer = (
    <div className="flex justify-end gap-1.5">
      <DialogButtons complete onOk={() => options.applyLoadOptions(true)} onApply={() => options.applyLoadOptions(false)} onCancel={options.closeLoadOptions} />
    </div>
  );
  return (
    <Dialog title="Assembly Load Options" onClose={options.closeLoadOptions} width={400} footer={footer}>
      {desktop && (
        <Block title="Part Versions">
          <Choice label="Load" value={draft.partVersions} choices={PART_VERSIONS} onChange={(partVersions) => options.changeLoadOptions({ partVersions })} />
        </Block>
      )}
      <Block title="Scope">
        <Choice label="Load" value={draft.scope} choices={SCOPES} onChange={(scope) => options.changeLoadOptions({ scope })} />
        <Choice label="Load as" value={draft.load} choices={LOADS} onChange={(load) => options.changeLoadOptions({ load })} />
      </Block>
      <Block title="Load Behavior">
        <label className="flex items-center gap-1.5 py-0.5 text-[13px]">
          <input type="checkbox" checked={draft.cancelOnFailure} onChange={(event) => options.changeLoadOptions({ cancelOnFailure: event.target.checked })} />
          {t("Cancel Load on Failure")}
        </label>
      </Block>
      <Block title="Saved Load Options">
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={BUTTON_TEXT} onClick={options.saveLoadOptionsAsDefault}>
            {t("Save as Default")}
          </button>
          <button type="button" className={BUTTON_TEXT} onClick={options.restoreDefaultLoadOptions}>
            {t("Restore Default")}
          </button>
          <button type="button" className={BUTTON_TEXT} onClick={options.saveLoadOptionsToFile}>
            {t("Save to File")}
          </button>
          <label className={`${BUTTON_TEXT} cursor-pointer`}>
            {t("Load from File")}
            <input
              type="file"
              accept=".json,application/json"
              aria-label="Load from File"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void options.loadLoadOptionsFromFile(file);
              }}
            />
          </label>
        </div>
        {note && (
          <p role="status" className={NOTE}>
            {note}
          </p>
        )}
      </Block>
    </Dialog>
  );
}
