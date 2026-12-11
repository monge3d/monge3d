// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import { orbitAbout } from "./orbit";
import { assignDevice, cameraTurn, capMovementOf, clampToSphere, DEAD_ZONE, deflection, decodeReport, defaultSettings, defaultDevice, DEVICE_KEY, deviceOf, idleFilter, idleState, markerInside, motionOf, NOMINAL_RANGE, nearestOnSight, pickSpaceMouse, PIVOT_LINGER_MS, PIVOT_PAUSE_MS, pressedButtons, readRememberedDevice, readSettings, resetDevices, SETTINGS_KEY, SETTINGS_VERSION, shape, SPACE_MARKER_RADIUS, SpacePivot, widenedRange, writeRememberedDevice, writeSettings, type SpaceAxis, type SpaceMotion, type SpaceMouseSettings, type Vec3 } from "./spacemouse";

/** A report body of little-endian int16 values, as WebHID gives it: without the report id. */
function int16s(...values: number[]): DataView {
  const view = new DataView(new ArrayBuffer(values.length * 2));
  values.forEach((value, i) => view.setInt16(i * 2, value, true));
  return view;
}

const bytes = (...values: number[]) => new DataView(Uint8Array.from(values).buffer);

describe("decodeReport", () => {
  it("reads translation and rotation from separate reports on older models", () => {
    let state = decodeReport(idleState(), 1, int16s(10, -20, 300));
    state = decodeReport(state, 2, int16s(-350, 0, 7));
    expect(state).toEqual({ translation: [10, -20, 300], rotation: [-350, 0, 7], buttons: 0 });
  });

  it("reads both from a 12-byte report 1 on recent models", () => {
    expect(decodeReport(idleState(), 1, int16s(1, 2, 3, -4, -5, -6))).toEqual({ translation: [1, 2, 3], rotation: [-4, -5, -6], buttons: 0 });
  });

  it("reads little-endian signed values", () => {
    expect(decodeReport(idleState(), 1, bytes(0xa2, 0xfe, 0x5e, 0x01, 0x00, 0x80)).translation).toEqual([-350, 350, -32768]);
  });

  it("reads the buttons as a bit mask and keeps the axes", () => {
    const moving = decodeReport(idleState(), 1, int16s(5, 0, 0));
    const pressed = decodeReport(moving, 3, bytes(0b10, 0));
    expect(pressed.buttons).toBe(2);
    expect(pressed.translation).toEqual([5, 0, 0]);
    expect(decodeReport(idleState(), 3, bytes(0, 1)).buttons).toBe(256);
  });

  it("ignores unknown or short reports", () => {
    const state = decodeReport(idleState(), 1, int16s(9, 9, 9));
    expect(decodeReport(state, 4, int16s(1, 2, 3))).toBe(state);
    expect(decodeReport(state, 2, bytes(1, 2))).toBe(state);
  });

  it("tells which buttons were just pressed", () => {
    expect(pressedButtons(0b01, 0b11)).toBe(0b10);
    expect(pressedButtons(0b11, 0b01)).toBe(0);
  });
});

describe("shape", () => {
  it("is zero inside the dead zone and continuous at its edge", () => {
    expect(shape(DEAD_ZONE * NOMINAL_RANGE * 0.9, NOMINAL_RANGE)).toBe(0);
    expect(shape(-DEAD_ZONE * NOMINAL_RANGE, NOMINAL_RANGE)).toBe(0);
    expect(shape(DEAD_ZONE * NOMINAL_RANGE * 1.01, NOMINAL_RANGE)).toBeLessThan(1e-4);
  });

  it("reaches ±1 at full deflection and clamps beyond", () => {
    expect(shape(NOMINAL_RANGE, NOMINAL_RANGE)).toBe(1);
    expect(shape(-2 * NOMINAL_RANGE, NOMINAL_RANGE)).toBe(-1);
    expect(shape(NOMINAL_RANGE / 2, NOMINAL_RANGE)).toBeGreaterThan(0.2);
    expect(shape(NOMINAL_RANGE / 2, NOMINAL_RANGE)).toBeLessThan(0.3);
  });

  it("takes the whole int16 range once a value beyond the nominal one is seen", () => {
    expect(widenedRange(NOMINAL_RANGE, { ...idleState(), rotation: [0, -340, 0] })).toBe(NOMINAL_RANGE);
    expect(widenedRange(NOMINAL_RANGE, { ...idleState(), rotation: [0, -900, 0] })).toBe(32767);
  });
});

type State = ReturnType<typeof idleState>;
const full = NOMINAL_RANGE;
const SPACE_ROWS: SpaceAxis[] = ["panX", "zoom", "panY", "tilt", "roll", "spin"];
const at = (translation: Vec3, rotation: Vec3 = [0, 0, 0]): State => ({ ...idleState(), translation, rotation });
const turnedBy = (rotation: Vec3): State => at([0, 0, 0], rotation);
const withRow = (axis: SpaceAxis, patch: Partial<SpaceMouseSettings["axes"][SpaceAxis]>, settings = defaultSettings()): SpaceMouseSettings => ({ ...settings, axes: { ...settings.axes, [axis]: { ...settings.axes[axis], ...patch } } });

