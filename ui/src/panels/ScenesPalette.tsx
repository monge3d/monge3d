// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import { useState } from "react";
import * as app from "../app/controller";
import { useApp } from "../app/store";
import { AXIS_CHOICES, axisVector, type AxisChoice } from "../app/assemblyModel";
import { ENVIRONMENT_INTENSITIES, FLOOR_MATERIALS, floorNormal, GROUND_PLANES, hexToRgb, readFloor, rgbToHex, SCENES, scenePreset, type FloorSettings, type GroundPlane } from "../viewport/rendering";
import { Block, Check, Choice, CloseButton, Dialog, Field, INPUT, Problem, SelectionStep } from "./Dialog";
import { Icon } from "./icons";

const CATEGORIES = ["Studio", "Indoor", "Outdoor"] as const;
const INTENSITIES: [string, string][] = ENVIRONMENT_INTENSITIES.map((value) => [String(value), `${value * 100} %`]);

/** The axis a floor's vector lies along, or null for one picked off the axes. */
function axisOf(floor: FloorSettings): AxisChoice | null {
  const normal = floorNormal(floor);
  return AXIS_CHOICES.find(([axis]) => axisVector(axis).every((k, i) => Math.abs(k - normal[i]!) < 1e-9))?.[0] ?? null;
}

/**
 * Scene Preferences: every setting of the scene of Studio and Ray Traced Studio in one place, as the
 * reference's Scene Preferences gathers background, environment, shadows and ground; all kept with the part.
 */
