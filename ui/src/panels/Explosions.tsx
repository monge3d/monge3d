// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { workPart } from "../app/assembly";
import { AXIS_CHOICES, type AxisChoice } from "../app/assemblyModel";
import * as explosions from "../app/explosions";
import { explosionDeleteProblem, NO_EXPLOSION, type ExplosionDialog } from "../app/explosionModel";
import { useApp } from "../app/store";
import { Block, Choice, Dialog, DialogButtons, Field, INPUT, NumberInput, Problem, SelectionStep } from "./Dialog";
import { t } from "../i18n/i18n";

const ROW = "cursor-default px-1.5 py-0.5";
const DIRECTIONS: [AxisChoice | "middle", string][] = [["middle", "Away from the Middle"], ...AXIS_CHOICES];

function NewExplosion({ dialog }: { dialog: Extract<ExplosionDialog, { kind: "newExplosion" }> }) {
  return (
    <Dialog title="New Explosion" onClose={explosions.closeExplosionDialog} onSubmit={explosions.newExplosionApply} width={300} footer={<DialogButtons complete={dialog.name.trim() !== ""} onOk={explosions.newExplosionApply} failed={Boolean(dialog.error)} onCancel={explosions.closeExplosionDialog} />}>
      <Block title="Explosion">
        <Field label="Name">
          <input aria-label="Explosion name" autoFocus value={dialog.name} onChange={(event) => explosions.updateExplosionDialog({ name: event.target.value })} onKeyDown={(event) => event.stopPropagation()} className={INPUT} />
        </Field>
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** The components selected in the graphics window or in the Assembly Navigator while the dialog is open. */
function SelectedComponents({ none }: { none: string }) {
  const selection = useApp("selection");
  const count = selection.filter((target) => target.kind === "component").length;
  return (
    <Block title="Components">
      <SelectionStep label="Select Components" count={count} required={false} active />
      {count === 0 && <p className="px-1.5 text-xs text-[var(--text-dim)]">{none}</p>}
    </Block>
  );
}

function AutoExplode({ dialog }: { dialog: Extract<ExplosionDialog, { kind: "autoExplode" }> }) {
  return (
    <Dialog title="Auto-explode Components" onClose={explosions.closeExplosionDialog} onSubmit={() => explosions.autoExplodeApply(true)} width={320} footer={<DialogButtons complete={dialog.distance.trim() !== ""} onOk={() => explosions.autoExplodeApply(true)} onApply={() => explosions.autoExplodeApply(false)} failed={Boolean(dialog.error)} onCancel={explosions.closeExplosionDialog} />}>
      <SelectedComponents none="None selected: all" />
      <Block title="Settings">
        <NumberInput label="Distance" value={dialog.distance} onChange={(distance) => explosions.updateExplosionDialog({ distance })} />
        <Choice label="Direction" value={dialog.direction} options={DIRECTIONS} onChange={(direction) => explosions.updateExplosionDialog({ direction })} />
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

function Unexplode({ dialog }: { dialog: Extract<ExplosionDialog, { kind: "unexplode" }> }) {
  const selection = useApp("selection");
  const complete = selection.some((target) => target.kind === "component");
  return (
    <Dialog title="Unexplode Component" onClose={explosions.closeExplosionDialog} onSubmit={() => explosions.unexplodeApply(true)} width={300} footer={<DialogButtons complete={complete} onOk={() => explosions.unexplodeApply(true)} onApply={() => explosions.unexplodeApply(false)} failed={Boolean(dialog.error)} onCancel={explosions.closeExplosionDialog} />}>
      <SelectedComponents none="Select Components" />
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

function DeleteExplosion({ dialog }: { dialog: Extract<ExplosionDialog, { kind: "deleteExplosion" }> }) {
  useApp("assembly");
  useApp("workViewExplosion");
  const list = explosions.explosionsOf();
  const shown = explosions.shownExplosion();
  const problem = explosionDeleteProblem(dialog.selected, shown);
  return (
    <Dialog title="Delete Explosion" onClose={explosions.closeExplosionDialog} onSubmit={explosions.deleteExplosionApply} width={300} footer={<DialogButtons complete={problem === ""} onOk={explosions.deleteExplosionApply} failed={Boolean(dialog.error)} onCancel={explosions.closeExplosionDialog} />}>
      <Block title="Explosions">
        <ul role="listbox" aria-label="Explosions" className="mx-1.5 max-h-40 overflow-auto rounded-[var(--radius-group)] border border-[var(--border)] bg-[var(--field)] text-[13px]">
          {list.map((each) => (
            <li key={each.id} role="option" aria-selected={each.id === dialog.selected} onClick={() => explosions.updateExplosionDialog({ selected: each.id })} className={`${ROW} flex ${each.id === dialog.selected ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}>
              <span className="flex-1 truncate">{each.name}</span>
              {each.id === shown && <span className="text-[11px] text-[var(--text-dim)]">{t("Shown")}</span>}
            </li>
          ))}
        </ul>
      </Block>
      {(dialog.error || (dialog.selected !== null && problem)) && <Problem text={dialog.error || problem} />}
    </Dialog>
  );
}

/** Work View Explosion: the explosion the graphics window shows, or the assembly as it is. */
export function WorkViewExplosion({ disabled }: { disabled: boolean }) {
  useApp("assembly");
  const working = workPart() !== null;
  useApp("workViewExplosion");
  const list = explosions.explosionsOf();
  const shown = explosions.shownExplosion();
  return (
    <select aria-label="Work View Explosion" title={shown === null ? t(NO_EXPLOSION) : list.find((each) => each.id === shown)?.name ?? t("Work View Explosion")} value={shown ?? ""} disabled={disabled || working || list.length === 0} onChange={(event) => explosions.chooseWorkViewExplosion(event.target.value === "" ? null : Number(event.target.value))} className={`${INPUT} h-[21px] w-40 max-w-full text-ellipsis text-xs disabled:opacity-40`}>
      <option value="">{t(NO_EXPLOSION)}</option>
      {list.map((each) => (
        <option key={each.id} value={each.id}>
          {each.name}
        </option>
      ))}
    </select>
  );
}

export function ExplosionDialogs() {
  const dialog = useApp("explosionDialog");
  if (dialog?.kind === "newExplosion") return <NewExplosion dialog={dialog} />;
  if (dialog?.kind === "autoExplode") return <AutoExplode dialog={dialog} />;
  if (dialog?.kind === "unexplode") return <Unexplode dialog={dialog} />;
  if (dialog?.kind === "deleteExplosion") return <DeleteExplosion dialog={dialog} />;
  return null;
}