/**
 * Where a point of the model, given in view space before the step, is seen after the camera turns
 * as the view does it: the camera orientation, the identity here, multiplied by `cameraTurn`.
 */
function seenAfter(motion: SpaceMotion, point: Vec3): Vector3 {
  const orientation = new Quaternion().multiply(cameraTurn(motion.rotation));
  return new Vector3(...point).applyQuaternion(orientation.invert());
}

describe("motionOf turns the model with the cap, by default", () => {
  const settings = defaultSettings();
  const step = (state: State) => motionOf(state, settings, 0.1)!;
  const top: Vec3 = [0, 1, 0];
  const front: Vec3 = [0, 0, 1];

  it("tilting the top of the cap away tips the top of the model away", () => {
    const seen = seenAfter(step(turnedBy([-full, 0, 0])), top);
    expect(seen.z).toBeLessThan(-0.1);
    expect(seen.x).toBeCloseTo(0);
    expect(seenAfter(step(turnedBy([full, 0, 0])), top).z).toBeGreaterThan(0.1);
  });

  it("twisting the cap clockwise seen from above turns the model clockwise seen from above", () => {
    // Seen from above, with the viewer at the bottom of the picture, clockwise takes the front to the left.
    const seen = seenAfter(step(turnedBy([0, full, 0])), front);
    expect(seen.x).toBeLessThan(-0.1);
    expect(seen.y).toBeCloseTo(0);
    expect(seenAfter(step(turnedBy([0, -full, 0])), front).x).toBeGreaterThan(0.1);
  });

  it("rolling the cap to the right rolls the top of the model to the right", () => {
    const seen = seenAfter(step(turnedBy([0, 0, full])), top);
    expect(seen.x).toBeGreaterThan(0.1);
    expect(seen.z).toBeCloseTo(0);
    expect(seenAfter(step(turnedBy([0, 0, -full])), top).x).toBeLessThan(-0.1);
  });

  it("turns by half a turn a second at full deflection", () => {
    expect(motionOf(turnedBy([full, 0, 0]), settings, 0.5)!.rotation).toEqual([expect.closeTo(Math.PI / 2), expect.closeTo(0), expect.closeTo(0)]);
    expect(motionOf(turnedBy([0, full, 0]), settings, 0.5)!.rotation).toEqual([expect.closeTo(0), expect.closeTo(-Math.PI / 2), expect.closeTo(0)]);
    expect(motionOf(turnedBy([0, 0, full]), settings, 0.5)!.rotation).toEqual([expect.closeTo(0), expect.closeTo(0), expect.closeTo(-Math.PI / 2)]);
  });
});

describe("each of the six axes, from a raw report to what the camera shows", () => {
  /**
   * A 12-byte report 1 at full deflection on one axis, decoded, turned into a motion and applied as
   * the viewport applies it: an orbit about the origin and a pan of the view centre. Returns where a
   * model point given in view space is seen afterwards, relative to the view centre.
   */
  function shown(values: number[], point: Vec3): Vector3 {
    const motion = motionOf(decodeReport(idleState(), 1, int16s(...values)), defaultSettings(), 0.1)!;
    const turned = orbitAbout(new Vector3(), new Quaternion(), cameraTurn(motion.rotation).invert(), new Vector3());
    const half = 10;
    const panned = new Vector3(-motion.pan[0] * half, -motion.pan[1] * half, 0);
    const centre = turned.centre.clone().add(panned.applyQuaternion(turned.orientation));
    return new Vector3(...point).sub(centre).applyQuaternion(turned.orientation.clone().invert()).multiplyScalar(1 / (half * motion.zoom));
  }
  const origin: Vec3 = [0, 0, 0];
  const top: Vec3 = [0, 1, 0];
  const front: Vec3 = [0, 0, 1];
  const right: Vec3 = [1, 0, 0];

  it("slide right: the model goes right", () => expect(shown([full, 0, 0, 0, 0, 0], origin).x).toBeGreaterThan(0.01));
  it("pull towards the user: the model grows", () => expect(shown([0, 0, -full, 0, 0, 0], right).x).toBeGreaterThan(0.1 * 1.01));
  it("lift: the model goes up", () => expect(shown([0, -full, 0, 0, 0, 0], origin).y).toBeGreaterThan(0.01));
  it("tilt the top away: the top of the model goes away", () => expect(shown([0, 0, 0, -full, 0, 0], top).z).toBeLessThan(-0.01));
  it("roll the top right: the top of the model goes right", () => expect(shown([0, 0, 0, 0, 0, full], top).x).toBeGreaterThan(0.01));
  it("twist counter-clockwise seen from above: the front of the model goes right", () => expect(shown([0, 0, 0, 0, -full, 0], front).x).toBeGreaterThan(0.01));
  it("each axis moves nothing else", () => {
    expect(shown([0, 0, 0, 0, 0, full], top).z).toBeCloseTo(0);
    expect(shown([0, 0, 0, 0, -full, 0], front).y).toBeCloseTo(0);
    expect(shown([0, 0, 0, -full, 0, 0], top).x).toBeCloseTo(0);
  });
});