export function ScenesPalette() {
  const studioScene = useApp("studioScene");
  const current = scenePreset(studioScene)?.name ?? null;
  const floor = readFloor(useApp("document")?.floor);
  const floorPicking = useApp("floorPicking");
  const [offset, setOffset] = useState(String(floor.offset ?? 0));
  const [roughness, setRoughness] = useState(String(floor.roughness));
  const [planeShown, setPlaneShown] = useState<GroundPlane>(floor.plane);
  const keepOffset = () => {
    const value = Number(offset.trim());
    if (offset.trim() !== "" && Number.isFinite(value) && value !== floor.offset) void app.setFloor({ offset: value });
  };
  const keepRoughness = () => {
    const value = Number(roughness.trim());
    if (roughness.trim() !== "" && value >= 0 && value <= 1 && value !== floor.roughness) void app.setFloor({ roughness: value });
  };
  const choosePlane = (plane: GroundPlane) => {
    setPlaneShown(plane);
    if (plane === "face" || plane === "vector") app.pickForFloor(plane);
    else {
      app.pickForFloor(null);
      void app.setFloor({ plane });
    }
  };
  const reverse = () => floor.normal && void app.setFloor({ normal: floor.normal.map((k) => -k || 0) as [number, number, number], offset: floor.offset === null ? null : -floor.offset });
  const problems = [floor.offset !== null && !Number.isFinite(Number(offset.trim())) ? "Offset must be a number" : null, !(Number(roughness.trim()) >= 0 && Number(roughness.trim()) <= 1) ? "Roughness must be from 0 to 1" : null].filter((problem): problem is string => problem !== null);
  const close = () => {
    app.pickForFloor(null);
    app.closePanel();
  };
  const custom = planeShown === "face" || planeShown === "vector";
  const held = floor.plane === planeShown && floor.normal !== null;
  return (
    // At the right of the graphics window, as Ray Traced Studio Preferences: the ray traced bar sits at its bottom left.
    <Dialog title="Scene Preferences" width={360} at={{ left: Math.max(12, (document.querySelector("main")?.clientWidth ?? 0) - 360 - 12), top: 12 }} onClose={close} footer={<CloseButton onClose={close} />}>
      {CATEGORIES.map((category) => (
        <Block key={category} title={category}>
          <div className="grid grid-cols-3 gap-1 px-1.5">
            {SCENES.filter((preset) => preset.category === category).map(({ name, thumbnail, swatch }) => (
              <button
                key={name}
                type="button"
                aria-label={name}
                aria-pressed={current === name}
                title={name}
                onClick={() => app.applyScene(name)}
                className={`flex flex-col items-stretch gap-0.5 rounded-[var(--radius-button)] border p-0.5 text-[11px] leading-tight hover:bg-[var(--hover)] ${current === name ? "border-[var(--accent)]" : "border-[var(--border)]"}`}
              >
                {thumbnail ? <img src={thumbnail} alt="" width={128} height={64} className="h-12 w-full object-cover" /> : <span data-swatch="" className="block h-12 w-full" style={{ background: swatch }} />}
                <span className="truncate">{name}</span>
              </button>
            ))}
          </div>
        </Block>
      ))}
      <Block title="Background">
        <Check label="Environment Background" checked={studioScene.background === "environment"} onChange={(shown) => app.setStudioScene({ background: shown ? "environment" : "window" })} />
      </Block>
      <Block title="Environment">
        <Field label="Intensity">
          <Choice label="Intensity" value={String(studioScene.environment)} options={INTENSITIES} onChange={(value) => app.setStudioScene({ environment: Number(value) })} />
        </Field>
        <Field label="Rotation">
          <input aria-label="Rotation" type="range" min={0} max={345} step={15} value={studioScene.rotation} onChange={(event) => app.setStudioScene({ rotation: Number(event.target.value) })} className="w-24" />
          <span className="w-10 text-right text-xs">{`${studioScene.rotation}°`}</span>
        </Field>
      </Block>
      <Block title="Shadows">
        <Check label="Ground Shadow" checked={studioScene.groundShadow} onChange={(groundShadow) => app.setStudioScene({ groundShadow })} />
      </Block>
      <Block title="Ground">
        <Check label="Ground Visibility" checked={floor.on} onChange={(on) => void app.setFloor({ on })} />
        <Field label="Ground Plane">
          <Choice label="Ground Plane" value={planeShown} options={GROUND_PLANES} onChange={choosePlane} />
        </Field>
        {custom && (
          <SelectionStep
            label={planeShown === "face" ? "Select Face or Plane" : "Specify Vector"}
            count={held ? 1 : 0}
            active={floorPicking === planeShown}
            onActivate={() => app.pickForFloor(planeShown === "face" ? "face" : "vector")}
            trailing={
              held && (
                <button type="button" aria-label="Reverse Direction" title={t("Reverse Direction")} onClick={reverse} className="rounded-[var(--radius-button)] p-0.5 text-[var(--dim)] hover:bg-[var(--hover)]">
                  <Icon name="reverse" size={15} />
                </button>
              )
            }
          />
        )}
        {planeShown === "vector" && (
          <Field label="Vector">
            <Choice label="Vector" value={axisOf(floor) ?? ("" as AxisChoice)} options={axisOf(floor) ? AXIS_CHOICES : [["" as AxisChoice, "Selected"], ...AXIS_CHOICES]} onChange={(axis) => void app.setFloor({ plane: "vector", normal: axisVector(axis), offset: null })} />
          </Field>
        )}
        <Check label="Fix Offset" checked={floor.offset !== null} onChange={(fixed) => void app.setFloor({ offset: fixed ? Number(offset) || 0 : null })} />
        {floor.offset !== null && (
          <Field label="Offset">
            <input aria-label="Offset" value={offset} onChange={(event) => setOffset(event.target.value)} onBlur={keepOffset} onKeyDown={(event) => event.key === "Enter" && keepOffset()} className={`${INPUT} w-24 text-right`} />
          </Field>
        )}
        <Field label="Ground Material">
          <Choice label="Ground Material" value={floor.material} options={FLOOR_MATERIALS} onChange={(material) => void app.setFloor({ material })} />
        </Field>
        {(floor.material === "glossy" || floor.material === "mirror") && (
          <Field label="Roughness">
            <input aria-label="Roughness" value={roughness} onChange={(event) => setRoughness(event.target.value)} onBlur={keepRoughness} onKeyDown={(event) => event.key === "Enter" && keepRoughness()} className={`${INPUT} w-24 text-right`} />
          </Field>
        )}
        {floor.material !== "shadowCatcher" && (
          <Field label="Ground Color">
            <input type="color" aria-label="Ground Color" value={rgbToHex(floor.color)} onChange={(event) => void app.setFloor({ color: hexToRgb(event.target.value) ?? floor.color })} className="h-6 w-12" />
          </Field>
        )}
      </Block>
      <Problem text={problems[0] ?? ""} />
    </Dialog>
  );
}
