// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as sets from "../app/arrangements";
import { bodyLabel, featureLabel } from "../app/controller";
import { AUTOMATIC_SETS, automaticSetLock, MODEL_HOLDS_BODIES, modelHolds, referenceFeatures, type ArrangementsDialog, type ReferenceSetsDialog } from "../app/referenceSetsModel";
import { useApp } from "../app/store";
import type { ReferenceSetMembers } from "../engine/types";
import { Block, BUTTON_PRIMARY, BUTTON_SECONDARY, Check, Dialog, Field, INPUT, Problem } from "./Dialog";
import { t } from "../i18n/i18n";

const BUTTON = BUTTON_SECONDARY;
const ROW = "cursor-default px-1.5 py-0.5";

/** Reference Sets (Format menu): the sets of the displayed part, and what the one chosen holds. */
function ReferenceSets({ dialog }: { dialog: ReferenceSetsDialog }) {
  const busy = useApp("busy");
  const document = useApp("document");
  const assembly = useApp("assembly");
  const set = dialog.sets.find((each) => each.id === dialog.selected) ?? null;
  const automatic = typeof dialog.selected === "string" ? dialog.selected : null;
  const lock = automatic ? automaticSetLock(automatic) : "";
  const shownName = set?.name ?? AUTOMATIC_SETS.find((each) => each.kind === automatic)?.label ?? "";
  const features = referenceFeatures(document?.features ?? []);
  const toggleRow = (label: string, member: boolean, onChange: (on: boolean) => void, key: string, locked = "") => (
    <li key={key} className={`${ROW} flex items-center gap-1.5 ${locked ? "text-[var(--text-dim)]" : ""}`}>
      <input type="checkbox" aria-label={`${label} in the display set`} checked={member} disabled={busy || locked !== ""} onChange={(event) => onChange(event.target.checked)} />
      <span className="truncate">{label}</span>
    </li>
  );
  /** Whether the set chosen holds a member, and why it cannot be toggled when it cannot. */
  const holds = (kind: "bodies" | "features" | "components", member: string | number): { on: boolean; locked: string } => {
    if (automatic === "entire") return { on: true, locked: lock };
    if (automatic === "empty") return { on: false, locked: lock };
    if (automatic === "model") return kind === "features" ? { on: false, locked: MODEL_HOLDS_BODIES } : { on: modelHolds(dialog.model, kind, member), locked: "" };
    const list: readonly (string | number)[] = set ? set[kind] : [];
    return { on: list.includes(member), locked: "" };
  };
  const objectRow = (kind: "bodies" | "features" | "components", member: string | number, label: string) => {
    const { on, locked } = holds(kind, member);
    const members: ReferenceSetMembers = kind === "bodies" ? { bodies: [String(member)] } : kind === "features" ? { features: [Number(member)] } : { components: [Number(member)] };
    return toggleRow(label, on, (add) => sets.updateReferenceSet(add ? { add: members } : { remove: members }, `${shownName} updated`), `${kind}${member}`, locked);
  };
  return (
    <Dialog title="Display Sets" onClose={sets.closeSetsDialog} onSubmit={sets.closeSetsDialog} width={330} footer={<button type="button" className={BUTTON_PRIMARY} onClick={sets.closeSetsDialog}>{t("Close")}</button>}>
      <Block title="Work Part Display Set">
        <ul role="listbox" aria-label="Reference sets" className="mx-1.5 max-h-36 overflow-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] text-[13px]">
          {AUTOMATIC_SETS.map((each) => (
            <li
              key={each.kind}
              role="option"
              aria-selected={each.kind === dialog.selected}
              title={automaticSetLock(each.kind) || t("Model")}
              onClick={() => sets.selectReferenceSet(each.kind)}
              className={`${ROW} ${each.kind === dialog.selected ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"} ${each.kind === "model" ? "" : "text-[var(--text-dim)]"}`}
            >
              {t(each.label)}
            </li>
          ))}
          {dialog.sets.map((each) => (
            <li key={each.id} role="option" aria-selected={each.id === dialog.selected} onClick={() => sets.selectReferenceSet(each.id)} className={`${ROW} flex ${each.id === dialog.selected ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
              <span className="flex-1">{each.name}</span>
              {each.id === dialog.current && <span className="text-[11px] text-[var(--text-dim)]">{t("Current")}</span>}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-1 px-1.5">
          <button type="button" className={BUTTON} disabled={busy} onClick={sets.addReferenceSet} title={t("Add New Display Set")}>
            {t("Add New")}
          </button>
          <button type="button" className={BUTTON} disabled={busy || !set} title={automatic ? `${shownName} is a set every part has` : undefined} onClick={sets.setCurrentReferenceSet}>
            {t("Set as Current")}
          </button>
          <button type="button" className={BUTTON} disabled={busy || !set} title={automatic ? `${shownName} is a set every part has: it cannot be removed` : undefined} onClick={sets.removeReferenceSet}>
            {t("Remove")}
          </button>
        </div>
      </Block>
      <Block title="Settings">
        <Field label="Display Set Name">
          <input
            aria-label="Display Set Name"
            value={dialog.name}
            placeholder={set ? set.name : `REFERENCE_SET${dialog.sets.length + 1}`}
            onChange={(event) => sets.typeReferenceSetName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (set) sets.renameReferenceSet();
                else sets.addReferenceSet();
              }
              event.stopPropagation();
            }}
            onBlur={() => set && dialog.name.trim() && dialog.name.trim() !== set.name && sets.renameReferenceSet()}
            className={INPUT}
          />
        </Field>
        {set && (assembly?.components.length ?? 0) > 0 && <Check label="Automatically Add Components" checked={set.autoComponents} onChange={(autoComponents) => sets.updateReferenceSet({ autoComponents }, `New components ${autoComponents ? "join" : "no longer join"} ${set.name}`)} />}
      </Block>
      {(set || automatic) && (
        <Block title={t("Objects of {name}", { name: shownName })}>
          <div className="flex gap-1 px-1.5">
            <button type="button" className={BUTTON} disabled={busy || lock !== ""} onClick={() => sets.addSelectedObjects(false)} title={t("Add Selected Objects")}>
              {t("Add Selected")}
            </button>
            <button type="button" className={BUTTON} disabled={busy || lock !== ""} onClick={() => sets.addSelectedObjects(true)} title={t("Remove Selected Objects")}>
              {t("Remove Selected")}
            </button>
          </div>
          <ul aria-label="Objects of the display set" className="mx-1.5 max-h-40 overflow-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] text-[13px]">
            {(document?.bodies ?? []).map((body) => objectRow("bodies", body.name, bodyLabel(body.name)))}
            {features.map((feature) => objectRow("features", feature.id, featureLabel(feature)))}
            {(assembly?.components ?? []).map((component) => objectRow("components", component.id, component.name || component.partName))}
          </ul>
        </Block>
      )}
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** Arrangements: the arrangements of the displayed assembly, which is in use and which is the default. */
function Arrangements({ dialog }: { dialog: ArrangementsDialog }) {
  const busy = useApp("busy");
  const chosen = dialog.arrangements.find((each) => each.id === dialog.selected) ?? null;
  return (
    <Dialog title="Arrangements" onClose={sets.closeSetsDialog} onSubmit={sets.closeSetsDialog} width={330} footer={<button type="button" className={BUTTON_PRIMARY} onClick={sets.closeSetsDialog}>{t("Close")}</button>}>
      <div className="mx-1.5 my-1 rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] text-[13px]">
        <div className="grid grid-cols-[1fr_48px_48px] border-b border-[var(--border)] px-1.5 text-[11px] text-[var(--text-dim)]">
          <span>{t("Name")}</span>
          <span className="text-center">{t("Active")}</span>
          <span className="text-center">{t("Default")}</span>
        </div>
        <ul role="listbox" aria-label="Arrangements" className="max-h-40 overflow-auto">
          {dialog.arrangements.map((each) => (
            <li
              key={each.id}
              role="option"
              aria-selected={each.id === dialog.selected}
              onClick={() => sets.selectArrangement(each.id)}
              onDoubleClick={() => sets.switchArrangement(each.id)}
              className={`${ROW} grid grid-cols-[1fr_48px_48px] items-center ${each.id === dialog.selected ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}
            >
              {dialog.renaming === each.id ? (
                <input
                  autoFocus
                  aria-label="Arrangement name"
                  defaultValue={each.name}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") sets.renameArrangement(each.id, event.currentTarget.value);
                    if (event.key === "Escape") sets.renameArrangement(each.id, each.name);
                    event.stopPropagation();
                  }}
                  onBlur={(event) => sets.renameArrangement(each.id, event.currentTarget.value)}
                  className={INPUT}
                />
              ) : (
                <span className="truncate">{each.name}</span>
              )}
              <span className="text-center" aria-label={each.active ? "Active" : undefined}>{each.active ? "✓" : ""}</span>
              <span className="text-center" aria-label={each.default ? "Default" : undefined}>{each.default ? "✓" : ""}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-wrap gap-1 px-1.5 pb-1">
        <button type="button" className={BUTTON} disabled={busy} onClick={() => sets.newArrangement(false)} title={t("New Arrangement")}>
          {t("New")}
        </button>
        <button type="button" className={BUTTON} disabled={busy || !chosen} onClick={() => sets.newArrangement(true)}>
          {t("Copy")}
        </button>
        <button type="button" className={BUTTON} disabled={busy || !chosen || chosen.active || dialog.arrangements.length <= 1} onClick={sets.deleteArrangement}>
          {t("Delete")}
        </button>
        <button type="button" className={BUTTON} disabled={busy || !chosen} onClick={sets.startRenameArrangement}>
          {t("Rename")}
        </button>
        <button type="button" className={BUTTON} disabled={busy || !chosen || chosen.active} onClick={sets.applySelectedArrangement}>
          {t("Use")}
        </button>
        <button type="button" className={BUTTON} disabled={busy || !chosen || chosen.default} onClick={sets.setDefaultArrangement}>
          {t("Set as Default")}
        </button>
      </div>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** The arrangement in use, chosen from a list; absent while the part holds no component. */
export function ActiveArrangement() {
  useApp("assembly");
  const busy = useApp("busy");
  const state = sets.assemblySets();
  const list = state?.arrangements ?? [];
  if (!state || list.length === 0) return null;
  return (
    <label className="flex items-center gap-1 text-xs">
      <span className="text-[var(--text-dim)]">{t("Arrangement")}</span>
      <select aria-label="Active arrangement" value={state.activeArrangement ?? list[0]!.id} disabled={busy} onChange={(event) => sets.switchArrangement(Number(event.target.value))} className={`${INPUT} h-[21px] text-xs`}>
        {list.map((each) => (
          <option key={each.id} value={each.id}>
            {each.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SetsDialogs() {
  const dialog = useApp("setsDialog");
  if (dialog?.kind === "referenceSets") return <ReferenceSets dialog={dialog} />;
  if (dialog?.kind === "arrangements") return <Arrangements dialog={dialog} />;
  return null;
}