describe("motionOf moves the model with the cap, by default", () => {
  const settings = defaultSettings();

  it("is null at rest and inside the dead zone", () => {
    expect(motionOf(idleState(), settings, 0.016)).toBeNull();
    expect(motionOf(at([3, -3, 5]), settings, 0.016)).toBeNull();
  });

  it("pans the model with the cap: right is right, lifted is up", () => {
    const right = motionOf(at([full, 0, 0]), settings, 1)!;
    expect(right.pan[0]).toBeCloseTo(1.5);
    expect(right.pan[1]).toBeCloseTo(0);
    expect(right.zoom).toBeCloseTo(1);
    expect(motionOf(at([0, -full, 0]), settings, 1)!.pan[1]).toBeCloseTo(1.5);
  });

  it("zooms in when the cap is pulled towards the user, out when pushed away", () => {
    expect(motionOf(at([0, 0, -full]), settings, 1)!.zoom).toBeCloseTo(Math.exp(-1.5));
    expect(motionOf(at([0, 0, full]), settings, 1)!.zoom).toBeCloseTo(Math.exp(1.5));
  });

  it("trades the channels of zoom and pan up/down with the Forward/Back zoom direction", () => {
    const forwardBack = { ...settings, zoomDirection: "forwardBack" as const };
    const lift = motionOf(at([0, -full, 0]), forwardBack, 1)!;
    expect(lift.zoom).toBeCloseTo(Math.exp(-1.5));
    expect(lift.pan[1]).toBeCloseTo(0);
    const push = motionOf(at([0, 0, full]), forwardBack, 1)!;
    expect(push.zoom).toBeCloseTo(1);
    expect(push.pan[1]).toBeCloseTo(1.5);
    expect(capMovementOf("zoom", "upDown")).toBe("lift");
    expect(capMovementOf("panY", "upDown")).toBe("push");
    expect(capMovementOf("zoom", "forwardBack")).toBe("push");
  });

  it("scales with the sensitivity, the time step and the speed of each row", () => {
    expect(motionOf(at([full, 0, 0]), { ...settings, sensitivity: 0.5 }, 0.1)!.pan[0]).toBeCloseTo(1.5 * 0.05);
    expect(motionOf(at([full, 0, 0]), withRow("panX", { speed: 2 }), 1)!.pan[0]).toBeCloseTo(3);
    expect(motionOf(turnedBy([0, full, 0]), withRow("panX", { speed: 2 }), 1)!.rotation[1]).toBeCloseTo(-Math.PI);
  });
});

describe("motionOf settings of each row", () => {
  const cases: [SpaceAxis, State, (m: SpaceMotion) => number][] = [
    ["panX", at([full, 0, 0]), (m) => m.pan[0]],
    ["zoom", at([0, 0, -full]), (m) => Math.log(m.zoom)],
    ["panY", at([0, -full, 0]), (m) => m.pan[1]],
    ["tilt", turnedBy([full, 0, 0]), (m) => m.rotation[0]],
    ["roll", turnedBy([0, 0, full]), (m) => m.rotation[2]],
    ["spin", turnedBy([0, full, 0]), (m) => m.rotation[1]],
  ];

  it("reverses each of the six axes alone", () => {
    for (const [axis, state, read] of cases) {
      const plain = read(motionOf(state, defaultSettings(), 1)!);
      expect(plain).not.toBe(0);
      expect(read(motionOf(state, withRow(axis, { reversed: true }), 1)!)).toBeCloseTo(-plain);
    }
  });

  it("disables each of the six axes alone", () => {
    for (const [axis, state] of cases) expect(motionOf(state, withRow(axis, { enabled: false }), 1)).toBeNull();
  });

  it("disables pan and zoom, or the rotations, together", () => {
    const both = at([full, full, full], [full, full, full]);
    const still = motionOf(both, { ...defaultSettings(), panZoom: false }, 1)!;
    expect(still.pan).toEqual([0, 0]);
    expect(still.zoom).toBe(1);
    expect(still.rotation.every((value) => value !== 0)).toBe(true);
    const flat = motionOf(both, { ...defaultSettings(), rotation: false }, 1)!;
    expect(flat.rotation).toEqual([0, 0, 0]);
    expect(flat.zoom).not.toBe(1);
  });

  it("applies the reversals after the zoom direction", () => {
    const forwardBack = { ...defaultSettings(), zoomDirection: "forwardBack" as const };
    expect(motionOf(at([0, -full, 0]), { ...withRow("zoom", { reversed: true }), zoomDirection: "forwardBack" }, 1)!.zoom).toBeCloseTo(Math.exp(1.5));
    expect(motionOf(at([0, 0, full]), { ...withRow("panY", { reversed: true }, forwardBack) }, 1)!.pan[1]).toBeCloseTo(-1.5);
  });
});

