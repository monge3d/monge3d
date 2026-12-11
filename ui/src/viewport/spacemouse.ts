// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A 3Dconnexion SpaceMouse read through WebHID, without its driver: decoding of the raw HID input
 * reports, dead zone, sensitivity and the camera motion they ask for. Nothing here touches the
 * browser or the scene, so that it can be tested with synthetic reports.
 *
 * Report layout, as read by Open CASCADE (`WNT_HIDSpaceMouse`) and spacenavd: report 1 holds the
 * translation as three little-endian int16, report 2 the rotation in the same form; recent devices
 * (SpaceMouse Compact, Wireless, Pro) send both in a 12-byte report 1. Report 3 is a bit mask of the
 * buttons. The rows read the channels in the order x, y, z of the translations and of the rotations
 * (pan right/left x, pan up/down y, zoom z, tilt x, spin y, roll z), with the signs
 * found right on a device; the row signs of `rowSign` carry them, so no default is Reversed.
 */

import { Quaternion, Vector3 } from "three";

export type Vec3 = [number, number, number];

/** The vendors under which SpaceMice enumerate: Logitech for the older models, 3Dconnexion since. */
export const SPACEMOUSE_VENDORS = [0x046d, 0x256f] as const;

/** The filters given to `navigator.hid.requestDevice`: the multi-axis controller usage of the generic desktop page. */
export const SPACEMOUSE_FILTERS = SPACEMOUSE_VENDORS.map((vendorId) => ({ vendorId, usagePage: 0x01, usage: 0x08 }));

/** What WebHID tells of a device before it is opened. */
export interface HidDeviceInfo {
  readonly vendorId: number;
  readonly productId: number;
  readonly collections?: readonly { readonly usagePage?: number; readonly usage?: number }[];
}

export interface RememberedDevice {
  vendorId: number;
  productId: number;
}

export const DEVICE_KEY = "monge3d.spacemouse.device";

const multiAxis = (device: HidDeviceInfo) => device.collections?.some(({ usagePage, usage }) => usagePage === 0x01 && usage === 0x08) ?? false;
const isRemembered = (device: HidDeviceInfo, remembered: RememberedDevice | null) => remembered !== null && device.vendorId === remembered.vendorId && device.productId === remembered.productId;

/**
 * The device to open without asking, among those granted: the one last connected, else a multi-axis
 * controller. Both vendors also make mice, keyboards and receivers, which the site may have been
 * granted too, and a SpaceMouse may enumerate as several devices, one per top-level collection.
 */
export function pickSpaceMouse<Device extends HidDeviceInfo>(devices: readonly Device[], remembered: RememberedDevice | null): Device | undefined {
  const rank = (device: Device) => (isRemembered(device, remembered) ? 0 : 2) + (multiAxis(device) ? 0 : 1);
  return devices
    .filter((device) => (SPACEMOUSE_VENDORS as readonly number[]).includes(device.vendorId) && (multiAxis(device) || isRemembered(device, remembered)))
    .sort((a, b) => rank(a) - rank(b))[0];
}

export function readRememberedDevice(storage: Pick<Storage, "getItem"> | undefined): RememberedDevice | null {
  try {
    const saved = JSON.parse(storage?.getItem(DEVICE_KEY) ?? "null") as Partial<RememberedDevice> | null;
    return saved && Number.isInteger(saved.vendorId) && Number.isInteger(saved.productId) ? { vendorId: saved.vendorId!, productId: saved.productId! } : null;
  } catch {
    return null;
  }
}

export function writeRememberedDevice(storage: Pick<Storage, "setItem"> | undefined, device: RememberedDevice): void {
  try {
    storage?.setItem(DEVICE_KEY, JSON.stringify({ vendorId: device.vendorId, productId: device.productId }));
  } catch {
    // Private window or full storage: the device is asked for again on the next visit.
  }
}

/** What the device last said; a report changes only the part it carries. */
export interface SpaceMouseState {
  translation: Vec3;
  rotation: Vec3;
  buttons: number;
}

export const idleState = (): SpaceMouseState => ({ translation: [0, 0, 0], rotation: [0, 0, 0], buttons: 0 });

/**
 * Raw values span about ±350 on the devices tested by Open CASCADE; some report up to the int16
 * limit (see `widenedRange`).
 */
