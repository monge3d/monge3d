// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import * as animation from "../app/animation";
import { EASINGS, failedRuns, frameCount, frameTime, PATH_ORIENTATIONS, studyEnd, targetKey, type AnimationEffect, type AnimationTrack, type Easing, type PathOrientation } from "../app/animationModel";
import { Block, BUTTON_PRIMARY, BUTTON_SECONDARY, BUTTON_TEXT, Check, Choice, Dialog, Field, INPUT, Problem } from "./Dialog";
import { Icon } from "./icons";
import { useApp } from "../app/store";
import { t } from "../i18n/i18n";

const SPEEDS: [string, string][] = [["0.25", "0.25 x"], ["0.5", "0.5 x"], ["1", "1 x"], ["2", "2 x"], ["4", "4 x"]];

/** A number typed in a field: kept as text while it is not one, so that typing "-" or "1." is not undone. */
function NumberField({ label, value, onChange, width = "w-14", disabled }: { label: string; value: number; onChange(value: number): void; width?: string; disabled?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      aria-label={label}
      disabled={disabled}
      value={text ?? String(value)}
      onChange={(event) => {
        setText(event.target.value);
        const typed = Number(event.target.value);
        if (event.target.value.trim() !== "" && Number.isFinite(typed)) onChange(typed);
      }}
      onBlur={() => setText(null)}
      className={`${INPUT} ${width} text-right`}
    />
  );
}

function TrackRow({ track, index, busy }: { track: AnimationTrack; index: number; busy: boolean }) {
  const edit = (patch: Partial<AnimationTrack>) => animation.editTrack(index, patch);
  const label = animation.trackLabel(track);
  return (
    <div role="row" aria-label={`Track ${index + 1}`} className="flex flex-col gap-1 border-b border-[var(--border)] py-1.5 last:border-b-0">
      <div className="flex items-center justify-between gap-1">
        <span className="truncate text-[13px]" title={label}>{index + 1}. {label}</span>
        <button type="button" aria-label={`Remove Track ${index + 1}`} title={t("Remove the track")} disabled={busy} className={BUTTON_TEXT} onClick={() => animation.removeTrack(index)}>
          <Icon name="cancel" size={14} />
        </button>
      </div>
      <div className="grid grid-cols-[auto_1fr_auto_1fr] items-center gap-x-1.5 gap-y-1 text-xs text-[var(--muted)]">
        <span>{t("From")}</span>
        <NumberField label={`From ${index + 1}`} value={track.from} onChange={(from) => edit({ from })} disabled={busy} />
        <span>{t("To")}</span>
        <NumberField label={`To ${index + 1}`} value={track.to} onChange={(to) => edit({ to })} disabled={busy} />
        <span>{t("Start")}</span>
        <NumberField label={`Start ${index + 1}`} value={track.start} onChange={(start) => edit({ start })} disabled={busy} />
        <span>{t("Duration")}</span>
        <NumberField label={`Duration ${index + 1}`} value={track.duration} onChange={(duration) => edit({ duration })} disabled={busy} />
      </div>
      <div className="flex items-center justify-between gap-1">
        <Check label="Back and Forth" checked={track.backAndForth ?? false} onChange={(backAndForth) => edit({ backAndForth })} />
        <Choice label={`Easing ${index + 1}`} value={track.easing ?? "linear"} options={EASINGS} onChange={(easing: Easing) => edit({ easing })} disabled={busy} />
      </div>
    </div>
  );
}

const EFFECT_KINDS: [AnimationEffect["kind"], string][] = [["move", "Move"], ["translucency", "Translucency"], ["colour", "Color"], ["path", "Along Path"], ["section", "Section"]];
const kindName = (kind: AnimationEffect["kind"]) => EFFECT_KINDS.find(([each]) => each === kind)![1];
const targetName = (effect: AnimationEffect) => animation.effectTargets().find((each) => each.key === targetKey(effect))?.name ?? (effect.kind === "section" ? "" : (effect.body ?? `Component ${effect.component}`));
const effectLabel = (effect: AnimationEffect) => `${targetName(effect)} ${kindName(effect.kind)}`.trim();

function Direction({ direction, n, onChange, busy }: { direction: [number, number, number]; n: number; onChange(direction: [number, number, number]): void; busy: boolean }) {
  return (
    <div className="flex items-center gap-1 text-xs text-[var(--muted)]">
      {(["X", "Y", "Z"] as const).map((axis, k) => (
        <span key={axis} className="flex items-center gap-1">
          {axis}
          <NumberField label={`${axis} ${n}`} value={direction[k]!} width="w-10" onChange={(value) => onChange(direction.map((each, j) => (j === k ? value : each)) as [number, number, number])} disabled={busy} />
        </span>
      ))}
    </div>
  );
}

