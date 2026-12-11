// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

import { decodeReport, idleFilter, idleState, motionOf, NOMINAL_RANGE, pickSpaceMouse, pressedButtons, readRememberedDevice, readSettings, SPACEMOUSE_VENDORS, widenedRange, writeRememberedDevice, writeSettings, type SpaceMotion, type SpaceMouseSettings } from "../viewport/spacemouse";
import { currentView, fitView, navigateView, setView } from "./controller";

/** The part of WebHID used here; the DOM library of TypeScript does not declare it. */
interface HidDevice {
  readonly productName: string;
  readonly vendorId: number;
  readonly productId: number;
  readonly collections: readonly { readonly usagePage: number; readonly usage: number }[];
  readonly opened: boolean;
  open(): Promise<void>;
  addEventListener(type: "inputreport", listener: (event: HidInputReportEvent) => void): void;
  removeEventListener(type: "inputreport", listener: (event: HidInputReportEvent) => void): void;
}
interface HidInputReportEvent extends Event {
  readonly reportId: number;
  readonly data: DataView;
}
interface HidConnectionEvent extends Event {
  readonly device: HidDevice;
}
interface Hid {
  getDevices(): Promise<HidDevice[]>;
  requestDevice(options: { filters: { vendorId: number; usagePage?: number; usage?: number }[] }): Promise<HidDevice[]>;
  addEventListener(type: "connect" | "disconnect", listener: (event: HidConnectionEvent) => void): void;
}

const hid = (): Hid | undefined => (typeof navigator === "undefined" ? undefined : (navigator as Navigator & { hid?: Hid }).hid);

/** WebHID exists in Chromium-based browsers only: elsewhere the SpaceMouse commands are not offered. */
export const spaceMouseSupported = (): boolean => hid() !== undefined;

// Logitech made far more than SpaceMice: under its vendor id only the multi-axis controller usage
// is asked for. Under 3Dconnexion's, every device is offered, in case a model declares another usage.
const FILTERS = [{ vendorId: SPACEMOUSE_VENDORS[0], usagePage: 0x01, usage: 0x08 }, { vendorId: SPACEMOUSE_VENDORS[1] }];

const storage = (): Storage | undefined => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

export interface SpaceMouseView {
  /** The product name of the device in use, or null. */
  device: string | null;
  settings: SpaceMouseSettings;
  problem: string;
}

let view: SpaceMouseView = { device: null, settings: readSettings(storage()), problem: "" };
const listeners = new Set<() => void>();
function publish(patch: Partial<SpaceMouseView>): void {
  view = { ...view, ...patch };
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useSpaceMouse = (): SpaceMouseView => useSyncExternalStore(subscribe, () => view);

export function setSpaceMouseSettings(settings: SpaceMouseSettings): void {
  writeSettings(storage(), settings);
  publish({ settings });
}

/** Takes a motion instead of the camera when it returns true. */
type SpaceRoute = (motion: SpaceMotion, now: number) => boolean;
let route: SpaceRoute | null = null;
export const routeSpaceMouse = (next: SpaceRoute | null): void => void (route = next);

let raw = idleState();
let filter = idleFilter();
let range = NOMINAL_RANGE;
let frame = 0;
let last = 0;
let current: HidDevice | null = null;

function tick(now: number): void {
  frame = 0;
  // A long gap (a hidden tab) must not become one big jump. The first frame's time stamp may precede
  // the `performance.now()` taken when it was requested: a negative step would turn the view backwards.
  const dt = Math.min(Math.max(now - last, 0) / 1000, 0.1);
  last = now;
  const motion = motionOf(raw, view.settings, dt, range, filter);
  if (!motion) return;
  if (!route?.(motion, now)) navigateView(motion, now, view.settings.showCenter);
  frame = requestAnimationFrame(tick);
}

/**
 * Takes one input report. The device sends a report when the cap moves, not at a steady rate,
 * so the view keeps moving each frame from the last state until the cap is back at rest.
 */
export function receiveReport(reportId: number, data: DataView): void {
  const before = raw.buttons;
  raw = decodeReport(raw, reportId, data);
  range = widenedRange(range, raw);
  // The two buttons of the SpaceMouse Compact: the right one fits, as 3Dconnexion's driver does
  // by default; the left one, which opens the driver's radial menu, gives the top view.
  const pressed = pressedButtons(before, raw.buttons);
  if (pressed & 1) setView("top");
  if (pressed & 2) fitView();
  // The filter is left alone here: it advances with the frames only.
  if (frame === 0 && motionOf(raw, view.settings, 1, range)) {
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
}

/** The cap at rest: when the device goes away, or when the page loses the focus and may miss the last report. */
function rest(): void {
  raw = idleState();
  filter = idleFilter();
  cancelAnimationFrame(frame);
  frame = 0;
}

// The device keeps reporting while another program has the focus: its moves are for that program.
const onInput = (event: HidInputReportEvent) => {
  if (!document.hasFocus()) return rest();
  receiveReport(event.reportId, event.data);
};

async function attach(device: HidDevice): Promise<void> {
  if (current === device) return;
  try {
    if (!device.opened) await device.open();
  } catch (reason) {
    // Typically the device is held by 3Dconnexion's driver, or the system gives no access to it.
    publish({ problem: `The SpaceMouse could not be opened: ${reason instanceof Error ? reason.message : String(reason)}` });
    return;
  }
  current?.removeEventListener("inputreport", onInput);
  current = device;
  device.addEventListener("inputreport", onInput);
  rest();
  writeRememberedDevice(storage(), device);
  publish({ device: device.productName || "SpaceMouse", problem: "" });
}

/** Connect SpaceMouse: the browser asks which device to give; it must follow a click or a key. */
export async function connectSpaceMouse(): Promise<void> {
  const api = hid();
  if (!api) return;
  try {
    const [device] = await api.requestDevice({ filters: FILTERS });
    if (device) await attach(device);
  } catch (reason) {
    publish({ problem: `No SpaceMouse was connected: ${reason instanceof Error ? reason.message : String(reason)}` });
  }
}

let started = false;

/** Reconnects a device granted on an earlier visit, now and whenever it is plugged in again. */
export function startSpaceMouse(): void {
  const api = hid();
  if (!api || started) return;
  started = true;
  void api.getDevices().then((devices) => {
    const device = pickSpaceMouse(devices, readRememberedDevice(storage()));
    if (device) void attach(device);
  });
  api.addEventListener("connect", (event) => {
    if (!current && pickSpaceMouse([event.device], readRememberedDevice(storage()))) void attach(event.device);
  });
  api.addEventListener("disconnect", (event) => {
    if (event.device !== current) return;
    current = null;
    rest();
    publish({ device: null });
  });
  window.addEventListener("blur", rest);
}

if (import.meta.env.DEV && typeof window !== "undefined") {
  // For the visual bench, which has no device: reports are injected as the device would send them.
  Object.assign(window, {
    __monge3dSpaceMouse: {
      report: (reportId: number, values: number[]) => {
        const data = new DataView(new ArrayBuffer(values.length * 2));
        values.forEach((value, i) => data.setInt16(i * 2, value, true));
        receiveReport(reportId, data);
      },
      connect: (name: string | null) => publish({ device: name }),
      buttons: (mask: number) => receiveReport(3, new DataView(Uint8Array.from([mask & 0xff, mask >> 8]).buffer)),
      view: () => {
        const saved = currentView();
        return saved && { orientation: saved.orientation.toArray(), centre: saved.centre.toArray(), half: saved.half };
      },
    },
  });
}