export const NOMINAL_RANGE = 350;

const vector = (data: DataView, offset: number): Vec3 => [data.getInt16(offset, true), data.getInt16(offset + 2, true), data.getInt16(offset + 4, true)];

/** The state after one input report, as WebHID gives it: the report id apart, the bytes without it. Unknown reports leave it as it was. */
export function decodeReport(state: SpaceMouseState, reportId: number, data: DataView): SpaceMouseState {
  if (reportId === 1 && data.byteLength >= 12) return { ...state, translation: vector(data, 0), rotation: vector(data, 6) };
  if (reportId === 1 && data.byteLength >= 6) return { ...state, translation: vector(data, 0) };
  if (reportId === 2 && data.byteLength >= 6) return { ...state, rotation: vector(data, 0) };
  if (reportId === 3 && data.byteLength >= 1) {
    let buttons = 0;
    for (let i = Math.min(data.byteLength, 4) - 1; i >= 0; i--) buttons = buttons * 256 + data.getUint8(i);
    return { ...state, buttons };
  }
  return state;
}

/** Buttons pressed since the previous state, as a bit mask. */
export const pressedButtons = (before: number, after: number): number => after & ~before;

/** One row per movement of the cap, in the order and under the names of 3Dconnexion's own settings. */
export type SpaceAxis = "panX" | "zoom" | "panY" | "tilt" | "roll" | "spin";

export const SPACE_AXES: { axis: SpaceAxis; label: string; translation: boolean }[] = [
  { axis: "panX", label: "Pan Right/Left", translation: true },
  { axis: "zoom", label: "Zoom", translation: true },
  { axis: "panY", label: "Pan Up/Down", translation: true },
  { axis: "tilt", label: "Tilt", translation: false },
  { axis: "roll", label: "Roll", translation: false },
  { axis: "spin", label: "Spin", translation: false },
];

export type ZoomDirection = "forwardBack" | "upDown";

/** The movement of the cap a row reads: zoom and pan up/down trade theirs with the zoom direction. */
export type CapMovement = "slide" | "push" | "lift" | "tilt" | "roll" | "spin";

export function capMovementOf(axis: SpaceAxis, direction: ZoomDirection): CapMovement {
  if (axis === "panX") return "slide";
  if (axis === "zoom") return direction === "forwardBack" ? "push" : "lift";
  if (axis === "panY") return direction === "forwardBack" ? "lift" : "push";
  return axis;
}

/** The raw channels of the device, in the order of the reports: slide, down, away, then the rotations about x, y, z. */
export const DEVICE_AXES = ["X translation", "Y translation", "Z translation", "X rotation", "Y rotation", "Z rotation"] as const;

export interface AxisSettings {
  /** The raw channel (index in `DEVICE_AXES`) this row reads; null is the row's own default, which follows the zoom direction. */
  device: number | null;
  enabled: boolean;
  /** A factor on this axis alone, one of `AXIS_SPEEDS`. */
  speed: number;
  reversed: boolean;
}

export interface SpaceMouseSettings {
  /** A factor on every speed. */
  sensitivity: number;
  /** The three translations act. */
  panZoom: boolean;
  /** The three rotations act. */
  rotation: boolean;
  /** Only the axis deflected most acts. */
  dominant: boolean;
  /** The rotation centre is drawn while the cap moves. */
  showCenter: boolean;
  zoomDirection: ZoomDirection;
  axes: Record<SpaceAxis, AxisSettings>;
}

export const SENSITIVITIES = [0.25, 0.5, 1, 2, 4] as const;

/** The stops of the speed slider of a row, from a quarter to four times, 1 in the middle. */
export const AXIS_SPEEDS = [0.25, 0.35, 0.5, 0.7, 1, 1.4, 2, 2.8, 4] as const;

const defaultAxes = () => Object.fromEntries(SPACE_AXES.map(({ axis }) => [axis, { device: null, enabled: true, speed: 1, reversed: false }])) as Record<SpaceAxis, AxisSettings>;

export const defaultSettings = (): SpaceMouseSettings => ({ sensitivity: 1, panZoom: true, rotation: true, dominant: false, showCenter: true, zoomDirection: "upDown", axes: defaultAxes() });