describe("motionOf cross-talk", () => {
  const settings = defaultSettings();

  it("does not zoom while the cap is twisted with a tenth of a push", () => {
    for (const push of [-30, 30]) {
      const twist = motionOf(at([0, 0, push], [0, 300, 0]), settings, 0.016)!;
      expect(twist.zoom).toBe(1);
      expect(twist.pan).toEqual([0, 0]);
      expect(twist.rotation[1]).toBeLessThan(0);
    }
  });

  it("does not pan or zoom on a twist that also lifts, slides and tilts the cap a little, as recorded off a device", () => {
    const twist = motionOf(at([-41, -55, 62], [48, -310, -22]), settings, 0.016)!;
    expect(twist.zoom).toBe(1);
    expect(twist.pan).toEqual([0, 0]);
    expect(twist.rotation[1]).toBeGreaterThan(0);
  });

  it("does not turn while the cap is pulled with a little tilt", () => {
    const pull = motionOf(at([0, 0, -300], [-40, 25, 0]), settings, 0.016)!;
    expect(pull.rotation).toEqual([0, 0, 0]);
    expect(pull.zoom).toBeLessThan(1);
  });

  it("keeps a deliberate pan beside a turn", () => {
    const both = motionOf(at([250, 0, 0], [0, 300, 0]), settings, 0.016)!;
    expect(both.pan[0]).toBeGreaterThan(0);
    expect(both.rotation[1]).toBeLessThan(0);
  });

  it("keeps only the axis deflected most when dominant", () => {
    const dominant = { ...settings, dominant: true };
    const both = motionOf(at([250, 0, 0], [0, 300, 0]), dominant, 0.016)!;
    expect(both.pan).toEqual([0, 0]);
    expect(both.rotation).toEqual([0, expect.any(Number), 0]);
    expect(both.rotation[1]).toBeLessThan(0);
    const turns = motionOf(turnedBy([200, 0, 150]), dominant, 0.016)!;
    expect(turns.rotation[0]).not.toBe(0);
    expect(turns.rotation[2]).toBe(0);
  });

  it("leaves the dominant choice to the axes that act", () => {
    const motion = motionOf(at([100, 0, 0], [0, 300, 0]), { ...withRow("spin", { enabled: false }), dominant: true }, 0.016)!;
    expect(motion.pan[0]).toBeGreaterThan(0);
  });
});

describe("settings", () => {
  const memory = (initial: Record<string, string> = {}) => {
    const items = { ...initial };
    return { items, getItem: (key: string) => items[key] ?? null, setItem: (key: string, value: string) => void (items[key] = value) };
  };

  it("round-trips through storage", () => {
    const storage = memory();
    const settings: SpaceMouseSettings = { ...withRow("tilt", { reversed: true, speed: 2 }, withRow("spin", { enabled: false })), sensitivity: 2, panZoom: false, dominant: true, zoomDirection: "forwardBack" };
    writeSettings(storage, settings);
    expect(readSettings(storage)).toEqual(settings);
  });

  it("reads the settings stored by earlier versions: reversals and the swap of zoom and pan", () => {
    const old = memory({ [SETTINGS_KEY]: JSON.stringify({ sensitivity: 0.5, invert: { panX: false, panY: false, zoom: true, tilt: true, spin: false, roll: false }, swapZoomPan: true }) });
    const read = readSettings(old);
    expect(read.sensitivity).toBe(0.5);
    expect(read.zoomDirection).toBe("upDown");
    expect(read.axes.zoom).toEqual({ device: null, enabled: true, speed: 1, reversed: true });
    expect(read.axes.tilt.reversed).toBe(false);
    expect(read.axes.spin.reversed).toBe(true);
    expect(readSettings(memory({ [SETTINGS_KEY]: JSON.stringify({ swapZoomPan: false }) })).zoomDirection).toBe("forwardBack");
    expect(readSettings(memory({ [SETTINGS_KEY]: JSON.stringify({ swapZoomPan: "yes" }) })).zoomDirection).toBe("upDown");
    expect(readSettings(memory({ [SETTINGS_KEY]: JSON.stringify({ version: 3, zoomDirection: "forwardBack" }) })).zoomDirection).toBe("forwardBack");
    expect(readSettings(memory({ [SETTINGS_KEY]: JSON.stringify({ version: 3, zoomDirection: "upDown" }) })).zoomDirection).toBe("upDown");
    expect(readSettings(memory({ [SETTINGS_KEY]: JSON.stringify({ version: SETTINGS_VERSION, zoomDirection: "upDown" }) })).zoomDirection).toBe("upDown");
  });

  it("falls back to the defaults on malformed or blocked storage", () => {
    expect(readSettings(memory({ [SETTINGS_KEY]: "{not json" }))).toEqual(defaultSettings());
    const malformed = { sensitivity: 3, zoomDirection: "sideways", dominant: "yes", axes: { tilt: { enabled: "no", speed: 3, reversed: true }, spin: null } };
    expect(readSettings(memory({ [SETTINGS_KEY]: JSON.stringify(malformed) }))).toEqual(withRow("roll", { reversed: true }, withRow("spin", { reversed: true })));
    const blocked = {
      getItem: (): string | null => {
        throw new Error("SecurityError");
      },
      setItem: (): void => {
        throw new Error("QuotaExceeded");
      },
    };
    expect(readSettings(blocked)).toEqual(defaultSettings());
    expect(() => writeSettings(blocked, defaultSettings())).not.toThrow();
    expect(readSettings(undefined)).toEqual(defaultSettings());
  });
});

