// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import { useState } from "react";
import * as app from "../app/controller";
import { useApp } from "../app/store";
import { EXPOSURES, formatDuration, MAX_IMAGE_SAMPLES, parseTimeLimit, RENDER_QUALITIES, RENDER_SCALES, windowPreset, windowQuality, type RayTraceSettings, type RenderQuality } from "../render/rayTraceScene";
import { Block, Check, Choice, CloseButton, Dialog, Field, INPUT, Problem } from "./Dialog";
import { GraphicsCardBlock } from "./GraphicsCardBlock";

const DURATIONS: [RayTraceSettings["duration"], string][] = [["samples", "Number of Samples"], ["time", "Time Limited"]];
const SCALES: [string, string][] = RENDER_SCALES.map((scale) => [String(scale), `${scale * 100} %`]);
const STOPS: [string, string][] = EXPOSURES.map((stops) => [String(stops), stops === 0 ? "0 EV" : `${stops > 0 ? "+" : ""}${stops} EV`]);

/** Ray Traced Studio Preferences: applied as they are changed, the samples starting again when what they trace changes. */
export function RayTracePreferencesDialog() {
  const settings = useApp("rayTraceSettings");
  const [texts, setTexts] = useState({ samples: String(settings.samples), timeLimit: formatDuration(settings.timeLimit), bounces: String(settings.bounces) });
  const whole = (text: string, low: number, high: number) => (/^\d+$/.test(text.trim()) && Number(text) >= low && Number(text) <= high ? Number(text) : null);
  const problems = [
    settings.duration === "samples" && whole(texts.samples, 1, MAX_IMAGE_SAMPLES) === null ? `Samples must be a whole number from 1 to ${MAX_IMAGE_SAMPLES}` : null,
    settings.duration === "time" && parseTimeLimit(texts.timeLimit) === null ? "Time Limit must be from 00:00:01 to 23:59:59, as HH:MM:SS" : null,
    whole(texts.bounces, 1, 32) === null ? "Maximum Bounces must be a whole number from 1 to 32" : null,
  ].filter((problem): problem is string => problem !== null);
  const type = (key: keyof typeof texts, text: string) => {
    setTexts((kept) => ({ ...kept, [key]: text }));
    const value = key === "timeLimit" ? parseTimeLimit(text) : whole(text, 1, key === "samples" ? MAX_IMAGE_SAMPLES : 32);
    if (value !== null) app.setRayTraceSettings(key === "samples" ? { samples: value } : key === "timeLimit" ? { timeLimit: value } : { bounces: value });
  };
  const close = app.closePanel;
  const quality = windowQuality(settings);
  const chooseQuality = (chosen: RenderQuality) => {
    if (chosen === "custom") return;
    const preset = windowPreset(chosen);
    setTexts((kept) => ({ ...kept, samples: String(preset.samples), bounces: String(preset.bounces) }));
    app.setRayTraceSettings(preset);
  };
  return (
    // At the right of the graphics window: the bar with Pause, Restart and Preferences sits at its bottom left.
    <Dialog title="Ray Traced Studio Preferences" width={340} at={{ left: Math.max(12, (document.querySelector("main")?.clientWidth ?? 0) - 340 - 12), top: 12 }} onClose={close} footer={<CloseButton onClose={close} />}>
      <Block title="Quality">
        <Field label="Quality">
          <Choice label="Quality" value={quality} options={RENDER_QUALITIES} onChange={chooseQuality} />
        </Field>
      </Block>
      <Block title={t("Render Duration")}>
        <Field label="Render Duration">
          <Choice label="Render Duration" value={settings.duration} options={DURATIONS} onChange={(duration) => app.setRayTraceSettings({ duration })} />
        </Field>
        {settings.duration === "samples" ? (
          <Field label="Samples">
            <input aria-label="Samples" inputMode="numeric" value={texts.samples} onChange={(event) => type("samples", event.target.value)} className={`${INPUT} w-24 text-right`} />
          </Field>
        ) : (
          <Field label="Time Limit">
            <input aria-label="Time Limit" placeholder={t("HH:MM:SS")} value={texts.timeLimit} onChange={(event) => type("timeLimit", event.target.value)} className={`${INPUT} w-24 text-right`} />
          </Field>
        )}
        <Check label="Stop at Target" checked={settings.stopAtTarget} onChange={(stopAtTarget) => app.setRayTraceSettings({ stopAtTarget })} />
      </Block>
      <Block title="Sampling">
        <Field label="Maximum Bounces">
          <input aria-label="Maximum Bounces" inputMode="numeric" value={texts.bounces} onChange={(event) => type("bounces", event.target.value)} className={`${INPUT} w-24 text-right`} />
        </Field>
        <Field label="Render Scale">
          <Choice label="Render Scale" value={String(settings.renderScale)} options={SCALES} onChange={(scale) => app.setRayTraceSettings({ renderScale: Number(scale) })} />
        </Field>
        <Check label="Denoiser" checked={settings.denoise} onChange={(denoise) => app.setRayTraceSettings({ denoise })} />
      </Block>
      <Block title="Scene">
        <Field label="Exposure">
          <Choice label="Exposure" value={String(settings.exposure)} options={STOPS} onChange={(stops) => app.setRayTraceSettings({ exposure: Number(stops) })} />
        </Field>
        <div className="flex justify-end px-1.5">
          <button type="button" onClick={() => app.openPanel("scenes")} className="rounded-[var(--radius-button)] border border-[var(--border)] px-2 py-0.5 text-[13px] hover:bg-[var(--hover)]">
            {t("Scene Preferences")}
          </button>
        </div>
      </Block>
      <GraphicsCardBlock />
      <Problem text={problems[0] ?? ""} />
    </Dialog>
  );
}
