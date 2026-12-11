// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";

import * as assembly from "../app/assembly";
import { editFeature, featureLabel, requestDelete } from "../app/controller";
import { store, useApp, type MenuItem } from "../app/store";
import { isPromotion } from "../commands/assemblyFeatures";
import type { Feature } from "../engine/types";
import { Icon } from "./icons";
import { t } from "../i18n/i18n";

const isAssemblyFeature = (feature: Feature): boolean => isPromotion(feature) || (feature.type as string) === "assemblyCut";

/** Edit and Delete act on the assembly's own history, which is reached while the assembly is the work part. */
function whileAssemblyIsWork(action: () => void): void {
  if (assembly.workPart()) return store.set({ status: "Make the assembly the work part again to edit or delete its promoted bodies and cuts" });
  action();
}

function menuOf(id: number): MenuItem[] {
  return [
    { label: "Edit Parameters", primary: true, action: () => whileAssemblyIsWork(() => editFeature(id)) },
    { label: "Delete", icon: "delete", action: () => whileAssemblyIsWork(() => requestDelete([id])) },
  ];
}

/** The promoted bodies and assembly cuts of the displayed assembly, in the Assembly Navigator. */
export function AssemblyFeaturesFolder() {
  const document = useApp("document");
  const command = useApp("command");
  const [open, setOpen] = useState(true);
  const list = (document?.features ?? []).filter(isAssemblyFeature);
  if (list.length === 0) return null;
  const editing = command && "editing" in command ? command.editing : null;
  return (
    <div className="flex max-h-[30%] shrink-0 flex-col border-t border-[var(--border)]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1 px-2 py-0.5 text-left text-[13px] font-medium hover:bg-[var(--hover)]">
        <span className="w-3 text-[10px]">{open ? "▾" : "▸"}</span>
        <Icon name="subtract" size={13} />
        {t("Assembly Features")}
      </button>
      {open && (
        <ul role="tree" aria-label="Assembly Features" className="min-h-0 overflow-auto pb-0.5 text-[13px]">
          {list.map((feature) => (
            <li
              key={feature.id}
              role="treeitem"
              aria-selected={editing === feature.id}
              data-feature-id={feature.id}
              title={feature.error || t("Double-click to edit")}
              onDoubleClick={() => whileAssemblyIsWork(() => editFeature(feature.id))}
              onContextMenu={(event) => {
                event.preventDefault();
                const main = window.document.querySelector("main")!.getBoundingClientRect();
                store.set({ menu: { x: event.clientX - main.left, y: event.clientY - main.top, items: menuOf(feature.id) } });
              }}
              className={`flex items-center gap-1.5 py-px pr-2 pl-[22px] ${editing === feature.id ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"} ${feature.error ? "text-[var(--error)]" : ""}`}
            >
              <Icon name={isPromotion(feature) ? "waveLink" : "subtract"} size={13} />
              <span className="truncate">{featureLabel(feature)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
