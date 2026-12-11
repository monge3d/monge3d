// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import { useEffect, useState } from "react";

import * as app from "../app/controller";
import { activeWorkPart } from "../app/assemblyModel";
import { store, useApp } from "../app/store";
import type { Body, MaterialRecord, Vec3 } from "../engine/types";
import { Block, Choice, CloseButton, Dialog, DialogButtons, Field, INPUT, Problem, SelectionStep } from "./Dialog";
import { editable as editableIn, type ListKind, withoutLibrary } from "./materialList";

type TargetType = "select" | "withoutMaterial" | "all" | "part";

let library: MaterialRecord[] | null = null;
const listeners = new Set<() => void>();

/** The default library, fetched once: it does not change while the engine runs. */
function useLibrary(): MaterialRecord[] {
  const [, redraw] = useState(0);
  useEffect(() => {
    const listener = () => redraw((count) => count + 1);
    listeners.add(listener);
    if (library === null) {
      void app.engine.materialLibrary().then((found) => {
        library = found;
        listeners.forEach((call) => call());
      });
    }
    return () => void listeners.delete(listener);
  }, []);
  return library ?? [];
}

/** Displayed in the units of a part in millimetres: N/mm² (MPa) for stresses, kg/m³ for densities. */
const FIELDS: { key: keyof MaterialRecord; label: string; unit: string; scale: number; optional?: boolean }[] = [
  { key: "density", label: "Mass Density (RHO)", unit: "kg/m³", scale: 1 },
  { key: "youngsModulus", label: "Young's Modulus (E)", unit: "N/mm²", scale: 1e6 },
  { key: "poissonRatio", label: "Poisson's Ratio (NU)", unit: "", scale: 1 },
  { key: "yieldStrength", label: "Yield Strength", unit: "N/mm²", scale: 1e6, optional: true },
  { key: "tensileStrength", label: "Ultimate Tensile Strength", unit: "N/mm²", scale: 1e6, optional: true },
  { key: "thermalExpansion", label: "Thermal Expansion (A)", unit: "10⁻⁶/K", scale: 1e-6 },
  { key: "thermalConductivity", label: "Thermal Conductivity (K)", unit: "W/(m·K)", scale: 1, optional: true },
];

const shown = (value: number | undefined, scale: number) => (value === undefined ? "" : String(Number((value / scale).toPrecision(6))));
const rgb = (color: Vec3) => `rgb(${color.map((part) => Math.round(part * 255)).join(" ")})`;
const hex = (color: Vec3) => "#" + color.map((part) => Math.round(part * 255).toString(16).padStart(2, "0")).join("");
const fromHex = (text: string): Vec3 => [1, 3, 5].map((at) => parseInt(text.slice(at, at + 2), 16) / 255) as Vec3;

/** The bodies a type of target stands for, by name, in the part the dialog models in. */
function targets(type: TargetType, bodies: Body[]): string[] {
  if (type === "select") return app.selectedMaterialBodies().own;
  if (type === "withoutMaterial") return bodies.filter((body) => body.material?.source !== "body").map((body) => body.name);
  if (type === "all") return bodies.map((body) => body.name);
  return [];
}