function EffectRow({ effect, index, busy }: { effect: AnimationEffect; index: number; busy: boolean }) {
  const edit = (patch: Partial<AnimationEffect>) => animation.editEffect(index, patch);
  const n = index + 1;
  const colour = (label: string, value: string, onChange: (value: string) => void) => <input type="color" aria-label={label} value={value} disabled={busy} onChange={(event) => onChange(event.target.value)} className="h-6 w-full cursor-pointer rounded-[var(--radius-field)] border border-[var(--border)] bg-[var(--panel)] disabled:opacity-60" />;
  return (
    <div role="row" aria-label={`Effect ${n}`} className="flex flex-col gap-1 border-b border-[var(--border)] py-1.5 last:border-b-0">
      <div className="flex items-center justify-between gap-1">
        <span className="truncate text-[13px]">{n}. {effectLabel(effect)}</span>
        <button type="button" aria-label={`Remove Effect ${n}`} title={t("Remove the effect")} disabled={busy} className={BUTTON_TEXT} onClick={() => animation.removeEffect(index)}>
          <Icon name="cancel" size={14} />
        </button>
      </div>
      <div className="grid grid-cols-[auto_1fr_auto_1fr] items-center gap-x-1.5 gap-y-1 text-xs text-[var(--muted)]">
        {effect.kind === "move" && (
          <>
            <span>{t("Distance")}</span>
            <NumberField label={`Distance ${n}`} value={effect.distance} onChange={(distance) => edit({ distance })} disabled={busy} />
            <span>{t("Spin")}</span>
            <NumberField label={`Spin ${n}`} value={effect.spin} onChange={(spin) => edit({ spin })} disabled={busy} />
          </>
        )}
        {effect.kind === "translucency" && (
          <>
            <span>{t("From")}</span>
            <NumberField label={`Translucency From ${n}`} value={effect.from} onChange={(from) => edit({ from })} disabled={busy} />
            <span>{t("To")}</span>
            <NumberField label={`Translucency To ${n}`} value={effect.to} onChange={(to) => edit({ to })} disabled={busy} />
          </>
        )}
        {effect.kind === "colour" && (
          <>
            <span>{t("From")}</span>
            {colour(`Color From ${n}`, effect.from, (from) => edit({ from } as Partial<AnimationEffect>))}
            <span>{t("To")}</span>
            {colour(`Color To ${n}`, effect.to, (to) => edit({ to } as Partial<AnimationEffect>))}
          </>
        )}
        {effect.kind === "section" && (
          <>
            <span>{t("From")}</span>
            <NumberField label={`Section From ${n}`} value={effect.from} onChange={(from) => edit({ from })} disabled={busy} />
            <span>{t("To")}</span>
            <NumberField label={`Section To ${n}`} value={effect.to} onChange={(to) => edit({ to })} disabled={busy} />
          </>
        )}
        <span>{t("Start")}</span>
        <NumberField label={`Effect Start ${n}`} value={effect.start} onChange={(start) => edit({ start })} disabled={busy} />
        <span>{t("Duration")}</span>
        <NumberField label={`Effect Duration ${n}`} value={effect.duration} onChange={(duration) => edit({ duration })} disabled={busy} />
      </div>
      {(effect.kind === "move" || effect.kind === "section") && <Direction direction={effect.direction} n={n} busy={busy} onChange={(direction) => edit({ direction })} />}
      {effect.kind === "path" && (
        <div className="flex items-center justify-between gap-1">
          <Choice label={`Orientation ${n}`} value={effect.orientation} options={PATH_ORIENTATIONS} onChange={(orientation: PathOrientation) => edit({ orientation } as Partial<AnimationEffect>)} disabled={busy} />
          <button type="button" className={BUTTON_TEXT} disabled={busy} onClick={() => animation.retakePath(index)}>{t("Path from Selection")}</button>
        </div>
      )}
      <div className="flex items-center justify-between gap-1">
        <Check label="Back and Forth" checked={effect.backAndForth ?? false} onChange={(backAndForth) => edit({ backAndForth })} />
        <Choice label={`Effect Easing ${n}`} value={effect.easing ?? "linear"} options={EASINGS} onChange={(easing: Easing) => edit({ easing })} disabled={busy} />
      </div>
    </div>
  );
}

