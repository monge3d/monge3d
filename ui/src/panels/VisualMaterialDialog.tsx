// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import { useEffect, useState } from "react";

import { componentPathLabel, selectedComponentFaces, workPart } from "../app/assembly";
import * as app from "../app/controller";
import { store, useApp } from "../app/store";
import type { SurfaceTexture, Vec3, VisualMaterialRecord } from "../engine/types";
import { SURFACE_TEXTURES } from "../viewport/surfaceTextures";
import { Block, Choice, Dialog, DialogButtons, Field, INPUT, Problem, SelectionStep } from "./Dialog";
import { freeName } from "./materialList";

type Level = "component" | "body" | "face";
type Source = "system" | "part";

let library: VisualMaterialRecord[] | null = null;
const listeners = new Set<() => void>();

function useLibrary(): VisualMaterialRecord[] {
  const [, redraw] = useState(0);
  useEffect(() => {
    const listener = () => redraw((count) => count + 1);
    listeners.add(listener);
    if (library === null) {
      void app.engine.visualMaterialLibrary().then((found) => {
        library = found;
        listeners.forEach((call) => call());
      });
    }
    return () => void listeners.delete(listener);
  }, []);
  return library ?? [];
}

const hex = (color: Vec3) => "#" + color.map((part) => Math.round(part * 255).toString(16).padStart(2, "0")).join("");
const fromHex = (text: string): Vec3 => [1, 3, 5].map((at) => parseInt(text.slice(at, at + 2), 16) / 255) as Vec3;
const shade = (color: Vec3, factor: number) => `rgb(${color.map((part) => Math.round(Math.min(1, part * factor) * 255)).join(" ")})`;

const LIGHT_LINE = "rgb(255 255 255 / 16%)";
const DARK_LINE = "rgb(0 0 0 / 22%)";
const MARKS: Record<SurfaceTexture, string> = {
  brushed: `repeating-linear-gradient(90deg, ${LIGHT_LINE} 0 1px, transparent 1px 3px)`,
  spun: `repeating-radial-gradient(circle at 50% 50%, ${LIGHT_LINE} 0 1px, transparent 1px 2px)`,
  turned: `repeating-radial-gradient(circle at 50% 50%, ${DARK_LINE} 0 1px, transparent 1px 3px)`,
  milled: `repeating-radial-gradient(circle at -80% 50%, ${DARK_LINE} 0 1px, transparent 1px 4px)`,
  blasted: `radial-gradient(${DARK_LINE} 0.5px, transparent 1px) 0 0 / 3px 3px`,
  cast: `radial-gradient(${DARK_LINE} 1px, transparent 1.5px) 0 0 / 5px 5px, radial-gradient(${LIGHT_LINE} 1px, transparent 1.5px) 2px 3px / 7px 7px`,
  knurled: `repeating-linear-gradient(45deg, ${DARK_LINE} 0 1px, transparent 1px 4px), repeating-linear-gradient(-45deg, ${DARK_LINE} 0 1px, transparent 1px 4px)`,
};

/** A ball lit from above left: the highlight narrows and brightens as the finish gets smoother; a texture draws its marks over it. */
export function swatch(record: VisualMaterialRecord): string {
  const spot = Math.round(8 + record.roughness * 40);
  const light = record.metalness > 0.5 ? shade(record.color, 1.6) : `rgb(255 255 255 / ${Math.round((1 - record.roughness) * 90)}%)`;
  const lit = `radial-gradient(circle at 34% 30%, ${light} 0, transparent ${spot}%), radial-gradient(circle at 45% 40%, ${shade(record.color, 1)} 30%, ${shade(record.color, record.metalness > 0.5 ? 0.35 : 0.55)} 100%)`;
  const ball = record.texture ? `${MARKS[record.texture]}, ${lit}` : lit;
  return record.transmission > 0 ? `${ball}, repeating-conic-gradient(var(--border) 0 25%, transparent 0 50%) 0 0 / 8px 8px` : ball;
}

const same = (a: VisualMaterialRecord, b: VisualMaterialRecord) => JSON.stringify(a) === JSON.stringify(b);