/** Isotropic Material dialog: a local material created, copied or edited, or a library one inspected. */
function MaterialEditor({ initial, previous, readOnly, onClose }: { initial: MaterialRecord; previous?: string; readOnly: boolean; onClose(saved?: boolean): void }) {
  const doc = useApp("doc");
  const [record, setRecord] = useState(initial);
  const [texts, setTexts] = useState(() => Object.fromEntries(FIELDS.map((field) => [field.key, shown(initial[field.key] as number | undefined, field.scale)])));
  const [error, setError] = useState("");
  const save = () => {
    const next: MaterialRecord = { ...record, name: record.name.trim(), category: record.category.trim() };
    for (const field of FIELDS) {
      const text = texts[field.key]!.trim();
      if (text === "" && field.optional) {
        delete next[field.key as "yieldStrength"];
        continue;
      }
      const value = Number(text);
      if (text === "" || !Number.isFinite(value)) return setError(`${field.label} must be a number`);
      (next[field.key] as number) = value * field.scale;
    }
    if (doc === null || store.get().busy) return;
    let saved = false;
    void app
      .run(async () => {
        try {
          await app.engine.saveMaterial(doc, next, previous);
          await app.refreshDocument();
          saved = true;
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure));
        }
      })
      .then(() => saved && onClose(true));
  };
  return (
    <Dialog title={readOnly ? "Inspect Material" : "Isotropic Material"} width={340} at={{ left: 400, top: 40 }} onClose={() => onClose()} footer={readOnly ? <CloseButton onClose={() => onClose()} /> : <DialogButtons complete={record.name.trim() !== ""} onOk={save} onCancel={() => onClose()} />}>
      <Block title={t("Name")}>
        <Field label="Name">
          <input aria-label="Material Name" disabled={readOnly} value={record.name} onChange={(event) => setRecord({ ...record, name: event.target.value })} className={`${INPUT} w-44`} />
        </Field>
        <Field label="Category">
          <input aria-label="Category" disabled={readOnly} value={record.category} onChange={(event) => setRecord({ ...record, category: event.target.value })} className={`${INPUT} w-44`} />
        </Field>
        <Field label="Color">
          <input aria-label="Material Color" type="color" disabled={readOnly} value={hex(record.color)} onChange={(event) => setRecord({ ...record, color: fromHex(event.target.value) })} className="h-6 w-12" />
        </Field>
      </Block>
      <Block title="Properties">
        {FIELDS.map((field) => (
          <Field key={field.key} label={field.label}>
            <span className="flex items-center gap-1">
              <input aria-label={field.label} disabled={readOnly} value={texts[field.key]} placeholder={field.optional ? t("none") : ""} onChange={(event) => setTexts({ ...texts, [field.key]: event.target.value })} className={`${INPUT} w-24 text-right`} />
              <span className="w-12 text-xs text-[var(--text-dim)]">{field.unit}</span>
            </span>
          </Field>
        ))}
      </Block>
      {error && <Problem text={error} />}
    </Dialog>
  );
}