function Effects({ busy }: { busy: boolean }) {
  const { study } = animation.useAnimation();
  const targets = animation.effectTargets();
  const [chosen, setChosen] = useState("");
  const [kind, setKind] = useState<AnimationEffect["kind"]>("move");
  const target = targets.find((each) => each.key === chosen) ?? targets[0];
  const section = kind === "section";
  return (
    <Block title="Effects">
      <div className="flex items-center gap-1">
        <Choice label="Effect" value={kind} options={EFFECT_KINDS} onChange={(value: AnimationEffect["kind"]) => setKind(value)} disabled={busy} />
        <select aria-label="Object" value={section ? "" : (target?.key ?? "")} disabled={busy || section} onChange={(event) => setChosen(event.target.value)} className={`${INPUT} min-w-0 flex-1`}>
          {section && <option value="" />}
          {targets.map((each) => (
            <option key={each.key} value={each.key}>{each.name}</option>
          ))}
        </select>
      </div>
      <button type="button" className={`${BUTTON_SECONDARY} self-start`} disabled={busy || (!section && !target)} onClick={() => animation.addEffect(section ? null : target!.target, kind)}>{t("Add Effect")}</button>
      <div role="table" aria-label="Effects">
        {(study.effects ?? []).map((effect, index) => (
          <EffectRow key={index} effect={effect} index={index} busy={busy} />
        ))}
      </div>
    </Block>
  );
}

function Camera({ busy }: { busy: boolean }) {
  const { study } = animation.useAnimation();
  return (
    <Block title="Camera">
      <button type="button" className={`${BUTTON_SECONDARY} self-start`} disabled={busy} onClick={animation.addCameraKey}>{t("Add Key")}</button>
      <div role="table" aria-label="Camera Keys">
        {(study.camera ?? []).map((key, index) => (
          <div key={index} role="row" aria-label={`Key ${index + 1}`} className="flex items-center gap-1.5 py-0.5 text-xs text-[var(--muted)]">
            <span>{index + 1}.</span>
            <NumberField label={`Key Time ${index + 1}`} value={key.time} onChange={(time) => animation.editCameraKey(index, { time })} disabled={busy} />
            <span className="w-3">s</span>
            <Choice label={`Key Easing ${index + 1}`} value={key.easing ?? "linear"} options={EASINGS} onChange={(easing: Easing) => animation.editCameraKey(index, { easing })} disabled={busy} />
            <button type="button" aria-label={`Remove Key ${index + 1}`} title={t("Remove the key")} disabled={busy} className={`${BUTTON_TEXT} ml-auto`} onClick={() => animation.removeCameraKey(index)}>
              <Icon name="cancel" size={14} />
            </button>
          </div>
        ))}
      </div>
    </Block>
  );
}

type Dragged = { list: "tracks" | "effects"; index: number; how: "move" | "end" } | { list: "camera"; index: number };

/**
 * The tracks and effects as bars and the camera keys as marks over the duration of the study, the failed frames in red,
 * and the frame shown. A bar is dragged to move it and by its end to stretch it, a mark to move it; elsewhere a drag
 * scrubs through the frames computed.
 */
