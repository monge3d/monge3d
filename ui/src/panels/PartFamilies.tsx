// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";
import * as app from "../app/controller";
import { chooseMember, closeChooser, createParts, familyColumns, saveFamily, updateChooser, updateParts, verifyFamily } from "../app/partFamilies";
import { extremeOf, featureLabel, matchingRows, pastedRows, plainCriteria, tableProblem, validValues, withFeatureColumn, withoutFeatureColumn } from "../app/partFamiliesModel";
import { store, useApp } from "../app/store";
import type { FamilyAvailable, FamilyRow, FamilyTable } from "../engine/types";
import { Block, BUTTON_PRIMARY, BUTTON_SECONDARY, CloseButton, Dialog, Field, INPUT, Problem } from "./Dialog";
import { t } from "../i18n/i18n";

const CELL = "h-6 w-full min-w-16 rounded-[var(--radius-field)] bg-[var(--inset)] px-1.5 text-[12px] text-[var(--text)] outline-none focus:outline focus:outline-1 focus:outline-[var(--copper)]";
const LIST = "max-h-28 overflow-auto rounded-[var(--radius-field)] bg-[var(--inset)] text-[12px]";

/** Part Families: the family table of the displayed part, its members verified, created and updated. */
export function PartFamilies() {
  const doc = useApp("doc");
  const document = useApp("document");
  const [offered, setOffered] = useState<FamilyAvailable>({ columns: [], features: [] });
  const [columns, setColumns] = useState<string[]>(() => document?.family?.columns ?? []);
  const [features, setFeatures] = useState<number[]>(() => document?.family?.features ?? []);
  const [rows, setRows] = useState<FamilyRow[]>(() => document?.family?.rows ?? []);
  const [folder, setFolder] = useState(() => document?.family?.folder ?? "");
  const [kind, setKind] = useState<"expressions" | "features">("expressions");
  const [picked, setPicked] = useState<string | null>(null);
  const [pickedFeature, setPickedFeature] = useState<number | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [pasted, setPasted] = useState("");
  const [lines, setLines] = useState<string[]>([]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (doc === null || document?.member) return;
    void familyColumns(doc).then(setOffered, () => setOffered({ columns: [], features: [] }));
  }, [doc, document?.expressions, document?.features, document?.member]);

  if (doc === null) return null;
  if (document?.member) {
    const member = document.member;
    return (
      <Dialog title="Part Families" width={420} onClose={app.closePanel} footer={<CloseButton onClose={app.closePanel} />}>
        <p className="text-[13px] text-[var(--text)]">
          {t("This part is the member")} {member.row} {t("of the family of")} {member.templateName}.
        </p>
      </Dialog>
    );
  }

  const available = offered.columns;
  const own = Object.fromEntries(available.map((each) => [each.name, each.formula]));
  const ownFeature = (id: number) => {
    const feature = offered.features.find((each) => each.id === id);
    return feature ? (feature.suppressed ? "No" : "Yes") : "";
  };
  const table = (): FamilyTable => ({ columns, ...(features.length > 0 ? { features } : {}), rows, folder: folder.trim() });
  const setTable = (next: FamilyTable) => {
    setFeatures(next.features ?? []);
    setRows(next.rows);
  };
  const empty = columns.length + features.length === 0;
  const chosenRows = () => {
    const named = rows.filter((row) => row.name.trim() !== "");
    const marked = selected.map((index) => rows[index]).filter((row): row is FamilyRow => row !== undefined && row.name.trim() !== "");
    return (marked.length > 0 ? marked : named).map((row) => row.name.trim());
  };
  const edit = (index: number, patch: Partial<FamilyRow>) => setRows(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  const setCell = (index: number, column: number, value: string) => edit(index, { values: (rows[index]?.values ?? []).map((cell, at) => (at === column ? value : cell)) });
  const setFeatureCell = (index: number, column: number, value: string) => edit(index, { features: features.map((_, at) => (at === column ? value : (rows[index]?.features?.[at] ?? ""))) });
  const addColumn = () => {
    if (kind === "features") {
      if (pickedFeature === null) return;
      setTable(withFeatureColumn(table(), pickedFeature));
      setPickedFeature(null);
      return;
    }
    if (picked === null || columns.includes(picked)) return;
    setColumns([...columns, picked]);
    setRows(rows.map((row) => ({ ...row, values: [...row.values, ""] })));
    setPicked(null);
  };
  const removeColumn = (column: number) => {
    setColumns(columns.filter((_, at) => at !== column));
    setRows(rows.map((row) => ({ ...row, values: row.values.filter((_, at) => at !== column) })));
  };
  const blank = (): FamilyRow => ({ name: "", description: "", values: columns.map(() => ""), ...(features.length > 0 ? { features: features.map(() => "") } : {}) });
  const copyRows = () => {
    const copies = selected.flatMap((index) => {
      const row = rows[index];
      return row ? [{ ...row, name: "", values: [...row.values], ...(row.features ? { features: [...row.features] } : {}) }] : [];
    });
    setRows([...rows, ...copies]);
  };
  const deleteRows = () => {
    setRows(rows.filter((_, index) => !selected.includes(index)));
    setSelected([]);
  };
  const paste = () => {
    setRows([...rows, ...pastedRows(pasted, columns.length, true, features.length)]);
    setPasted("");
  };
  const toggle = (index: number) => setSelected(selected.includes(index) ? selected.filter((each) => each !== index) : [...selected, index]);

  // Every action works on the table as saved: it is saved first.
  const act = async (action?: (rows: string[]) => Promise<{ lines: string[]; problem: string }>) => {
    const local = tableProblem(rows);
    if (local !== "") {
      setProblem(local);
      return;
    }
    setBusy(true);
    try {
      const refused = await saveFamily(doc, table());
      setProblem(refused);
      if (refused !== "") return;
      if (!action) {
        setLines(["Family saved"]);
        store.set({ status: "Family saved in the template" });
        return;
      }
      const done = await action(chosenRows());
      setLines(done.lines);
      setProblem(done.problem);
    } finally {
      setBusy(false);
    }
  };

  const unused = available.filter((each) => !columns.includes(each.name));
  const unusedFeatures = offered.features.filter((each) => !features.includes(each.id));
  return (
    <Dialog title="Part Families" width={680} onClose={app.closePanel} footer={<CloseButton onClose={app.closePanel} />}>
      <Block title="Spreadsheet Columns">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <div className="mb-1 flex items-center justify-between text-[12px] text-[var(--muted)]">
              {t("Available Columns")}
              <select aria-label="Column type" className={`${INPUT} w-28`} value={kind} onChange={(event) => setKind(event.target.value === "features" ? "features" : "expressions")}>
                <option value="expressions">{t("Expressions")}</option>
                <option value="features">{t("Features")}</option>
              </select>
            </div>
            <ul aria-label="Available Columns" className={LIST}>
              {kind === "expressions" &&
                unused.map((each) => (
                  <li key={each.name}>
                    <button type="button" aria-pressed={picked === each.name} onClick={() => setPicked(each.name)} className={`w-full px-2 py-0.5 text-left ${picked === each.name ? "bg-[var(--chip)]" : ""}`}>
                      {each.name} = {each.formula}
                    </button>
                  </li>
                ))}
              {kind === "expressions" && unused.length === 0 && <li className="px-2 py-0.5 text-[var(--dim)]">{t("No other constant expression")}</li>}
              {kind === "features" &&
                unusedFeatures.map((each) => (
                  <li key={each.id}>
                    <button type="button" aria-pressed={pickedFeature === each.id} onClick={() => setPickedFeature(each.id)} className={`w-full px-2 py-0.5 text-left ${pickedFeature === each.id ? "bg-[var(--chip)]" : ""}`}>
                      {featureLabel(each.id, offered.features)}
                    </button>
                  </li>
                ))}
              {kind === "features" && unusedFeatures.length === 0 && <li className="px-2 py-0.5 text-[var(--dim)]">{t("No other feature")}</li>}
            </ul>
            <button type="button" className={`${BUTTON_SECONDARY} mt-1`} disabled={kind === "features" ? pickedFeature === null : picked === null} onClick={addColumn}>
              {t("Add Column")}
            </button>
          </div>
          <div>
            <div className="mb-1 text-[12px] text-[var(--muted)]">{t("Chosen Columns")}</div>
            <ul aria-label="Chosen Columns" className={LIST}>
              {columns.map((column, index) => (
                <li key={column} className="flex items-center justify-between px-2 py-0.5">
                  <span>{column}</span>
                  <button type="button" aria-label={`Remove ${column}`} className="text-[var(--muted)] hover:text-[var(--text)]" onClick={() => removeColumn(index)}>
                    {t("Remove")}
                  </button>
                </li>
              ))}
              {features.map((id, index) => (
                <li key={`feature-${id}`} className="flex items-center justify-between px-2 py-0.5">
                  <span>{featureLabel(id, offered.features)}</span>
                  <button type="button" aria-label={`Remove ${featureLabel(id, offered.features)}`} className="text-[var(--muted)] hover:text-[var(--text)]" onClick={() => setTable(withoutFeatureColumn(table(), index))}>
                    {t("Remove")}
                  </button>
                </li>
              ))}
              {empty && <li className="px-2 py-0.5 text-[var(--dim)]">{t("Choose the expressions the members change")}</li>}
            </ul>
          </div>
        </div>
      </Block>
      <Block title="Settings">
        <Field label="Family Save Folder">
          <input aria-label="Family Save Folder" className={INPUT} value={folder} placeholder={t("Beside the template")} onChange={(event) => setFolder(event.target.value)} />
        </Field>
      </Block>
      <Block title="Members">
        <div className="max-h-64 overflow-auto">
          <table aria-label="Family members" className="w-full border-separate border-spacing-0.5 text-[12px]">
            <thead>
              <tr className="text-left text-[var(--muted)]">
                <th />
                <th>{t("Member Name")}</th>
                <th>{t("Description")}</th>
                {columns.map((column) => (
                  <th key={column}>{column}</th>
                ))}
                {features.map((id) => (
                  <th key={`feature-${id}`}>{featureLabel(id, offered.features)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="text-[var(--dim)]">
                <td />
                <td>{t("Template")}</td>
                <td />
                {columns.map((column) => (
                  <td key={column}>{own[column] ?? ""}</td>
                ))}
                {features.map((id) => (
                  <td key={`feature-${id}`}>{t(ownFeature(id))}</td>
                ))}
              </tr>
              {rows.map((row, index) => (
                <tr key={index}>
                  <td>
                    <input type="checkbox" aria-label={`Select row ${index + 1}`} checked={selected.includes(index)} onChange={() => toggle(index)} />
                  </td>
                  <td>
                    <input aria-label={`Member name ${index + 1}`} className={CELL} value={row.name} onChange={(event) => edit(index, { name: event.target.value })} />
                  </td>
                  <td>
                    <input aria-label={`Description ${index + 1}`} className={CELL} value={row.description} onChange={(event) => edit(index, { description: event.target.value })} />
                  </td>
                  {columns.map((column, at) => (
                    <td key={column}>
                      <input aria-label={`${column} ${index + 1}`} className={CELL} value={row.values[at] ?? ""} placeholder={own[column] ?? ""} onChange={(event) => setCell(index, at, event.target.value)} />
                    </td>
                  ))}
                  {features.map((id, at) => (
                    <td key={`feature-${id}`}>
                      <select aria-label={`${featureLabel(id, offered.features)} ${index + 1}`} className={CELL} value={row.features?.[at] ?? ""} onChange={(event) => setFeatureCell(index, at, event.target.value)}>
                        <option value="">{t(ownFeature(id))}</option>
                        <option value="Yes">{t("Yes")}</option>
                        <option value="No">{t("No")}</option>
                      </select>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-1 flex flex-wrap gap-1">
          <button type="button" className={BUTTON_SECONDARY} disabled={empty} onClick={() => setRows([...rows, blank()])}>
            {t("Add Row")}
          </button>
          <button type="button" className={BUTTON_SECONDARY} disabled={selected.length === 0} onClick={copyRows}>
            {t("Copy Row")}
          </button>
          <button type="button" className={BUTTON_SECONDARY} disabled={selected.length === 0} onClick={deleteRows}>
            {t("Delete Row")}
          </button>
        </div>
        <div className="mt-1 flex items-start gap-1">
          <textarea
            aria-label="Rows to paste"
            className={`${INPUT} h-12 flex-1 py-1 [font-family:var(--font-mono)]`}
            placeholder={t("Paste rows")}
            value={pasted}
            onChange={(event) => setPasted(event.target.value)}
          />
          <button type="button" className={BUTTON_SECONDARY} disabled={pasted.trim() === "" || empty} onClick={paste}>
            {t("Paste Rows")}
          </button>
        </div>
      </Block>
      <div className="flex flex-wrap gap-1">
        <button type="button" className={BUTTON_SECONDARY} disabled={busy || empty} onClick={() => void act((names) => verifyFamily(doc, names))}>
          {t("Verify Part")}
        </button>
        <button type="button" className={BUTTON_SECONDARY} disabled={busy || empty} onClick={() => void act((names) => createParts(doc, names))}>
          {t("Create Parts")}
        </button>
        <button type="button" className={BUTTON_SECONDARY} disabled={busy || empty} onClick={() => void act(() => updateParts(doc))}>
          {t("Update Parts")}
        </button>
        <button type="button" className={BUTTON_PRIMARY} disabled={busy} onClick={() => void act()}>
          {t("Save Family")}
        </button>
      </div>
      {lines.length > 0 && (
        <ul aria-label="Family report" className={`${LIST} mt-1 px-2 py-1`}>
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
      <Problem text={problem} />
    </Dialog>
  );
}

/** Choose Family Member: the members of a template narrowed by the criteria, values picked or typed, or one named. */
export function ChooseFamilyMember() {
  const chooser = useApp("familyChooser");
  const dialog = useApp("assemblyDialog");
  const [member, setMember] = useState<string | null>(null);
  if (!chooser || dialog?.kind !== (chooser.target === "add" ? "addComponent" : "replaceComponent")) return null;
  const plain = plainCriteria(chooser.criteria);
  // Until the engine has read the criteria, the values picked narrow the list alone.
  const matching = chooser.match ? chooser.rows.filter((row) => chooser.match?.matching.includes(row.name)) : matchingRows(chooser.rows, chooser.columns, plain);
  const problems = Object.entries(chooser.match?.problems ?? {}).map(([column, text]) => `${column}: ${text}`);
  const chosen = chooser.match ? (chooser.match.chosen ?? undefined) : matching.length === 1 ? matching[0]?.name : undefined;
  const typed = chooser.name.trim();
  const target = typed !== "" ? typed : (member ?? chosen);
  const setCriterion = (column: string, text: string) => {
    const criteria = { ...chooser.criteria };
    if (text === "") delete criteria[column];
    else criteria[column] = text;
    setMember(null);
    updateChooser({ criteria });
  };
  return (
    <Dialog
      title="Choose Family Member"
      subtitle={chooser.templateName}
      width={380}
      at={{ left: 330, top: 40 }}
      onClose={closeChooser}
      onSubmit={() => target && void chooseMember(target)}
      footer={
        <div className="flex gap-1">
          <button type="button" className={BUTTON_SECONDARY} onClick={closeChooser}>
            {t("Choose Template")}
          </button>
          <button type="submit" className={BUTTON_PRIMARY} disabled={!target}>
            {t("OK")}
          </button>
        </div>
      }
    >
      <Block title="Family Attributes">
        {chooser.columns.map((column) => {
          const values = validValues(chooser.rows, chooser.columns, column, plain);
          const text = chooser.criteria[column] ?? "";
          return (
            <Field key={column} label={column}>
              <span className="flex items-center gap-1">
                <select aria-label={`Criterion ${column}`} className={`${INPUT} w-20`} value={values.includes(text) ? text : ""} onChange={(event) => setCriterion(column, event.target.value)}>
                  <option value="">{text !== "" && !values.includes(text) ? t("Typed") : t("Any")}</option>
                  {values.map((each) => (
                    <option key={each} value={each}>
                      {each}
                    </option>
                  ))}
                </select>
                <input aria-label={`Expression ${column}`} className={`${INPUT} w-28`} value={text} onChange={(event) => setCriterion(column, event.target.value)} />
                {(["Largest", "Smallest"] as const).map((kind) => (
                  <button key={kind} type="button" aria-label={`${kind} ${column}`} title={`${kind}: the member of the ${kind.toLowerCase()} ${column} among those left`} className={BUTTON_SECONDARY} onClick={() => setCriterion(column, extremeOf(text, kind))}>
                    {kind === "Largest" ? t("Max") : t("Min")}
                  </button>
                ))}
              </span>
            </Field>
          );
        })}
        {problems.map((line) => (
          <Problem key={line} text={line} />
        ))}
        <button type="button" className={BUTTON_SECONDARY} disabled={Object.keys(chooser.criteria).length === 0} onClick={() => updateChooser({ criteria: {} })}>
          {t("Clear All Criteria")}
        </button>
      </Block>
      <Block title="Matching Members">
        <ul aria-label="Matching Members" role="listbox" className={LIST}>
          {matching.map((row) => (
            <li key={row.name} role="option" aria-selected={target === row.name}>
              <button type="button" onClick={() => setMember(row.name)} className={`w-full px-2 py-0.5 text-left ${target === row.name ? "bg-[var(--chip)]" : ""}`}>
                {row.name}
                {row.description ? `, ${row.description}` : ""}
              </button>
            </li>
          ))}
        </ul>
      </Block>
      <Field label="Part Name">
        <input aria-label="Part Name" className={INPUT} value={chooser.name} onChange={(event) => updateChooser({ name: event.target.value })} />
      </Field>
      <Problem text={chooser.error} />
    </Dialog>
  );
}