/** The channel a row reads by default; zoom and pan up/down trade theirs with the zoom direction. */
export function defaultDevice(axis: SpaceAxis, direction: ZoomDirection): number {
  const channel: Record<SpaceAxis, number> = { panX: 0, zoom: direction === "upDown" ? 2 : 1, panY: direction === "upDown" ? 1 : 2, tilt: 3, spin: 4, roll: 5 };
  return channel[axis];
}

const rowSign = (axis: SpaceAxis, direction: ZoomDirection): number => (axis === "zoom" || axis === "roll" || axis === "spin" || (axis === "panY" && direction === "upDown") ? -1 : 1);

export const deviceOf = (settings: SpaceMouseSettings, axis: SpaceAxis): number => settings.axes[axis].device ?? defaultDevice(axis, settings.zoomDirection);

/** Gives `axis` the raw channel `device`; the row that read it takes the one `axis` read, so each channel drives one row. */
export function assignDevice(settings: SpaceMouseSettings, axis: SpaceAxis, device: number): SpaceMouseSettings {
  const previous = deviceOf(settings, axis);
  const axes = { ...settings.axes };
  for (const { axis: other } of SPACE_AXES) axes[other] = { ...axes[other], device: other === axis ? device : deviceOf(settings, other) === device ? previous : deviceOf(settings, other) };
  return { ...settings, axes };
}

export const resetDevices = (settings: SpaceMouseSettings): SpaceMouseSettings => ({ ...settings, axes: Object.fromEntries(SPACE_AXES.map(({ axis }) => [axis, { ...settings.axes[axis], device: null }])) as Record<SpaceAxis, AxisSettings> });

export const SETTINGS_KEY = "monge3d.spacemouse";

/**
 * The version of the stored settings. Versions 2, 3 and 4 each changed the default sign
 * of roll and spin (4 swapped them): a Reversed of those two stored before the current version
 * compensated another default, so it is dropped rather than kept on top of the new one. Version 4
 * also changed the frame of the translations, which swapped what the two zoom directions mean.
 * Version 5 folded the inversions of the defaults a device needs into the row signs and made Up/Down
 * the default: settings below it are read as version 4 then converted by `migrated`.
 */
export const SETTINGS_VERSION = 5;

/**
 * Version 4 settings as version 5 reads them with the same motion: the zoom direction takes the
 * other name (Up/Down now reads the channels Forward/Back read), and tilt, roll and spin, whose row
 * signs flipped, have their Reversed flipped. Untouched version 4 defaults take the new defaults
 * instead, whose motion differs by design.
 */
function migrated(settings: SpaceMouseSettings): SpaceMouseSettings {
  const untouched = settings.zoomDirection === "forwardBack" && SPACE_AXES.every(({ axis }) => !settings.axes[axis].reversed && settings.axes[axis].device === null);
  settings.zoomDirection = settings.zoomDirection === "upDown" ? "forwardBack" : "upDown";
  if (!untouched) for (const axis of ["tilt", "roll", "spin"] as const) settings.axes[axis].reversed = !settings.axes[axis].reversed;
  return settings;
}

interface StoredSettings extends Partial<Omit<SpaceMouseSettings, "axes">> {
  version?: unknown;
  axes?: Partial<Record<SpaceAxis, Partial<AxisSettings>>>;
  /** Settings stored by earlier versions: one reversal per axis, and zoom on lifting the cap when swapped. */
  invert?: Partial<Record<SpaceAxis, unknown>>;
  swapZoomPan?: unknown;
}

const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