function Timeline({ busy }: { busy: boolean }) {
  const state = animation.useAnimation();
  const { study, frames, current, phase } = state;
  const total = Math.max(study.duration, studyEnd(study), 1e-9);
  const count = frameCount(study);
  const at = (time: number) => `${Math.min(100, (time / total) * 100)}%`;
  const drag = useRef<{ what: Dragged; x: number; width: number; total: number; from: { start: number; duration: number } } | null>(null);
  const scrubbing = useRef(false);
  const scrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    animation.seek(((event.clientX - box.left) / box.width) * (count - 1));
  };
  const grab = (what: Dragged, from: { start: number; duration: number }) => (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (busy) return;
    const width = event.currentTarget.closest("[role=slider]")!.getBoundingClientRect().width;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { what, x: event.clientX, width, total, from };
  };
  const handlers = {
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      const held = drag.current;
      if (held) animation.dragOnTimeline(held.what, held.from, ((event.clientX - held.x) / held.width) * held.total);
    },
    onPointerUp: () => void (drag.current = null),
  };
  const bar = (list: "tracks" | "effects", index: number, span: { start: number; duration: number }, label: string, colour: string) => (
    <div key={`${list}${index}`} className="relative my-0.5 h-2.5">
      <div aria-label={`Timeline ${list === "tracks" ? "Track" : "Effect"} ${index + 1}`} title={label} className={`absolute h-full cursor-grab rounded-[var(--radius-field)] ${colour} opacity-80`} style={{ left: at(span.start), width: `calc(${at(span.duration)} - 1px)` }} onPointerDown={grab({ list, index, how: "move" }, span)} {...handlers}>
        <div aria-label={`End of ${list === "tracks" ? "Track" : "Effect"} ${index + 1}`} className="absolute top-0 right-0 h-full w-1.5 cursor-ew-resize" onPointerDown={grab({ list, index, how: "end" }, span)} {...handlers} />
      </div>
    </div>
  );
  return (
    <div
      role="slider"
      aria-label="Timeline"
      aria-valuemin={0}
      aria-valuemax={count - 1}
      aria-valuenow={current}
      tabIndex={0}
      className="relative select-none rounded-[var(--radius-field)] bg-[var(--inset)] px-0 py-1"
      onPointerDown={(event) => {
        if (phase !== "ready") return;
        event.currentTarget.setPointerCapture(event.pointerId);
        scrubbing.current = true;
        scrub(event);
      }}
      onPointerMove={(event) => {
        if (scrubbing.current && phase === "ready") scrub(event);
      }}
      onPointerUp={() => void (scrubbing.current = false)}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") animation.step(1);
        if (event.key === "ArrowLeft") animation.step(-1);
      }}
    >
      {study.tracks.map((track, index) => bar("tracks", index, track, `${index + 1}. ${animation.trackLabel(track)}`, "bg-[var(--copper)]"))}
      {(study.effects ?? []).map((effect, index) => bar("effects", index, effect, `${index + 1}. ${effectLabel(effect)}`, "bg-[var(--muted)]"))}
      {(study.camera ?? []).length > 0 && (
        <div className="relative my-0.5 h-2.5">
          {(study.camera ?? []).map((key, index) => (
            <div key={index} aria-label={`Timeline Key ${index + 1}`} title={`${key.time.toFixed(2)} s`} className="absolute top-0 h-2.5 w-2.5 -translate-x-1/2 rotate-45 cursor-grab bg-[var(--text)]" style={{ left: at(key.time) }} onPointerDown={grab({ list: "camera", index }, { start: key.time, duration: 0 })} {...handlers} />
          ))}
        </div>
      )}
      {failedRuns(frames).map(([first, last]) => (
        <div key={first} aria-label={`Frames ${first + 1} to ${last + 1} failed`} title={frames[first]?.error} className="absolute bottom-0 h-1.5 bg-[var(--error)]" style={{ left: at(frameTime(study, first)), width: `max(2px, ${at(frameTime(study, last - first + 1))})` }} />
      ))}
      {phase === "ready" && <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--text)]" style={{ left: at(frameTime(study, current)) }} />}
    </div>
  );
}

function Transport() {
  const { phase, playing, current, frames, loop, speed, study } = animation.useAnimation();
  const ready = phase === "ready";
  const button = (name: "stepBack" | "play" | "pause" | "stepForward", label: string, action: () => void) => (
    <button type="button" aria-label={label} title={label} disabled={!ready} className={BUTTON_TEXT} onClick={action}>
      <Icon name={name} size={16} />
    </button>
  );
  return (
    <>
      <div className="flex items-center gap-0.5">
        <button type="button" aria-label="Go to Beginning" title={t("Go to Beginning")} disabled={!ready} className={`${BUTTON_TEXT} text-xs`} onClick={() => animation.seek(0)}>|&lt;</button>
        {button("stepBack", "Step Back", () => animation.step(-1))}
        {playing ? button("pause", "Pause", animation.pause) : button("play", "Play", animation.play)}
        {button("stepForward", "Step", () => animation.step(1))}
        <button type="button" aria-label="Go to End" title={t("Go to End")} disabled={!ready} className={`${BUTTON_TEXT} text-xs`} onClick={() => animation.seek(frames.length - 1)}>&gt;|</button>
        <span className="ml-auto text-xs tabular-nums text-[var(--muted)]" aria-label="Frame">
          {ready ? `${current + 1} / ${frames.length}  ${frameTime(study, current).toFixed(2)} s` : ""}
        </span>
      </div>
      <Check label="Loop" checked={loop} onChange={animation.setLoop} />
      <Field label="Speed">
        <Choice label="Speed" value={String(speed)} options={SPEEDS} onChange={(value) => animation.setSpeed(Number(value))} />
      </Field>
      {ready && frames[current]?.error && <Problem text={`Frame ${current + 1}: ${frames[current]!.error}`} />}
    </>
  );
}