/** Visual Material (Render tab): a system material copied into the part, or one of the part edited, given to bodies or faces. */
export function VisualMaterialDialog() {
  const selection = useApp("selection");
  const document = useApp("document");
  const names = useApp("names");
  const doc = useApp("doc");
  const assembly = useApp("assembly");
  useApp("typeFilter");
  const inAssembly = (assembly?.components.length ?? 0) > 0;
  // A component takes a look of its own in the displayed assembly, so only while the assembly is the work part.
  const offersComponent = inAssembly && workPart() === null;
  const shipped = useLibrary();
  // Opened on faces, as from their right-click, the dialog takes faces.
  const [level, setLevel] = useState<Level>(() => (offersComponent ? "component" : selection.length > 0 && selection.every((target) => target.kind === "face") ? "face" : "body"));
  const [source, setSource] = useState<Source>("system");
  const [category, setCategory] = useState("");
  const [record, setRecord] = useState<VisualMaterialRecord | null>(null);
  const [original, setOriginal] = useState<VisualMaterialRecord | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const before = store.get().selectionPriority;
    return () => {
      app.setSelectionPriority(before);
      app.declareStepFilters(null);
    };
  }, []);
  useEffect(() => {
    if (!inAssembly && level !== "component") app.setSelectionPriority(level);
    app.declareStepFilters([level], level);
  }, [level, inAssembly]);
  const part = document?.visualMaterials ?? [];
  const records = source === "system" ? shipped : part;
  const categories = [...new Set(records.map((each) => each.category))];
  const visible = records.filter((each) => category === "" || each.category === category);
  const paths = level === "component" ? selection.flatMap((target) => (target.kind === "component" ? [target.path] : [])) : [];
  // Bodies and faces of the work part go to it through the displayed part; those of other component parts to their own part.
  const material = level === "body" ? app.selectedMaterialBodies() : { own: [], parts: [] };
  const bodies = material.own;
  const work = workPart();
  const ofParts = inAssembly && level === "face" ? selectedComponentFaces() : [];
  const faces = level !== "face" ? [] : inAssembly ? ofParts.filter((part) => part.doc === work?.doc).flatMap((part) => part.faces) : selection.flatMap((target) => (target.kind === "face" ? [names?.faces[target.id - 1] ?? ""] : [])).filter((name) => name !== "");
  const across: { doc: number; bodies?: string[]; faces?: string[] }[] = level === "body" ? material.parts : ofParts.filter((part) => part.doc !== work?.doc);
  const ownCount = level === "component" ? paths.length : level === "body" ? bodies.length : faces.length;
  const count = ownCount + across.reduce((sum, part) => sum + (part.bodies ?? part.faces ?? []).length, 0);
  const edited = record !== null && original !== null && !same(record, original);
  const inPart = (name: string) => part.some((each) => each.name === name);
  const used = (name: string) => (document?.bodies ?? []).some((body) => (body.visual?.source === "body" && body.visual.material?.name === name) || (body.visual?.faces ?? []).some((face) => face.material.name === name));

  const choose = (chosen: VisualMaterialRecord) => {
    setRecord(chosen);
    setOriginal(chosen);
    setError("");
  };
  const act = async (action: () => Promise<void>, status: string): Promise<boolean> => {
    setError("");
    let done = false;
    await app.run(async () => {
      try {
        await action();
        await app.refresh();
        store.set({ status });
        done = true;
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    });
    return done;
  };
  const what = () =>
    level === "component" ? (paths.length === 1 ? componentPathLabel(paths[0]!) : `${paths.length} components`) : level === "body" ? (count === 1 && bodies.length === 1 ? app.bodyLabel(bodies[0]!) : `${count} bodies`) : count === 1 ? "1 face" : `${count} faces`;
  const targets = () => (level === "body" ? { bodies } : { faces });
  // The displayed part takes `given` as a lone assignment does; other parts always the whole record, as they may not hold it.
  const assignAll = async (docOf: number, chosen: VisualMaterialRecord | null, given?: VisualMaterialRecord) => {
    if (level === "component") return app.engine.setOccurrencesDisplay(docOf, paths.map((path) => ({ path, visualMaterial: chosen })));
    if (ownCount > 0) await app.engine.assignVisualMaterial(docOf, targets(), chosen && chosen.name, given);
    for (const part of across) await app.engine.assignVisualMaterial(part.doc, part.bodies ? { bodies: part.bodies } : { faces: part.faces ?? [] }, chosen && chosen.name, chosen ?? undefined);
  };
  const previewKey = JSON.stringify([record, level === "body" ? bodies : [], level === "face" ? faces : []]);
  useEffect(() => {
    app.previewVisualMaterial(record && level !== "component" ? { bodies: level === "body" ? bodies : [], faces: level === "face" ? faces : [], record } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `previewKey` holds what the preview depends on
  }, [previewKey]);
  useEffect(() => () => app.previewVisualMaterial(null), []);
  const apply = () => {
    if (doc === null || record === null) return Promise.resolve(false);
    let name = record.name.trim();
    // A system material edited keeps its own name in the library: the part's copy takes the first free "<name> <n>".
    if (edited && source === "system" && shipped.some((each) => each.name === name)) name = freeName(name, [...shipped, ...part].map((each) => each.name));
    const given = edited || !inPart(name) ? { ...record, name } : undefined;
    const assigning = () => (count > 0 ? assignAll(doc, { ...record, name }, given) : app.engine.assignVisualMaterial(doc, {}, null, given));
    return act(assigning, count > 0 ? `${name} given to ${what()}` : `${name} saved in the part`).then((done) => {
      if (done) {
        setRecord({ ...record, name });
        setOriginal({ ...record, name });
        if (count > 0) {
          store.set({ selection: [] });
          app.syncHighlights();
        }
      }
      return done;
    });
  };
  const close = () => app.closePanel();
  const slider = (key: "roughness" | "metalness" | "transmission" | "clearcoat", label: string) =>
    record && (
      <Field label={label}>
        <span className="flex items-center gap-1">
          <input type="range" aria-label={label} min={0} max={1} step={0.01} value={record[key]} onChange={(event) => setRecord({ ...record, [key]: Number(event.target.value) })} className="w-28" />
          <span className="w-9 text-right text-xs tabular-nums">{record[key].toFixed(2)}</span>
        </span>
      </Field>
    );
  const tool = "rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px] enabled:hover:bg-[var(--hover)] disabled:opacity-40";
  return (
    <Dialog title="Visual Material" width={400} onClose={close} footer={<DialogButtons complete={record !== null && record.name.trim() !== "" && (count > 0 || edited)} onOk={() => void apply().then((done) => done && close())} onApply={() => void apply()} onCancel={close} />}>
      <Block title={t("Type Filter")}>
        <Choice<Level>
          label="Type Filter"
          value={level}
          onChange={setLevel}
          options={[
            ...(offersComponent ? ([["component", "Component"]] as [Level, string][]) : []),
            ["body", "Solid Body"],
            ["face", "Face"],
          ]}
        />
        <SelectionStep label={level === "component" ? "Select Component" : level === "body" ? "Select Body" : "Select Face"} count={count} active />
        <button type="button" disabled={count === 0 || doc === null} onClick={() => doc !== null && void act(() => assignAll(doc, null), `Visual material removed from ${what()}`)} className={`${tool} mx-1.5 mt-1`}>
          {t("Remove Material Assignment")}
        </button>
      </Block>
      <Block title="Material Palette">
        <Choice<Source> label="Palette" value={source} onChange={(value) => { setSource(value); setCategory(""); }} options={[["system", "System Materials"], ["part", "Materials in Part"]]} />
        <span className="flex px-1.5 pt-1">
          <select aria-label="Category" value={category} onChange={(event) => setCategory(event.target.value)} className={`${INPUT} w-40`}>
            <option value="">{t("All Categories")}</option>
            {categories.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </span>
        <div role="listbox" aria-label="Visual Materials" className="mx-1.5 mt-1 grid max-h-48 grid-cols-6 gap-1 overflow-y-auto border border-[var(--border)] p-1">
          {visible.map((each) => (
            <button
              type="button"
              role="option"
              key={each.name}
              aria-selected={original?.name === each.name}
              aria-label={each.name}
              title={`${each.name}${source === "part" && used(each.name) ? " (used)" : ""}`}
              onClick={() => choose(each)}
              className={`flex flex-col items-center rounded-[var(--radius-button)] p-0.5 ${original?.name === each.name ? "outline outline-2 outline-[var(--accent)]" : "hover:bg-[var(--hover)]"}`}
            >
              <span className="block h-9 w-9 rounded-full border border-[var(--border)]" style={{ background: swatch(each) }} />
              <span className="w-full truncate text-center text-[10px] leading-tight">{each.name}</span>
            </button>
          ))}
          {visible.length === 0 && <p className="col-span-6 p-1 text-xs text-[var(--text-dim)]">{source === "part" ? t("No material in the part") : t("Loading…")}</p>}
        </div>
        {source === "part" && (
          <span className="flex px-1.5 pt-1">
            <button type="button" disabled={original === null || !inPart(original.name) || doc === null} onClick={() => doc !== null && original && void act(() => app.engine.removeVisualMaterial(doc, original.name), `${original.name} deleted from the part`).then((done) => done && (setRecord(null), setOriginal(null)))} className={tool}>
              {t("Delete")}
            </button>
          </span>
        )}
      </Block>
      {record && (
        <Block title="Parameters">
          <Field label="Name">
            <input aria-label="Visual Material Name" value={record.name} onChange={(event) => setRecord({ ...record, name: event.target.value })} className={`${INPUT} w-44`} />
          </Field>
          <Field label="Color">
            <input aria-label="Color" type="color" value={hex(record.color)} onChange={(event) => setRecord({ ...record, color: fromHex(event.target.value) })} className="h-6 w-12" />
          </Field>
          {slider("roughness", "Roughness")}
          {slider("metalness", "Metallic Weight")}
          {slider("transmission", "Transparency")}
          {record.transmission > 0 && (
            <Field label="IOR">
              <input aria-label="IOR" type="number" min={1} max={3} step={0.01} value={record.ior} onChange={(event) => setRecord({ ...record, ior: Math.min(3, Math.max(1, Number(event.target.value) || 1)) })} className={`${INPUT} w-20 text-right`} />
            </Field>
          )}
          {slider("clearcoat", "Clearcoat Weight")}
          <Field label="Texture">
            <select
              aria-label="Texture"
              value={record.texture ?? ""}
              onChange={(event) => {
                const next = { ...record };
                delete next.texture;
                setRecord(event.target.value === "" ? next : { ...next, texture: event.target.value as SurfaceTexture });
              }}
              className={`${INPUT} w-32`}
            >
              <option value="">{t("None")}</option>
              {SURFACE_TEXTURES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          {edited && <p className="px-1.5 text-xs text-[var(--text-dim)]">{t("Edited: OK saves it in the part")}{source === "part" && original && inPart(original.name) && original.name === record.name.trim() ? t(", for every body and face that uses it") : ""}.</p>}
        </Block>
      )}
      {error && <Problem text={error} />}
    </Dialog>
  );
}