/** The settings stored on an earlier visit; whatever is missing or malformed falls back to the default. */
export function readSettings(storage: Pick<Storage, "getItem"> | undefined): SpaceMouseSettings {
  const settings = defaultSettings();
  try {
    const text = storage?.getItem(SETTINGS_KEY);
    const saved = JSON.parse(text ?? "{}") as StoredSettings;
    const upgrade = text != null && !(typeof saved.version === "number" && saved.version >= SETTINGS_VERSION);
    if (upgrade) settings.zoomDirection = "forwardBack";
    if ((SENSITIVITIES as readonly unknown[]).includes(saved.sensitivity)) settings.sensitivity = saved.sensitivity as number;
    if (isBoolean(saved.panZoom)) settings.panZoom = saved.panZoom;
    if (isBoolean(saved.rotation)) settings.rotation = saved.rotation;
    if (isBoolean(saved.dominant)) settings.dominant = saved.dominant;
    if (isBoolean(saved.showCenter)) settings.showCenter = saved.showCenter;
    const current = typeof saved.version === "number" && saved.version >= 4;
    const flip = (direction: ZoomDirection): ZoomDirection => (current ? direction : direction === "upDown" ? "forwardBack" : "upDown");
    if (saved.zoomDirection === "forwardBack" || saved.zoomDirection === "upDown") settings.zoomDirection = flip(saved.zoomDirection);
    else if (isBoolean(saved.swapZoomPan)) settings.zoomDirection = flip(saved.swapZoomPan ? "upDown" : "forwardBack");
    for (const { axis } of SPACE_AXES) {
      const row = settings.axes[axis];
      const keepsReversal = current || (axis !== "roll" && axis !== "spin");
      const stored = saved.axes?.[axis];
      const legacy = saved.invert?.[axis];
      if (keepsReversal && isBoolean(legacy)) row.reversed = legacy;
      if (keepsReversal && isBoolean(stored?.reversed)) row.reversed = stored.reversed;
      if (isBoolean(stored?.enabled)) row.enabled = stored.enabled;
      if (current && Number.isInteger(stored?.device) && (stored?.device as number) >= 0 && (stored?.device as number) < DEVICE_AXES.length) row.device = stored?.device as number;
      if ((AXIS_SPEEDS as readonly unknown[]).includes(stored?.speed)) row.speed = stored?.speed as number;
    }
    if (upgrade) migrated(settings);
  } catch {
    // Storage blocked or corrupt: the defaults hold for this visit.
  }
  return settings;
}

export function writeSettings(storage: Pick<Storage, "setItem"> | undefined, settings: SpaceMouseSettings): void {
  try {
    storage?.setItem(SETTINGS_KEY, JSON.stringify({ version: SETTINGS_VERSION, ...settings }));
  } catch {
    // Private window or full storage: the settings hold until the page is left.
  }
}

/** Below this fraction of the full deflection the cap counts as at rest: the cap never quite recentres. */
export const DEAD_ZONE = 0.06;

/** Normalises to [-1, 1] and removes the dead zone without a jump at its edge. */
export function deflection(raw: number, range: number): number {
  const value = Math.max(-1, Math.min(1, raw / range));
  const magnitude = Math.abs(value);
  if (magnitude <= DEAD_ZONE) return 0;
  return (Math.sign(value) * (magnitude - DEAD_ZONE)) / (1 - DEAD_ZONE);
}

/** `deflection`, squared so that small deflections are finer. */
export function shape(raw: number, range: number): number {
  const live = deflection(raw, range);
  return Math.sign(live) * live * live;
}

/**
 * While the rotations of the cap outweigh its translations, a translation below this fraction of the
 * largest rotation is taken for the cap giving way under the hand and ignored, and the other way
 * round: twisting the cap also pushes or lifts it a little, which would otherwise zoom or pan.
 */
export const CROSS_TALK = 0.4;

/** Full deflection, held for a second at sensitivity 1. */
export const FULL_SPEED = { rotation: Math.PI, pan: 1.5, zoom: 1.5 } as const;

/**
 * What the view does over `dt` seconds, in view space (x right, y up, z towards the viewer), as the
 * model moves: the model follows the cap, the default of 3Dconnexion's driver ("object mode").
 * `pan` is in half-heights of the view, `zoom` multiplies the half-height (below 1 comes closer),
 * `rotation` is a rotation vector of the model in radians.
 */
export interface SpaceMotion {
  pan: [number, number];
  zoom: number;
  rotation: Vec3;
}

/**
 * Each row's deflection, signed as the model is to move: right, closer, up, and by the right hand
 * about view x (tilt), z (roll) and y (spin). The model follows the cap.
 */
