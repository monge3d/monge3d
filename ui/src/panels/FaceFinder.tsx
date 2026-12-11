// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";
import * as app from "../app/controller";
import { useApp } from "../app/store";
import { enabledRelations, FINDER_REFERENCE, FINDER_USE, foundFaces, referenceFrame, REFERENCES, relationKey, relationsOf, tabsOf, switchLabel, type FinderGroup } from "../commands/faceFinder";
import type { CommandState, Row } from "../commands/model";
import { Check, Choice, Field } from "./Dialog";

type FinderRow = Extract<Row, { row: "faceFinder" }>;

export function FaceFinder({ row, command }: { row: FinderRow; command: CommandState }) {
  const { variant } = row;
  const values = command.values;
  const on = values[FINDER_USE] === "true";
  const tabs = tabsOf(variant);
  const [tab, setTab] = useState(tabs[0]!);
  const [answered, setGroups] = useState<FinderGroup[]>([]);
  const [hovered, setHovered] = useState<number[]>([]);
  // Read so that the faces are found again in the part as it now is.
  const document = useApp("document");
  const picked = (command.picks[row.faces] ?? []).flatMap((pick) => (pick.kind === "face" && pick.id > 0 ? [pick.id] : []));
  const reference = variant === "clone" ? undefined : referenceFrame(values, app.context().wcs);
  const asked = JSON.stringify([picked, reference, command.editing]);
  const enabled = enabledRelations(values, variant);
  const check = (key: string, label: string) => <Check key={key} label={label} checked={values[key] === "true"} onChange={(checked) => app.setValue(key, checked ? "true" : "")} />;

  const asking = on && picked.length > 0;
  const groups = asking ? answered : [];
  useEffect(() => {
    if (!asking) return;
    let live = true;
    app
      .findRelated(picked, reference)
      .then((found) => live && setGroups(found))
      .catch(() => live && setGroups([]));
    return () => {
      live = false;
    };
    // `asked` holds what the query depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, asking, document]);

  const found = foundFaces(groups, enabled, picked);
  const shown = JSON.stringify([found, hovered]);
  useEffect(() => {
    app.showFoundFaces(found.length > 0 || hovered.length > 0 ? { found, hovered } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  useEffect(() => () => app.showFoundFaces(null), []);

  const results = relationsOf(variant).flatMap(([relation, label]) => {
    const ids = groups.find((group) => group.relation === relation)?.ids.filter((id) => !picked.includes(id)) ?? [];
    return ids.length > 0 ? [{ relation, label, ids }] : [];
  });

  return (
    <div className="flex flex-col gap-1" data-testid="face-finder">
      {variant !== "results" && check(FINDER_USE, switchLabel(variant))}
      {(on || variant === "results") && (
        <>
          {tabs.length > 1 && (
            <div role="tablist" className="mx-1.5 flex gap-1 border-b border-[var(--border)] text-[13px]">
              {tabs.map((name) => (
                <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)} className={`px-1.5 py-0.5 ${tab === name ? "border-b-2 border-[var(--copper)] text-[var(--text)]" : "text-[var(--muted)] hover:text-[var(--text)]"}`}>
                  {name}
                </button>
              ))}
            </div>
          )}
          {(tab === "Found" || tab === "Results") && on && (
            <ul aria-label={tab} className="mx-1.5 min-h-6 rounded-[var(--radius-group)] border border-[var(--border)]">
              {results.map(({ relation, label, ids }) => (
                <li key={relation} onMouseEnter={() => setHovered(ids)} onMouseLeave={() => setHovered([])}>
                  {check(relationKey(relation), `${label} (${ids.length})`)}
                </li>
              ))}
            </ul>
          )}
          {tab === "Settings" && (
            <>
              {variant === "results" && check(FINDER_USE, switchLabel(variant))}
              {on && relationsOf(variant).map(([relation, label]) => check(relationKey(relation), label))}
            </>
          )}
          {tab === "Reference" && (
            <Field label="Reference">
              <Choice label="Reference" value={values[FINDER_REFERENCE] ?? "absolute"} options={REFERENCES} onChange={(next) => app.setValue(FINDER_REFERENCE, next)} />
            </Field>
          )}
        </>
      )}
    </div>
  );
}
