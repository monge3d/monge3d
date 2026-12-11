// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect } from "react";

import type { DrawingState } from "../engine/types";
import { Block, Dialog, DialogButtons, Problem, SelectionStep } from "../panels/Dialog";
import { closeCommand } from "./drawing";
import { keepSlot, pickLabel, reassociateTitle, selectSlot, type ReassociateCommand } from "./reassociate";
import { applyReassociate, setReassociate } from "./reassociateCommands";
import { t } from "../i18n/i18n";

const BLOCK_TITLES = { references: "References", leaders: "Leaders", boundary: "Boundary" } as const;

/** References group of the edit of a retained item: each entry kept until a new object is selected for it on a view. */
export function ReassociateDialog({ command, drawing }: { command: ReassociateCommand; drawing: DrawingState }) {
  const gone = command.target === "dimension" ? !drawing.dimensions?.some((each) => each.id === command.id) : !drawing.annotations?.some((each) => each.id === command.id);
  // Undo can take the item away while the dialog is open.
  useEffect(() => {
    if (gone) closeCommand();
  }, [gone]);
  if (gone) return null;
  const apply = () => applyReassociate(command);
  const viewName = (id: number) => drawing.views.find((each) => each.id === id)?.name ?? "";
  return (
    <Dialog title={reassociateTitle(command)} onClose={closeCommand} onSubmit={apply} footer={<DialogButtons complete onOk={apply} onCancel={closeCommand} />}>
      <Block title={BLOCK_TITLES[command.mode]}>
        <div role="list" aria-label="Reassociate entries">
          {command.slots.map((slot, index) => {
            const pick = command.picks[index] ?? null;
            return (
              <div key={index} role="listitem" data-slot={index} data-picked={pick ? "" : undefined} className="flex items-center gap-1" title={slot.locked}>
                <div className="min-w-0 flex-1">
                  <SelectionStep label={`${slot.label}: ${slot.locked ? `${slot.locked}, kept` : pickLabel(pick, viewName)}`} done={pick !== null} required={false} active={index === command.active} onActivate={() => setReassociate(selectSlot(command, index))} />
                </div>
                {pick && (
                  <button type="button" onClick={() => setReassociate(keepSlot(command, index))} className="rounded-[var(--radius-button)] border border-[var(--border)] px-1.5 text-[12px] hover:bg-[var(--hover)]">
                    {t("Keep")}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <p className="px-1.5 pt-1 text-[12px] text-[var(--text-dim)]">
          {command.mode === "boundary" ? t("Specify Point") : t("Select an entry, then Select Object")}
        </p>
      </Block>
      {command.error && <Problem text={command.error} />}
    </Dialog>
  );
}