function rowDeflections(state: SpaceMouseState, settings: SpaceMouseSettings, range: number): Record<SpaceAxis, number> {
  const channels = [...state.translation, ...state.rotation].map((value) => deflection(value, range));
  const rows = {} as Record<SpaceAxis, number>;
  for (const { axis } of SPACE_AXES) rows[axis] = rowSign(axis, settings.zoomDirection) * (channels[settings.axes[axis].device ?? defaultDevice(axis, settings.zoomDirection)] ?? 0);
  return rows;
}

/**
 * While the cap moves, the dominant axis stays dominant until another is deflected this many times
 * more, and the same holds for which of translations and rotations leads: a tilt also pushes the
 * cap, and choosing afresh at each report flips between the two.
 */
export const HYSTERESIS = 1.5;

/** The time constant, in seconds, with which the speeds follow the cap: reports come in bursts, and a change of axis would otherwise be a jump. */
export const SMOOTHING = 0.06;

/** Below this smoothed speed, in full deflections, the view counts as at rest. */
const REST_SPEED = 1e-3;

/** What `motionOf` remembers from one frame to the next while the cap moves. */
export interface SpaceFilter {
  dominant: SpaceAxis | null;
  lead: "translation" | "rotation" | null;
  speeds: Record<SpaceAxis, number>;
}

export const idleFilter = (): SpaceFilter => ({ dominant: null, lead: null, speeds: Object.fromEntries(SPACE_AXES.map(({ axis }) => [axis, 0])) as Record<SpaceAxis, number> });

/** Each row's speed in full deflections per second at sensitivity 1, after the cross-talk and dominant filters. */
function targetSpeeds(state: SpaceMouseState, settings: SpaceMouseSettings, range: number, filter: SpaceFilter | undefined): Record<SpaceAxis, number> {
  const rows = rowDeflections(state, settings, range);
  const target = idleFilter().speeds;
  const acts = (row: (typeof SPACE_AXES)[number]) => settings.axes[row.axis].enabled && (row.translation ? settings.panZoom : settings.rotation);
  const live = SPACE_AXES.filter((row) => acts(row) && rows[row.axis] !== 0);
  if (live.length === 0) {
    if (filter) Object.assign(filter, { dominant: null, lead: null });
    return target;
  }
  const size = (axis: SpaceAxis) => Math.abs(rows[axis]);
  const largest = (translation: boolean) => Math.max(0, ...live.filter((row) => row.translation === translation).map(({ axis }) => size(axis)));
  const moved = largest(true);
  const turned = largest(false);
  let lead: "translation" | "rotation" = moved > turned ? "translation" : "rotation";
  if (filter?.lead) {
    const [held, other] = filter.lead === "translation" ? [moved, turned] : [turned, moved];
    if (held > 0 && other <= HYSTERESIS * held) lead = filter.lead;
  }
  const peak = lead === "translation" ? moved : turned;
  const kept = new Map<SpaceAxis, number>();
  if (settings.dominant) {
    const best = live.reduce((top, row) => (size(row.axis) > size(top.axis) ? row : top)).axis;
    const held = filter?.dominant && live.some(({ axis }) => axis === filter.dominant) ? filter.dominant : null;
    const axis = held && size(best) <= HYSTERESIS * size(held) ? held : best;
    kept.set(axis, rows[axis]);
    if (filter) filter.dominant = axis;
  } else {
    // An axis of the group that does not lead keeps what exceeds the cross-talk threshold, so that it fades in rather than jumps in.
    for (const { axis, translation } of live) {
      const value = translation === (lead === "translation") ? size(axis) : Math.max(0, size(axis) - CROSS_TALK * peak) / (1 - CROSS_TALK);
      if (value > 0) kept.set(axis, Math.sign(rows[axis]) * value);
    }
  }
  if (filter) filter.lead = lead;
  for (const [axis, value] of kept) {
    const { speed: factor, reversed } = settings.axes[axis];
    target[axis] = Math.sign(value) * value * value * factor * (reversed ? -1 : 1) * settings.sensitivity;
  }
  return target;
}

/**
 * The motion over `dt` seconds, or null when nothing moves. Without a `filter` it follows the state
 * alone. With one, the dominant axis and the leading group hold with `HYSTERESIS`, and the speeds
 * follow the cap with the time constant `SMOOTHING`, so the view also eases out once the cap rests.
 */