describe("settings stored before roll and spin last changed sign", () => {
  const stored = (value: object) => ({ getItem: () => JSON.stringify(value) });
  const reversed = { reversed: true, enabled: true, speed: 1 };
  const axes = { panX: reversed, zoom: reversed, panY: reversed, tilt: reversed, roll: reversed, spin: reversed };

  it("drop the reversal of roll and spin and keep everything else", () => {
    const read = readSettings(stored({ sensitivity: 2, dominant: true, zoomDirection: "upDown", axes: { ...axes, spin: { reversed: true, enabled: false, speed: 2 } } }));
    expect(read.axes.roll.reversed).toBe(true);
    expect(read.axes.spin).toEqual({ device: null, reversed: true, enabled: false, speed: 2 });
    for (const axis of ["panX", "zoom", "panY"] as const) expect(read.axes[axis].reversed).toBe(true);
    expect(read.axes.tilt.reversed).toBe(false);
    expect([read.sensitivity, read.dominant, read.zoomDirection]).toEqual([2, true, "upDown"]);
    expect(readSettings(stored({ invert: { roll: true, spin: true, tilt: true } })).axes.tilt.reversed).toBe(false);
  });

  it("drop them too when stored by version 3, before roll and spin traded places", () => {
    const read = readSettings(stored({ version: 3, axes: { roll: reversed, spin: reversed } }));
    expect(read).toEqual(defaultSettings());
  });

  it("drop them too when stored by version 2, which had the other sign", () => {
    const read = readSettings(stored({ version: 2, sensitivity: 4, axes: { ...axes, roll: { reversed: true, enabled: true, speed: 0.5 } } }));
    expect([read.axes.roll, read.axes.spin.reversed]).toEqual([{ device: null, reversed: true, enabled: true, speed: 0.5 }, true]);
    for (const axis of ["panX", "zoom", "panY"] as const) expect(read.axes[axis].reversed).toBe(true);
    expect(read.axes.tilt.reversed).toBe(false);
    expect(read.sensitivity).toBe(4);
    expect(SETTINGS_VERSION).toBe(5);
  });

  it("keep both reversals once stored with the current version", () => {
    const read = readSettings(stored({ version: SETTINGS_VERSION, axes }));
    expect(read.axes.roll.reversed && read.axes.spin.reversed).toBe(true);
    const items: Record<string, string> = {};
    writeSettings({ setItem: (key: string, value: string) => void (items[key] = value) }, withRow("spin", { reversed: true }));
    expect(JSON.parse(items[SETTINGS_KEY]!).version).toBe(SETTINGS_VERSION);
    expect(readSettings({ getItem: () => items[SETTINGS_KEY]! }).axes.spin.reversed).toBe(true);
  });
});

describe("device axes of each row", () => {
  it("default to the channels the frame gives them, following the zoom direction", () => {
    const settings = defaultSettings();
    expect(SPACE_ROWS.map((axis) => deviceOf(settings, axis))).toEqual([0, 2, 1, 3, 5, 4]);
    expect(deviceOf({ ...settings, zoomDirection: "forwardBack" }, "zoom")).toBe(1);
    expect(defaultDevice("panY", "forwardBack")).toBe(2);
  });

  it("read the chosen channel, with the sign of the row, and a Reversed applies after", () => {
    const remapped = assignDevice(defaultSettings(), "panX", 4);
    expect(motionOf(at([0, 0, 0], [0, full, 0]), remapped, 1)!.pan[0]).toBeCloseTo(1.5);
    expect(motionOf(at([full, 0, 0]), remapped, 1)!.pan[0]).toBe(0);
    expect(motionOf(at([0, 0, 0], [0, full, 0]), withRow("panX", { reversed: true }, remapped), 1)!.pan[0]).toBeCloseTo(-1.5);
  });

  it("swap with the row that read the chosen channel, so each channel drives one row", () => {
    const swapped = assignDevice(defaultSettings(), "tilt", 5);
    expect([deviceOf(swapped, "tilt"), deviceOf(swapped, "roll")]).toEqual([5, 3]);
    expect(new Set(SPACE_ROWS.map((axis) => deviceOf(swapped, axis))).size).toBe(6);
    expect(assignDevice(swapped, "tilt", 5)).toEqual(swapped);
  });

  it("are stored from the current version and reset by Reset Axes", () => {
    const items: Record<string, string> = {};
    const swapped = assignDevice(defaultSettings(), "zoom", 0);
    writeSettings({ setItem: (key: string, value: string) => void (items[key] = value) }, swapped);
    const read = readSettings({ getItem: () => items[SETTINGS_KEY]! });
    expect(read).toEqual(swapped);
    expect(deviceOf(read, "panX")).toBe(2);
    expect(resetDevices(read)).toEqual(defaultSettings());
    expect(readSettings({ getItem: () => JSON.stringify({ version: 3, axes: { zoom: { device: 0 } } }) }).axes.zoom.device).toBeNull();
    expect(readSettings({ getItem: () => JSON.stringify({ version: 4, axes: { zoom: { device: 9 } } }) }).axes.zoom.device).toBeNull();
    expect(readSettings({ getItem: () => JSON.stringify({ version: 4, axes: { zoom: { device: 0 } } }) }).axes.zoom.device).toBe(0);
  });
});

