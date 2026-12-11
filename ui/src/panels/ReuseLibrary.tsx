// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useState } from "react";

import { addLibraryMember, applyEditReusable, closeEditReusable, closeFastener, insertFastener, libraryCatalog, openInsertFastener, updateEditReusable, updateFastener } from "../app/reuseLibrary";
import { draggedEntry, LIBRARY_CATEGORIES, LIBRARY_DRAG_TYPE, lengthsOf, matchingMembers, NO_FILTER, reusableMember, settledFilter, sizesOf, standardsOf, type LibraryFilter } from "../app/reuseLibraryModel";
import { useApp } from "../app/store";
import type { LibraryStandard } from "../engine/types";
import { Block, BUTTON_SECONDARY, Check, Dialog, DialogButtons, Field, INPUT, Problem } from "./Dialog";
import { NavigatorGrip, useNavigatorWidth } from "./PartNavigator";
import { t } from "../i18n/i18n";

const SELECT = `${INPUT} w-36`;
const key = (standard: string, name: string) => `${standard}\n${name}`;

/** Reuse Library: the standard parts, narrowed by category, standard, size and length, added as components. */
export function ReuseLibrary() {
  const width = useNavigatorWidth();
  const busy = useApp("busy");
  const assembly = useApp("assembly");
  const [catalog, setCatalog] = useState<LibraryStandard[]>([]);
  const [problem, setProblem] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>(NO_FILTER);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    libraryCatalog().then(
      (standards) => live && setCatalog(standards),
      (error: unknown) => live && setProblem(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      live = false;
    };
  }, []);

  // A row dropped on the graphics window adds its member, as Add Component would.
  useEffect(() => {
    const carries = (event: DragEvent) => (event.dataTransfer?.types ?? []).includes(LIBRARY_DRAG_TYPE);
    const onGraphics = (event: DragEvent) => event.target instanceof Element && event.target.closest("main") !== null;
    const over = (event: DragEvent) => {
      if (!carries(event) || !onGraphics(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const drop = (event: DragEvent) => {
      if (!carries(event) || !onGraphics(event)) return;
      event.preventDefault();
      const entry = draggedEntry(event.dataTransfer?.getData(LIBRARY_DRAG_TYPE) ?? "");
      if (entry) void addLibraryMember(entry.standard, entry.name);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);

  const change = (patch: Partial<LibraryFilter>) => setFilter((now) => settledFilter(catalog, { ...now, ...patch }));
  const standards = standardsOf(catalog, filter.category);
  const sizes = sizesOf(catalog, filter);
  const lengths = lengthsOf(catalog, filter);
  const members = useMemo(() => matchingMembers(catalog, filter), [catalog, filter]);
  const chosen = members.find((entry) => key(entry.standard, entry.member.name) === picked);

  return (
    <div style={{ width }} className="relative flex shrink-0">
      <NavigatorGrip />
      <aside aria-label="Reuse Library" className="flex w-full min-w-0 flex-col gap-1 overflow-hidden bg-[var(--panel)] py-1 text-[var(--text)]">
        <Field label="Category">
          <select aria-label="Category" className={SELECT} value={filter.category} onChange={(event) => change({ category: event.target.value as LibraryFilter["category"] })}>
            {LIBRARY_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {t(category)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Standard">
          <select aria-label="Standard" className={SELECT} value={filter.standard} onChange={(event) => change({ standard: event.target.value })}>
            <option value="">{t("All")}</option>
            {standards.map((standard) => (
              <option key={standard.standard} value={standard.standard} title={standard.title}>
                {standard.standard}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Size">
          <select aria-label="Size" className={SELECT} value={filter.size} onChange={(event) => change({ size: event.target.value })}>
            <option value="">{t("All")}</option>
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </Field>
        {lengths.length > 0 && (
          <Field label="Length">
            <select aria-label="Length" className={SELECT} value={filter.length ?? ""} onChange={(event) => change({ length: event.target.value === "" ? null : Number(event.target.value) })}>
              <option value="">{t("All")}</option>
              {lengths.map((length) => (
                <option key={length} value={length}>
                  {length}
                </option>
              ))}
            </select>
          </Field>
        )}
        <ul role="listbox" aria-label="Members" className="min-h-0 flex-1 overflow-auto border-y border-[var(--border)] text-[12px]">
          {members.map(({ standard, member }) => {
            const id = key(standard, member.name);
            return (
              <li
                key={id}
                role="option"
                aria-selected={id === picked}
                title={member.description}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData(LIBRARY_DRAG_TYPE, JSON.stringify({ standard, name: member.name }));
                  event.dataTransfer.effectAllowed = "copy";
                }}
                onClick={() => setPicked(id)}
                onDoubleClick={() => !busy && void addLibraryMember(standard, member.name)}
                className={`cursor-default px-2 py-0.5 ${id === picked ? "bg-[var(--copper-soft)]" : "hover:bg-[var(--hover)]"}`}
              >
                {member.name}
              </li>
            );
          })}
        </ul>
        <div className="flex gap-1 px-1.5">
          <button type="button" className={BUTTON_SECONDARY} disabled={busy || !chosen} onClick={() => chosen && void addLibraryMember(chosen.standard, chosen.member.name)}>
            {t("Add Component")}
          </button>
          <button type="button" className={BUTTON_SECONDARY} disabled={busy || assembly === null} onClick={() => void openInsertFastener(filter.category === "Screws" && filter.standard !== "" ? filter.standard : undefined)}>
            {t("Insert Fastener")}
          </button>
        </div>
        {problem && <Problem text={problem} />}
      </aside>
    </div>
  );
}

/** Insert Fastener: a screw through the hole selected, with its washer and nut, constrained. */
export function InsertFastener() {
  const dialog = useApp("fastenerDialog");
  if (!dialog) return null;
  const { fit } = dialog;
  const ok = () => void insertFastener();
  return (
    <Dialog title="Insert Fastener" onClose={closeFastener} onSubmit={ok} width={300} footer={<DialogButtons complete={fit.lengths.includes(dialog.length)} onOk={ok} failed={Boolean(dialog.error)} onCancel={closeFastener} />}>
      <Block title="Fastener">
        <Field label="Screw">
          <select aria-label="Screw" className={SELECT} value={dialog.screw} onChange={(event) => void updateFastener({ screw: event.target.value })}>
            {fit.screws.map((screw) => (
              <option key={screw} value={screw}>
                {screw}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Size">
          <select aria-label="Size" className={SELECT} value={dialog.size} onChange={(event) => void updateFastener({ size: event.target.value })}>
            {fit.sizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Length">
          <select aria-label="Length" className={SELECT} value={dialog.length} onChange={(event) => void updateFastener({ length: Number(event.target.value) })}>
            {fit.lengths.map((length) => (
              <option key={length} value={length}>
                {length}
              </option>
            ))}
          </select>
        </Field>
      </Block>
      <Block title="Settings">
        {fit.hole === "through" && fit.countersink === undefined && <Check label="Washer" checked={dialog.washer} onChange={(washer) => void updateFastener({ washer })} />}
        {fit.hole === "through" && <Check label="Nut" checked={dialog.nut} onChange={(nut) => void updateFastener({ nut })} />}
        {fit.hole !== "blind" && <Check label="Reverse Direction" checked={dialog.reverse} onChange={(reverse) => void updateFastener({ reverse })} />}
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}

/** Edit Reusable Component: the parameters of the member a component shows; OK swaps the member in place. */
export function EditReusableComponent() {
  const dialog = useApp("reusableDialog");
  const busy = useApp("busy");
  if (!dialog) return null;
  const filter = { ...NO_FILTER, standard: dialog.standard };
  const sizes = sizesOf(dialog.standards, filter);
  const lengths = lengthsOf(dialog.standards, { ...filter, size: dialog.size });
  const ok = () => void applyEditReusable();
  return (
    <Dialog title="Edit Reusable Component" onClose={closeEditReusable} onSubmit={ok} width={340} footer={<DialogButtons complete={!busy && reusableMember(dialog) !== null} onOk={ok} failed={Boolean(dialog.error)} onCancel={closeEditReusable} />}>
      <Block title="Parameters">
        <Field label="Standard">
          <select aria-label="Standard" className={SELECT} value={dialog.standard} onChange={(event) => updateEditReusable({ standard: event.target.value })}>
            {dialog.standards.map((each) => (
              <option key={each.standard} value={each.standard}>
                {each.standard}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Size">
          <select aria-label="Size" className={SELECT} value={dialog.size} onChange={(event) => updateEditReusable({ size: event.target.value })}>
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </Field>
        {lengths.length > 0 && (
          <Field label="Length">
            <select aria-label="Length" className={SELECT} value={dialog.length ?? ""} onChange={(event) => updateEditReusable({ length: Number(event.target.value) })}>
              {lengths.map((length) => (
                <option key={length} value={length}>
                  {length}
                </option>
              ))}
            </select>
          </Field>
        )}
      </Block>
      <Block title="Settings">
        <Check label="Replace All Occurrences in Assembly" checked={dialog.all} onChange={(all) => updateEditReusable({ all })} />
      </Block>
      {dialog.error && <Problem text={dialog.error} />}
    </Dialog>
  );
}
