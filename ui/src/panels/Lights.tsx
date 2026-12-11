// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import { useEffect, useState } from "react";
import * as app from "../app/controller";
import { useApp } from "../app/store";
import { LIGHT_KINDS, newLight, readLights, type LightKind, type SceneLight } from "../viewport/lights";
import { hexToRgb, rgbToHex } from "../viewport/rendering";
import { Block, BUTTON_SECONDARY, Choice, Dialog, DialogButtons, Field, INPUT, Problem } from "./Dialog";

const FIXED: [SceneLight["fixed"], string][] = [
  ["observer", "Fixed to Observer"],
  ["part", "Fixed to Part"],
];

/** A number typed in a field, given on once it reads as one within its range. */
function NumberText({ label, value, low = -Infinity, high = Infinity, onChange }: { label: string; value: number; low?: number; high?: number; onChange(value: number): void }) {
  // Shown to three decimals, as typed afterwards: a placed light's coordinates carry the whole float.
  const [text, setText] = useState(String(Math.round(value * 1000) / 1000));
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        const number = Number(event.target.value);
        if (event.target.value.trim() !== "" && Number.isFinite(number) && number >= low && number <= high) onChange(number);
      }}
      className={`${INPUT} w-16 text-right`}
    />
  );
}

function Triple({ label, value, onChange }: { label: string; value: [number, number, number]; onChange(value: [number, number, number]): void }) {
  return (
    <Field label={label}>
      <div className="flex gap-1">
        {(["X", "Y", "Z"] as const).map((axis, k) => (
          <NumberText key={axis} label={`${label} ${axis}`} value={value[k]!} onChange={(number) => onChange(value.map((each, j) => (j === k ? number : each)) as [number, number, number])} />
        ))}
      </div>
    </Field>
  );
}

/** Lights, Render tab: the user lights of Studio kept with the part, seen in the window as they are edited. */
export function LightsDialog() {
  const document = useApp("document");
  const [lights, setLights] = useState<SceneLight[]>(() => readLights(document?.lights));
  const [selected, setSelected] = useState(0);
  const [kind, setKind] = useState<LightKind>("distant");
  const [saving, setSaving] = useState(false);
  useEffect(() => app.previewLights(lights), [lights]);
  useEffect(() => app.showKeptLights, []);
  const current = lights[selected];
  const names = lights.map(({ name }) => name.trim().toLowerCase());
  const problem = names.some((name) => name === "") ? "Name every light" : names.some((name, k) => names.indexOf(name) !== k) ? "Two lights have the same name" : null;
  const change = (patch: Partial<SceneLight>) => setLights((kept) => kept.map((light, k) => (k === selected ? { ...light, ...patch } : light)));
  const add = (light: SceneLight) => {
    setLights((kept) => [...kept, light]);
    setSelected(lights.length);
  };
  const cancel = app.closePanel;
  const save = async (close: boolean) => {
    setSaving(true);
    const saved = await app.saveLights(lights.map((light) => ({ ...light, name: light.name.trim() })));
    setSaving(false);
    if (saved && close) app.closePanel();
  };
  const retype = (next: LightKind) =>
    setLights((kept) =>
      kept.map((light, k) => {
        if (k !== selected) return light;
        const { cone, width, height, ...rest } = light;
        const made: SceneLight = { ...rest, kind: next };
        if (next === "spot") made.cone = cone ?? 40;
        if (next === "area") [made.width, made.height] = [width ?? 100, height ?? 100];
        return made;
      }),
    );
  return (
    <Dialog
      title="Lights"
      width={380}
      onClose={cancel}
      footer={<DialogButtons complete={problem === null && !saving} onOk={() => void save(true)} onApply={() => void save(false)} onCancel={cancel} />}
    >
      <Block title="Lights">
        <div role="listbox" aria-label="Lights" className="mx-1.5 max-h-40 overflow-y-auto border border-[var(--border)]">
          {lights.map((light, k) => (
            <div key={k} role="option" aria-selected={k === selected} onClick={() => setSelected(k)} className={`flex items-center gap-2 px-1.5 py-0.5 text-[13px] ${k === selected ? "bg-[var(--chip-hover)]" : ""}`}>
              <input type="checkbox" aria-label={`${light.name} On`} checked={light.on} onChange={(event) => setLights((kept) => kept.map((each, j) => (j === k ? { ...each, on: event.target.checked } : each)))} className="accent-[var(--copper)]" />
              <span className="flex-1 truncate">{light.name}</span>
              <span className="text-[var(--dim)]">{LIGHT_KINDS.find(([each]) => each === light.kind)?.[1]}</span>
            </div>
          ))}
        </div>
        <div className="mx-1.5 mt-1 flex items-center gap-1">
          <Choice<LightKind> label="New Light Type" value={kind} options={LIGHT_KINDS} onChange={(next) => setKind(next)} />
          <button type="button" className={BUTTON_SECONDARY} onClick={() => add(newLight(kind, lights, app.lightSpan()))}>
            {t("New")}
          </button>
          <button type="button" className={BUTTON_SECONDARY} disabled={!current} onClick={() => current && add({ ...current, name: newLight(current.kind, lights, 1).name })}>
            {t("Copy")}
          </button>
          <button
            type="button"
            className={BUTTON_SECONDARY}
            disabled={!current}
            onClick={() => {
              setLights((kept) => kept.filter((_, k) => k !== selected));
              setSelected((k) => Math.max(0, Math.min(k, lights.length - 2)));
            }}
          >
            {t("Delete")}
          </button>
        </div>
      </Block>
      {current && (
        <Block title="Light" key={selected}>
          <Field label="Name">
            <input aria-label="Name" value={current.name} onChange={(event) => change({ name: event.target.value })} className={`${INPUT} w-40`} />
          </Field>
          <Field label="Type">
            <Choice label="Type" value={current.kind} options={LIGHT_KINDS} onChange={retype} />
          </Field>
          <Field label="Color">
            <input type="color" aria-label="Color" value={rgbToHex(current.color)} onChange={(event) => change({ color: hexToRgb(event.target.value) ?? current.color })} className="h-7 w-16" />
          </Field>
          <Field label="Intensity">
            <NumberText label="Intensity" value={current.intensity} low={0} high={1} onChange={(intensity) => change({ intensity })} />
          </Field>
          <Field label="Position">
            <Choice label="Position" value={current.fixed} options={FIXED} onChange={(fixed) => change({ fixed })} />
          </Field>
          <Triple label={current.kind === "distant" ? "Source" : "Location"} value={current.position} onChange={(position) => change({ position })} />
          <Triple label="Target" value={current.target} onChange={(target) => change({ target })} />
          {current.kind === "spot" && (
            <Field label="Cone Angle">
              <NumberText label="Cone Angle" value={current.cone ?? 40} low={1} high={179} onChange={(cone) => change({ cone })} />
            </Field>
          )}
          {current.kind === "area" && (
            <>
              <Field label="Width">
                <NumberText label="Width" value={current.width ?? 100} low={1e-6} onChange={(width) => change({ width })} />
              </Field>
              <Field label="Height">
                <NumberText label="Height" value={current.height ?? 100} low={1e-6} onChange={(height) => change({ height })} />
              </Field>
            </>
          )}
        </Block>
      )}
      {problem && <Problem text={problem} />}
    </Dialog>
  );
}