describe("the defaults are the signs found right on a device", () => {
  /** The panel setting found right under the earlier code: Up/Down, panY on Y, zoom on Z, and panY, tilt, roll, spin Reversed. */
  const earlier = (axis: SpaceAxis, state: State): SpaceMotion => {
    const channels = [...state.translation, ...state.rotation].map((value) => deflection(value, full));
    const rows: Record<SpaceAxis, { channel: number; sign: number; reversed: boolean }> = {
      panX: { channel: 0, sign: 1, reversed: false },
      zoom: { channel: 2, sign: -1, reversed: false },
      panY: { channel: 1, sign: 1, reversed: true },
      tilt: { channel: 3, sign: -1, reversed: true },
      roll: { channel: 5, sign: 1, reversed: true },
      spin: { channel: 4, sign: 1, reversed: true },
    };
    const { channel, sign, reversed } = rows[axis];
    const speed = sign * channels[channel]! * (reversed ? -1 : 1);
    const value = Math.sign(speed) * speed * speed;
    return {
      pan: [axis === "panX" ? value * 1.5 : 0, axis === "panY" ? value * 1.5 : 0],
      zoom: axis === "zoom" ? Math.exp(-value * 1.5) : 1,
      rotation: [axis === "tilt" ? value * Math.PI : 0, axis === "spin" ? value * Math.PI : 0, axis === "roll" ? value * Math.PI : 0],
    };
  };
  const raw: [SpaceAxis, (v: number) => State][] = [
    ["panX", (v) => at([v, 0, 0])],
    ["panY", (v) => at([0, v, 0])],
    ["zoom", (v) => at([0, 0, v])],
    ["tilt", (v) => turnedBy([v, 0, 0])],
    ["spin", (v) => turnedBy([0, v, 0])],
    ["roll", (v) => turnedBy([0, 0, v])],
  ];

  it("show each action on its own axis, nothing Reversed, Up/Down", () => {
    const settings = defaultSettings();
    expect(settings.zoomDirection).toBe("upDown");
    expect((["panX", "panY", "zoom", "tilt", "spin", "roll"] as const).map((axis) => deviceOf(settings, axis))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(SPACE_ROWS.some((axis) => settings.axes[axis].reversed)).toBe(false);
    expect(settings.panZoom && settings.rotation && !settings.dominant).toBe(true);
  });

  it("move the view as that setting did, on each of the six axes and both senses", () => {
    for (const [axis, state] of raw) {
      for (const value of [full, -full, full / 2]) {
        const expected = earlier(axis, state(value));
        const motion = motionOf(state(value), defaultSettings(), 1)!;
        expect(motion.pan[0]).toBeCloseTo(expected.pan[0]);
        expect(motion.pan[1]).toBeCloseTo(expected.pan[1]);
        expect(motion.zoom).toBeCloseTo(expected.zoom);
        motion.rotation.forEach((component, i) => expect(component).toBeCloseTo(expected.rotation[i]!));
      }
    }
  });

  it("give untouched version 4 settings the new defaults and keep the motion of a customised version 4", () => {
    const base = defaultSettings();
    const untouched = readSettings({ getItem: () => JSON.stringify({ version: 4, sensitivity: 2, zoomDirection: "forwardBack", axes: { tilt: { speed: 2 } } }) });
    expect(untouched).toEqual({ ...base, sensitivity: 2, axes: { ...base.axes, tilt: { ...base.axes.tilt, speed: 2 } } });
    const custom = readSettings({ getItem: () => JSON.stringify({ version: 4, zoomDirection: "upDown", axes: { zoom: { reversed: true }, tilt: { reversed: true } } }) });
    expect(custom.zoomDirection).toBe("forwardBack");
    // Version 4 with Up/Down: zoom reads Y with sign -1, panY Z with +1, tilt X with -1, spin Y and roll Z with +1.
    const c = [0, -1, 1, 1, 1, 1];
    const square = (value: number) => Math.sign(value) * value * value;
    const motion = motionOf(at([0, -full, full], [full, full, full]), custom, 1)!;
    expect(Math.log(motion.zoom) / -1.5).toBeCloseTo(square(c[1]!));
    expect(motion.pan[1] / 1.5).toBeCloseTo(square(c[2]!));
    expect(motion.rotation[0] / Math.PI).toBeCloseTo(square(c[3]!));
    expect(motion.rotation[1] / Math.PI).toBeCloseTo(square(c[4]!));
    expect(motion.rotation[2] / Math.PI).toBeCloseTo(square(c[5]!));
  });
});

describe("motionOf with a filter", () => {
  const dominant = { ...defaultSettings(), dominant: true, zoomDirection: "forwardBack" as const };
  const frames = (states: State[], settings: SpaceMouseSettings, dt = 1 / 60) => {
    const filter = idleFilter();
    return states.map((state) => motionOf(state, settings, dt, NOMINAL_RANGE, filter));
  };

  it("keeps a tilt dominant while the push it causes briefly outgrows it", () => {
    // Tilting away also pushes the cap away, which pans with the forward/back zoom direction, and lifts it a little, which zooms.
    const tilt = (angle: number, push: number, lift: number) => at([4, -lift, push], [angle, 0, 0]);
    const states = [tilt(200, 120, 20), tilt(210, 230, 30), tilt(205, 180, 25), tilt(220, 260, 40), tilt(215, 150, 20), tilt(200, 140, 10)];
    for (const motion of frames(states, dominant)) {
      expect(motion!.rotation[0]).toBeGreaterThan(0);
      expect(motion!.pan).toEqual([0, 0]);
      expect(motion!.zoom).toBe(1);
    }
  });

  it("gives up the dominant axis to one deflected well past it", () => {
    const motions = frames([turnedBy([200, 0, 0]), ...Array.from({ length: 60 }, () => turnedBy([60, 300, 0]))], dominant);
    expect(motions.at(-1)!.rotation[0]).toBeCloseTo(0, 6);
    expect(motions.at(-1)!.rotation[1]).toBeLessThan(0);
  });

  it("keeps a turn leading in free mode while the cap is pushed, and lets the push in gradually", () => {
    const free = { ...defaultSettings(), zoomDirection: "forwardBack" as const };
    const zooms = frames([turnedBy([250, 0, 0]), at([0, -260, 0], [250, 0, 0]), at([0, -300, 0], [250, 0, 0])], free).map((motion) => motion!.zoom);
    expect(zooms[0]).toBe(1);
    expect(zooms[1]).toBeLessThan(1);
    expect(Math.abs(Math.log(zooms[1]!))).toBeLessThan(Math.abs(Math.log(zooms[2]!)));
  });

  it("smooths a burst of reports: the speed changes by a share of the step per frame", () => {
    const states = [...Array.from({ length: 20 }, () => turnedBy([300, 0, 0])), turnedBy([40, 0, 0]), ...Array.from({ length: 10 }, () => turnedBy([300, 0, 0]))];
    const angles = frames(states, dominant).map((motion) => Math.abs(motion!.rotation[0]));
    const steady = angles[19]!;
    for (let k = 1; k < angles.length; k++) expect(Math.abs(angles[k]! - angles[k - 1]!)).toBeLessThan(steady * 0.3);
  });

  it("eases out once the cap is at rest, then stops", () => {
    const motions = frames([...Array.from({ length: 30 }, () => turnedBy([0, 300, 0])), ...Array.from({ length: 120 }, () => idleState())], dominant);
    expect(motions[30]!.rotation[1]).toBeLessThan(0);
    expect(Math.abs(motions[31]!.rotation[1])).toBeLessThan(Math.abs(motions[30]!.rotation[1]));
    expect(motions.at(-1)).toBeNull();
  });
});

describe("the rotation centre of the device", () => {
  it("is chosen when a motion starts after a pause and kept through it", () => {
    const pivot = new SpacePivot();
    let calls = 0;
    const choose = () => new Vector3(++calls, 0, 0);
    expect(pivot.at(0, choose).x).toBe(1);
    expect(pivot.at(16, choose).x).toBe(1);
    expect(pivot.at(16 + PIVOT_PAUSE_MS - 1, choose).x).toBe(1);
    expect(pivot.at(16 + 2 * PIVOT_PAUSE_MS, choose).x).toBe(2);
  });

  it("shows its marker during a motion and for half a second after the last step", () => {
    const pivot = new SpacePivot();
    const choose = () => new Vector3();
    expect(pivot.markerShown(0)).toBe(false);
    pivot.at(1000, choose);
    pivot.at(1016, choose);
    expect(pivot.markerShown(1016)).toBe(true);
    expect(pivot.markerShown(1016 + PIVOT_LINGER_MS)).toBe(true);
    expect(pivot.markerShown(1016 + PIVOT_LINGER_MS + 1)).toBe(false);
    pivot.at(1016 + 2 * PIVOT_PAUSE_MS, choose);
    expect(pivot.markerShown(1016 + 2 * PIVOT_PAUSE_MS)).toBe(true);
  });

  it("shows the marker by default and keeps a stored choice", () => {
    expect(defaultSettings().showCenter).toBe(true);
    const stored = { getItem: () => JSON.stringify({ version: SETTINGS_VERSION, showCenter: false }) };
    expect(readSettings(stored).showCenter).toBe(false);
  });

  it("stays put and inside the model through a long run of turns, zooms and pans", () => {
    const sphere = { centre: new Vector3(10, -5, 3), radius: 50 };
    const view = { centre: new Vector3(0, 0, 0), orientation: new Quaternion(), half: 60 };
    const pivot = new SpacePivot();
    // The worst case for the choice: no face under the window centre, which the pans move far away.
    const choose = () => clampToSphere(view.centre, sphere.centre, sphere.radius);
    const inView = (point: Vector3) => point.clone().sub(view.centre).applyQuaternion(view.orientation.clone().invert());
    let seed = 7;
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    let now = 0;
    let farthest = 0;
    for (let motion = 0; motion < 60; motion++) {
      now += 2 * PIVOT_PAUSE_MS;
      const first = pivot.at(now, choose).clone();
      for (let frame = 0; frame < 200; frame++) {
        now += 16;
        const centre = pivot.at(now, choose);
        expect(centre.equals(first)).toBe(true);
        expect(centre.distanceTo(sphere.centre)).toBeLessThanOrEqual(sphere.radius + 1e-9);
        const seen = inView(centre);
        const turned = orbitAbout(view.centre, view.orientation, cameraTurn([0.02 * noise(), 0.03, 0.02 * noise()]).invert(), centre);
        view.centre.copy(turned.centre);
        view.orientation.copy(turned.orientation);
        expect(inView(centre).distanceTo(seen)).toBeLessThan(1e-6);
        view.half *= Math.exp(0.01 * noise());
        view.centre.add(new Vector3(2 * noise() + 0.5, 2 * noise(), 0).applyQuaternion(view.orientation));
        farthest = Math.max(farthest, view.centre.distanceTo(sphere.centre));
      }
    }
    expect(farthest).toBeGreaterThan(sphere.radius);
  });
});

describe("nearestOnSight", () => {
  const direction = new Vector3(0, 0, -1);
  it("stays on the sight line when it crosses the sphere", () => {
    const point = nearestOnSight(new Vector3(10, 0, -50), 30, new Vector3(0, 0, 0), direction);
    expect(point.x).toBeCloseTo(0);
    expect(point.y).toBeCloseTo(0);
    expect(point.z).toBeCloseTo(-50);
  });
  it("lands on the sphere nearest the line when it misses it", () => {
    const centre = new Vector3(200, 0, -50);
    const point = nearestOnSight(centre, 30, new Vector3(0, 0, 0), direction);
    expect(point.distanceTo(centre)).toBeCloseTo(30);
    expect(point.x).toBeCloseTo(170);
    expect(point.z).toBeCloseTo(-50);
  });
});

describe("the device opened at start", () => {
  const multiAxis = [{ usagePage: 0x01, usage: 0x08 }];
  const receiver = { vendorId: 0x046d, productId: 0xc52b, collections: [{ usagePage: 0xff00, usage: 0x01 }] };
  const compact = { vendorId: 0x256f, productId: 0xc635, collections: multiAxis };
  const vendorPart = { vendorId: 0x256f, productId: 0xc635, collections: [{ usagePage: 0xff00, usage: 0x01 }] };

  it("skips the other devices of both vendors and takes the multi-axis collection", () => {
    expect(pickSpaceMouse([receiver, vendorPart, compact], null)).toBe(compact);
    expect(pickSpaceMouse([receiver, vendorPart], null)).toBeUndefined();
    expect(pickSpaceMouse([{ vendorId: 0x1234, productId: 1, collections: multiAxis }], null)).toBeUndefined();
  });

  it("prefers the device last connected, even one that declares another usage", () => {
    const older = { vendorId: 0x046d, productId: 0xc626, collections: multiAxis };
    const odd = { vendorId: 0x256f, productId: 0xc650, collections: [{ usagePage: 0x01, usage: 0x04 }] };
    expect(pickSpaceMouse([older, compact], { vendorId: 0x256f, productId: 0xc635 })).toBe(compact);
    expect(pickSpaceMouse([older, odd], { vendorId: 0x256f, productId: 0xc650 })).toBe(odd);
    expect(pickSpaceMouse([vendorPart, compact], { vendorId: 0x256f, productId: 0xc635 })).toBe(compact);
  });

  it("remembers the device connected across visits", () => {
    const stored = new Map<string, string>();
    const storage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) };
    expect(readRememberedDevice(storage)).toBeNull();
    writeRememberedDevice(storage, compact);
    expect(stored.get(DEVICE_KEY)).toBe(JSON.stringify({ vendorId: 0x256f, productId: 0xc635 }));
    expect(readRememberedDevice(storage)).toEqual({ vendorId: 0x256f, productId: 0xc635 });
    stored.set(DEVICE_KEY, "{broken");
    expect(readRememberedDevice(storage)).toBeNull();
  });
});

describe("the rotation centre marker", () => {
  it("is drawn only while it lies whole inside the graphics window", () => {
    expect(markerInside(400, 300, 800, 600, SPACE_MARKER_RADIUS)).toBe(true);
    expect(markerInside(SPACE_MARKER_RADIUS, 300, 800, 600, SPACE_MARKER_RADIUS)).toBe(true);
    expect(markerInside(4, 300, 800, 600, SPACE_MARKER_RADIUS)).toBe(false);
    expect(markerInside(400, 598, 800, 600, SPACE_MARKER_RADIUS)).toBe(false);
    expect(markerInside(-50, -50, 800, 600, SPACE_MARKER_RADIUS)).toBe(false);
  });
});