/** Tools > Animation: tracks that drive expressions or constraints over time, computed once, then played from what was computed. */
export function AnimationDialog() {
  const state = animation.useAnimation();
  const { study, choices, phase, progress, problem } = state;
  const [adding, setAdding] = useState("0");
  const computing = phase === "computing";
  useApp("assembly");
  useApp("names");
  useApp("document");
  const kept = animation.keptStudies();
  return (
    <Dialog title="Animation" icon="animation" width={330} onClose={animation.closeAnimation} footer={
      <div className="flex w-full items-center justify-end gap-1.5">
        <button type="button" className={BUTTON_SECONDARY} disabled={computing} onClick={() => void animation.saveStudy()}>{t("Save")}</button>
        <button type="button" className={BUTTON_SECONDARY} onClick={animation.closeAnimation}>{t("Close")}</button>
      </div>
    }>
      <Block title="Study">
        <div className="flex items-center gap-1">
          <select aria-label="Study" value={state.kept ?? ""} disabled={computing} onChange={(event) => animation.chooseStudy(event.target.value)} className={`${INPUT} min-w-0 flex-1`}>
            {state.kept === null && <option value="">{study.name}</option>}
            {kept.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
          <button type="button" className={BUTTON_TEXT} disabled={computing} onClick={animation.newStudy}>{t("New")}</button>
          <button type="button" className={BUTTON_TEXT} disabled={computing || state.kept === null || state.kept === study.name.trim()} onClick={() => void animation.renameStudy()}>{t("Rename")}</button>
          <button type="button" className={BUTTON_TEXT} disabled={computing || state.kept === null} onClick={() => void animation.deleteStudy()}>{t("Delete")}</button>
        </div>
        <Field label="Name">
          <input aria-label="Name" value={study.name} disabled={computing} onChange={(event) => animation.editStudy({ name: event.target.value })} className={`${INPUT} w-32`} />
        </Field>
        <Field label="Frames per Second">
          <NumberField label="Frames per Second" value={study.fps} onChange={(fps) => animation.editStudy({ fps })} disabled={computing} />
        </Field>
        <Field label="Duration">
          <span className="flex items-center gap-1">
            <NumberField label="Duration" value={study.duration} onChange={(duration) => animation.editStudy({ duration })} disabled={computing} />
            <span className="w-6 text-xs text-[var(--text-dim)]">s</span>
          </span>
        </Field>
      </Block>
      <Block title="Tracks">
        <div className="flex items-center gap-1">
          <select aria-label="Driven Value" value={adding} disabled={computing || choices.length === 0} onChange={(event) => setAdding(event.target.value)} className={`${INPUT} min-w-0 flex-1`}>
            {choices.length === 0 && <option value="0">{t("No expression or constraint to drive")}</option>}
            {choices.map((choice, index) => (
              <option key={index} value={String(index)}>{choice.label}</option>
            ))}
          </select>
          <button type="button" className={BUTTON_SECONDARY} disabled={computing || !choices[Number(adding)]} onClick={() => animation.addTrack(choices[Number(adding)]!)}>{t("Add Track")}</button>
        </div>
        <div role="table" aria-label="Tracks">
          {study.tracks.map((track, index) => (
            <TrackRow key={index} track={track} index={index} busy={computing} />
          ))}
        </div>
        {study.tracks.length > 1 && (
          <div className="flex gap-1">
            <button type="button" className={BUTTON_TEXT} disabled={computing} onClick={() => animation.arrangeTracks("sequence")}>{t("In Sequence")}</button>
            <button type="button" className={BUTTON_TEXT} disabled={computing} onClick={() => animation.arrangeTracks("parallel")}>{t("In Parallel")}</button>
          </div>
        )}
      </Block>
      <Effects busy={computing} />
      <Camera busy={computing} />
      <Block title="Timeline">
        <Timeline busy={computing} />
        <div className="flex items-center gap-1.5">
          {computing ? (
            <>
              <progress aria-label="Computing" value={progress} max={1} className="h-2 flex-1" />
              <button type="button" className={BUTTON_SECONDARY} onClick={animation.cancelAnimation}>{t("Cancel")}</button>
            </>
          ) : (
            <button type="button" className={BUTTON_PRIMARY} disabled={study.tracks.length === 0 && !study.camera?.length && !study.effects?.length} onClick={() => void animation.computeAnimation()}>
              {phase === "ready" ? t("Compute Again") : t("Compute")}
            </button>
          )}
          <span className="text-xs text-[var(--muted)]">{frameCount(study)} {t("frames")}</span>
        </div>
        <Transport />
      </Block>
      <Problem text={problem} />
    </Dialog>
  );
}
