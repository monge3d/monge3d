// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The graphics card of the desktop shell, apart from Electron so that it is tested anywhere.

/** Windows' own per application choice, the one its Graphics settings page writes. */
export const GPU_PREFERENCE_KEY = "HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences";
/** 2 is High performance; 1 Power saving; 0 Let Windows decide. */
export const HIGH_PERFORMANCE = "GpuPreference=2;";

/**
 * The `reg.exe` arguments that bring the value named after `exe` to the preference, or null when
 * nothing is to be done. Off removes only the value this shell writes, so a choice made in
 * Windows' settings stays.
 *
 * @param {string} exe
 * @param {boolean} on
 * @param {string | null} current the value's data, null when absent
 * @returns {string[] | null}
 */
export function gpuPreferenceCommand(exe, on, current) {
  if (on) return current === HIGH_PERFORMANCE ? null : ["add", GPU_PREFERENCE_KEY, "/v", exe, "/t", "REG_SZ", "/d", HIGH_PERFORMANCE, "/f"];
  return current === HIGH_PERFORMANCE ? ["delete", GPU_PREFERENCE_KEY, "/v", exe, "/f"] : null;
}

/**
 * The data of the value named `exe` in the output of `reg query <key> /v <exe>`, or null.
 *
 * @param {string} output
 * @param {string} exe
 * @returns {string | null}
 */
export function parseRegQuery(output, exe) {
  const wanted = exe.toLowerCase();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s+(.+?)\s+REG_SZ\s+(.*)$/.exec(line);
    if (match && match[1].toLowerCase() === wanted) return match[2].trim();
  }
  return null;
}

/**
 * @typedef {{ name: string; active: boolean }} GraphicsAdapter
 */

/**
 * The adapters Chromium found, from `app.getGPUInfo("complete")`, the one it draws with marked.
 *
 * @param {unknown} info
 * @returns {GraphicsAdapter[]}
 */
export function graphicsAdapters(info) {
  const devices = /** @type {{ gpuDevice?: unknown }} */ (info ?? {}).gpuDevice;
  if (!Array.isArray(devices)) return [];
  const hex = (/** @type {unknown} */ id) => (typeof id === "number" ? `0x${id.toString(16).padStart(4, "0")}` : "?");
  return devices
    .filter((device) => device && typeof device === "object")
    .map((device) => {
      const { deviceString, vendorString, vendorId, deviceId, active } = /** @type {Record<string, unknown>} */ (device);
      const named = [vendorString, deviceString].filter((part) => typeof part === "string" && part.length > 0).join(" ");
      return { name: named || `vendor ${hex(vendorId)} device ${hex(deviceId)}`, active: active === true };
    });
}

/**
 * One line of the desktop log about the graphics: the adapters, the one in use, and the renderer
 * Chromium's GL reports.
 *
 * @param {unknown} info
 * @returns {string}
 */
export function gpuLogLine(info) {
  const adapters = graphicsAdapters(info).map((adapter) => `${adapter.name}${adapter.active ? " (active)" : ""}`);
  const aux = /** @type {{ auxAttributes?: Record<string, unknown> }} */ (info ?? {}).auxAttributes ?? {};
  const renderer = typeof aux.glRenderer === "string" ? aux.glRenderer : "?";
  return `gpu adapters: ${adapters.join("; ") || "none"} | renderer: ${renderer}`;
}

/**
 * @typedef {{ highPerformance: boolean; graphicsInterface: "gl" | "d3d11" }} GpuSettings
 */

/**
 * `gpu.json` of the user data, each field falling back to its default: the high-performance card,
 * and on Windows ANGLE over OpenGL, whose drivers compile the path tracer in seconds where
 * Direct3D 11 takes more than a minute (decision 350).
 *
 * @param {string | null} text
 * @returns {GpuSettings}
 */
export function readGpuSettings(text) {
  /** @type {Record<string, unknown>} */
  let saved = {};
  try {
    const parsed = text === null ? null : JSON.parse(text);
    if (parsed && typeof parsed === "object") saved = parsed;
  } catch {
    // An unreadable file is the default.
  }
  return { highPerformance: saved.highPerformance !== false, graphicsInterface: saved.graphicsInterface === "d3d11" ? "d3d11" : "gl" };
}

/**
 * The share of the pixels of a region of a BGRA bitmap (`NativeImage.toBitmap`) that pass `test`.
 *
 * @param {Uint8Array} bitmap
 * @param {number} width
 * @param {{ x: number; y: number; width: number; height: number }} region
 * @param {(red: number, green: number, blue: number) => boolean} test
 * @returns {number}
 */
export function colourShare(bitmap, width, region, test) {
  let passed = 0;
  let count = 0;
  for (let y = region.y; y < region.y + region.height; y++) {
    for (let x = region.x; x < region.x + region.width; x++) {
      const at = 4 * (y * width + x);
      if (at + 3 >= bitmap.length) continue;
      count++;
      if (test(bitmap[at + 2], bitmap[at + 1], bitmap[at])) passed++;
    }
  }
  return count === 0 ? 0 : passed / count;
}