export function motionOf(state: SpaceMouseState, settings: SpaceMouseSettings, dt: number, range = NOMINAL_RANGE, filter?: SpaceFilter): SpaceMotion | null {
  const target = targetSpeeds(state, settings, range, filter);
  let speeds = target;
  if (filter) {
    const follow = 1 - Math.exp(-dt / SMOOTHING);
    for (const { axis } of SPACE_AXES) filter.speeds[axis] += (target[axis] - filter.speeds[axis]) * follow;
    if (SPACE_AXES.every(({ axis }) => target[axis] === 0 && Math.abs(filter.speeds[axis]) < REST_SPEED)) {
      Object.assign(filter, idleFilter());
      return null;
    }
    speeds = filter.speeds;
  } else if (SPACE_AXES.every(({ axis }) => target[axis] === 0)) return null;
  const at = (axis: SpaceAxis) => speeds[axis] * dt;
  return {
    pan: [at("panX") * FULL_SPEED.pan, at("panY") * FULL_SPEED.pan],
    zoom: Math.exp(-at("zoom") * FULL_SPEED.zoom),
    rotation: [at("tilt") * FULL_SPEED.rotation, at("spin") * FULL_SPEED.rotation, at("roll") * FULL_SPEED.rotation],
  };
}

/** A pause of the motion longer than this, in milliseconds, lets the next motion choose its rotation centre again. */
export const PIVOT_PAUSE_MS = 300;

/** The marker of the rotation centre stays this long, in milliseconds, after the last step of a motion. */
export const PIVOT_LINGER_MS = 500;

/** Half the width of the rotation centre marker with its border and outline, in pixels. */
export const SPACE_MARKER_RADIUS = 9;

/** Whether the whole marker centred at `x`, `y` lies inside a window of `width` by `height` pixels. */
export const markerInside = (x: number, y: number, width: number, height: number, radius: number): boolean => x >= radius && y >= radius && x <= width - radius && y <= height - radius;

/** `point`, brought onto the sphere when it lies outside it. */
export function clampToSphere(point: Vector3, centre: Vector3, radius: number): Vector3 {
  const offset = point.clone().sub(centre);
  return offset.length() > radius ? centre.clone().addScaledVector(offset.normalize(), radius) : point.clone();
}

/**
 * The point of the sphere nearest the line through `origin` along the unit vector `direction`: on
 * the line itself when it crosses the sphere, so that it stays at the centre of the window.
 */
export function nearestOnSight(centre: Vector3, radius: number, origin: Vector3, direction: Vector3): Vector3 {
  const onLine = origin.clone().addScaledVector(direction, centre.clone().sub(origin).dot(direction));
  return clampToSphere(onLine, centre, radius);
}

/**
 * The rotation centre of the device: chosen when a motion starts after a pause and held until the
 * next pause. It is never derived from the view centre, which every pan and zoom moves.
 */
export class SpacePivot {
  private point: Vector3 | null = null;
  private last = -Infinity;

  at(now: number, choose: () => Vector3): Vector3 {
    if (!this.point || now - this.last > PIVOT_PAUSE_MS) this.point = choose();
    this.last = now;
    return this.point;
  }

  /** Whether the marker is drawn at `now`: during a motion and for `PIVOT_LINGER_MS` after its last step. */
  markerShown(now: number): boolean {
    return now - this.last <= PIVOT_LINGER_MS;
  }

  /** A step about a point fixed elsewhere, such as the rotation reference: nothing chosen, the marker still follows the motion. */
  touch(now: number): void {
    this.last = now;
  }
}

/** What the camera orientation is multiplied by, on the right, for the model to turn by `rotation` in view space: the camera turns the other way. */
export function cameraTurn(rotation: Vec3): Quaternion {
  const [x, y, z] = rotation;
  const angle = Math.hypot(x, y, z);
  return angle > 0 ? new Quaternion().setFromAxisAngle(new Vector3(x / angle, y / angle, z / angle), -angle) : new Quaternion();
}

/** The range to normalise by: once a value beyond the nominal range is seen, the device is taken to use the whole int16 range, as Open CASCADE does. */
export function widenedRange(range: number, state: SpaceMouseState): number {
  const peak = Math.max(...[...state.translation, ...state.rotation].map(Math.abs));
  return peak > NOMINAL_RANGE ? 32767 : range;
}
