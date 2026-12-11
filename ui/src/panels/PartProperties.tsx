// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import { useState } from "react";
import { setPartAttributes } from "../app/classSelection";
import * as app from "../app/controller";
import { useApp } from "../app/store";
import { attributeRows, attributesChanged, attributesOf, type AttributeRow } from "../app/userAttributes";
import { AttributesEditor } from "./AttributesEditor";
import { Dialog, DialogButtons, Problem } from "./Dialog";

/** Displayed Part Properties: the attributes of the user of the part or the assembly shown. */
export function PartProperties() {
  const document = useApp("document");
  const busy = useApp("busy");
  const [rows, setRows] = useState<AttributeRow[]>(() => attributeRows(document?.userAttributes));
  const read = attributesOf(rows);
  const problem = "problem" in read ? read.problem : null;
  const apply = async (close: boolean) => {
    if (problem !== null) return;
    const done = !attributesChanged(rows, document?.userAttributes) || (await setPartAttributes("attributes" in read ? read.attributes : {}));
    if (done && close) app.closePanel();
  };
  return (
    <Dialog
      title="Displayed Part Properties"
      width={360}
      onClose={app.closePanel}
      onSubmit={() => void apply(true)}
      footer={<DialogButtons complete={problem === null && !busy} onOk={() => void apply(true)} onApply={() => void apply(false)} onCancel={app.closePanel} />}
    >
      <div role="tablist" aria-label="Displayed Part Properties tabs" className="flex gap-0.5 border-b border-[var(--border)] px-1">
        <button type="button" role="tab" aria-selected className="rounded-t-[var(--radius-button)] bg-[var(--active)] px-2 py-0.5 text-[13px] font-medium">
          {t("Attributes")}
        </button>
      </div>
      <AttributesEditor rows={rows} onChange={setRows} />
      {problem !== null && <Problem text={problem} />}
    </Dialog>
  );
}