/** Assign Materials (Tools > Materials), and Manage Materials without the bodies to assign to. */
export function MaterialsDialog({ manage }: { manage: boolean }) {
  useApp("selection");
  useApp("typeFilter");
  const document = useApp("document");
  const assembly = useApp("assembly");
  const inAssembly = (assembly?.components.length ?? 0) > 0;
  const inComponent = activeWorkPart(assembly as Parameters<typeof activeWorkPart>[0]) !== null;
  const doc = useApp("doc");
  const shipped = useLibrary();
  const [type, setType] = useState<TargetType>("select");
  const [list, setList] = useState<ListKind>("library");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ record: MaterialRecord; previous?: string; readOnly: boolean } | null>(null);
  const [error, setError] = useState("");
  const bodies = document?.bodies ?? [];
  const local = document?.materials?.local ?? [];
  const partMaterial = document?.materials?.part ?? null;
  const records = list === "library" ? shipped : local;
  const categories = [...new Set(records.map((record) => record.category))].sort();
  const words = search.trim().toLowerCase();
  const visible = records.filter((record) => (category === "" || record.category === category) && (words === "" || `${record.name} ${record.category}`.toLowerCase().includes(words)));
  const selected = records.find((record) => record.name === chosen) ?? null;
  const isLocal = list === "local" && selected !== null;
  const editable = editableIn(list, selected);
  const used = (name: string) => partMaterial === name || bodies.some((body) => body.material?.source === "body" && body.material.name === name);
  const onto = targets(type, bodies);
  // Bodies of other parts of the assembly, picked as bodies or as their components: each part takes them in its own document.
  const across = !manage && type === "select" ? app.selectedMaterialBodies().parts : [];
  const selecting = !manage && type === "select";
  useEffect(() => {
    // A component stands for every body of its part; listed first, as in an assembly a click designates the component.
    app.declareStepFilters(selecting ? (inAssembly ? ["component", "body"] : ["body"]) : null, inComponent ? "body" : undefined);
  }, [selecting, inAssembly, inComponent]);
  useEffect(() => () => app.declareStepFilters(null), []);
  const close = () => app.closePanel();
  const act = async (action: () => Promise<void>, status: string): Promise<boolean> => {
    setError("");
    let done = false;
    await app.run(async () => {
      try {
        await action();
        await app.refreshDocument();
        store.set({ status });
        done = true;
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    });
    return done;
  };
  const assign = (material: string | null) => {
    if (doc === null) return Promise.resolve(false);
    const count = onto.length + across.reduce((sum, part) => sum + part.bodies.length, 0);
    const what = type === "part" ? "the part's default" : onto.length === 1 && across.length === 0 ? app.bodyLabel(onto[0]!) : `${count} bodies`;
    const assignAll = async () => {
      if (type === "part" || onto.length > 0) await app.engine.assignMaterial(doc, type === "part" ? [] : onto, material, type === "part");
      for (const part of across) await app.engine.assignMaterial(part.doc, part.bodies, material);
    };
    return act(assignAll, material ? `${material} assigned to ${what}` : `Material removed from ${what}`).then((done) => {
      // As Apply, the selection is let go for the next bodies.
      if (done && type === "select") {
        store.set({ selection: [] });
        app.syncHighlights();
      }
      return done;
    });
  };
  // In use, it is deleted once the bodies that would lose it are named; they go back to the part default, or to none.
  const remove = (name: string) => {
    if (doc === null) return;
    const deleted = () => void act(() => app.engine.removeMaterial(doc, name), `${name} deleted`).then((done) => done && setChosen(null));
    const holders = bodies.filter((body) => body.material?.source === "body" && body.material.name === name).map((body) => app.bodyLabel(body.name));
    const lines = [...(partMaterial === name ? ["Part default material"] : []), ...holders];
    if (lines.length === 0) return deleted();
    const after = partMaterial !== null && partMaterial !== name ? `the part default, ${partMaterial}` : "no material";
    store.set({ confirm: { title: "Delete Material", message: `${name} is in use. Deleting it gives these bodies ${after}; Undo brings it back.`, lines, listLabel: "Material users", accept: "Delete", action: deleted } });
  };
  const complete = selected !== null && (type === "part" || onto.length > 0 || across.length > 0);
  const copyName = (name: string) => {
    let index = 1;
    while ([...shipped, ...local].some((record) => record.name === `${name} ${index}`)) index++;
    return `${name} ${index}`;
  };
  const blank: MaterialRecord = { name: copyName("Material"), category: "Other", density: 1000, youngsModulus: 1e9, poissonRatio: 0.3, thermalExpansion: 1e-5, color: [0.7, 0.7, 0.7] };
  const tool = "rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px] enabled:hover:bg-[var(--hover)] disabled:opacity-40";
  return (
    <>
      <Dialog
        title={manage ? "Manage Materials" : "Assign Materials"}
        width={420}
        onClose={close}
        footer={manage ? <CloseButton onClose={close} /> : <DialogButtons complete={complete} onOk={() => void assign(chosen).then((done) => done && close())} onApply={() => void assign(chosen)} onCancel={close} />}
      >
        {!manage && (
          <>
            <Block title={t("Type")}>
              <Choice<TargetType>
                label="Type"
                value={type}
                onChange={setType}
                options={[
                  ["select", "Select Body(s)"],
                  ["withoutMaterial", "Body(s) Without Assigned Material"],
                  ["all", "All Bodies in Work Part"],
                  ["part", "Part Default Material"],
                ]}
              />
            </Block>
            <Block title={type === "part" ? "Part" : "Body"}>
              {type === "select" && <SelectionStep label={inAssembly ? "Select Body or Component" : "Select Body"} count={onto.length + across.reduce((sum, part) => sum + part.bodies.length, 0)} active />}
              {type === "part" ? (
                <p className="px-1.5 text-xs">{t("Default Material:")} {partMaterial ?? t("none")}</p>
              ) : (
                <ul aria-label="Bodies" className="mx-1.5 max-h-24 overflow-y-auto text-xs">
                  {onto.map((name) => {
                    const material = bodies.find((body) => body.name === name)?.material;
                    return (
                      <li key={name} className="truncate">
                        {app.bodyLabel(name)}: {material?.name ? `${material.name}${material.source === "part" ? " (part default)" : ""}` : t("no material")}
                      </li>
                    );
                  })}
                  {across.map((part) => (
                    <li key={`part-${part.doc}`} className="truncate">
                      {part.label}: {part.bodies.length === 1 ? `body ${part.bodies[0]}` : `${part.bodies.length} bodies`}
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" disabled={type === "part" ? partMaterial === null : onto.length === 0 && across.length === 0} onClick={() => void assign(null)} className={`${tool} mx-1.5 mt-1`}>
                {t("Remove Material")}
              </button>
            </Block>
          </>
        )}
        <Block title={t("Material List")}>
          <Choice<ListKind> label="Material List" value={list} onChange={(value) => { setList(value); setCategory(""); setChosen(null); }} options={[["library", "Library Materials"], ["local", "Local Materials"]]} />
          <span className="flex gap-1 px-1.5 pt-1">
            <select aria-label="Category" value={category} onChange={(event) => setCategory(event.target.value)} className={`${INPUT} w-36`}>
              <option value="">{t("All Categories")}</option>
              {categories.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <input aria-label="Search Materials" placeholder={t("Search")} value={search} onChange={(event) => setSearch(event.target.value)} className={`${INPUT} flex-1`} />
          </span>
        </Block>
        <Block title="Materials">
          <div className="mx-1.5 max-h-56 overflow-y-auto border border-[var(--border)]">
            <table aria-label="Materials" className="w-full text-xs">
              <thead className="sticky top-0 bg-[var(--panel)] text-left text-[var(--text-dim)]">
                <tr>
                  <th className="w-4" />
                  <th>{t("Name")}</th>
                  <th>{t("Category")}</th>
                  <th className="text-right">{t("kg/m³")}</th>
                  <th className="text-center">{t("Used")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((record) => (
                  <tr
                    key={record.name}
                    aria-selected={record.name === chosen}
                    onClick={() => setChosen(record.name)}
                    onDoubleClick={() => setEditing({ record, ...(list === "local" && !record.library ? { previous: record.name } : {}), readOnly: list === "library" || record.library === true })}
                    className={`cursor-default ${record.name === chosen ? "bg-[var(--copper)] text-[var(--copper-ink)]" : "hover:bg-[var(--hover)]"}`}
                  >
                    <td>
                      <span className="ml-0.5 inline-block h-2.5 w-2.5 rounded-[var(--radius-field)] border border-[var(--border)]" style={{ background: rgb(record.color) }} />
                    </td>
                    <td className="truncate">
                      {record.name}
                      {list === "local" && record.library && " "}
                      {list === "local" && record.library && (
                        <span data-library-copy className={`${record.name === chosen ? "" : "text-[var(--text-dim)]"}`} title={t("Library material")}>
                          {t("(library)")}
                        </span>
                      )}
                    </td>
                    <td className="truncate">{record.category}</td>
                    <td className="text-right">{record.density}</td>
                    <td className="text-center">{used(record.name) ? "✓" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visible.length === 0 && <p className="p-1.5 text-xs text-[var(--text-dim)]">{list === "local" && local.length === 0 ? t("No local material") : t("No material matches.")}</p>}
          </div>
          <span className="flex flex-wrap gap-1 px-1.5 pt-1">
            <button type="button" disabled={!selected} onClick={() => selected && setEditing({ record: selected, readOnly: true })} className={tool}>
              {t("Inspect")}
            </button>
            <button type="button" disabled={!selected} onClick={() => selected && setEditing({ record: { ...withoutLibrary(selected), name: copyName(selected.name) }, readOnly: false })} className={tool}>
              {t("Copy")}
            </button>
            <button type="button" disabled={!editable} title={isLocal && !editable ? t("Library material") : undefined} onClick={() => selected && setEditing({ record: selected, previous: selected.name, readOnly: false })} className={tool}>
              {t("Edit")}
            </button>
            <button type="button" disabled={!isLocal || doc === null} onClick={() => chosen && remove(chosen)} className={tool}>
              {t("Delete")}
            </button>
            <button type="button" onClick={() => setEditing({ record: blank, readOnly: false })} className={tool}>
              {t("Create Material")}
            </button>
          </span>
          {selected && (
            <p aria-label="Material Properties" className="px-1.5 pt-1 text-xs text-[var(--text-dim)]">
              {FIELDS.filter((field) => selected[field.key] !== undefined)
                .map((field) => `${field.label.replace(/ \(.*\)/, "")} ${shown(selected[field.key] as number, field.scale)} ${field.unit}`.trim())
                .join(" · ")}
            </p>
          )}
        </Block>
        {error && <Problem text={error} />}
      </Dialog>
      {editing && (
        <MaterialEditor
          key={`${editing.record.name}-${editing.readOnly}`}
          initial={editing.record}
          {...(editing.previous ? { previous: editing.previous } : {})}
          readOnly={editing.readOnly}
          onClose={(saved) => {
            if (saved) {
              setList("local");
              setCategory("");
              setChosen(null);
            }
            setEditing(null);
          }}
        />
      )}
    </>
  );
}
