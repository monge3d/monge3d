// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { colourShare, GPU_PREFERENCE_KEY, gpuLogLine, gpuPreferenceCommand, graphicsAdapters, HIGH_PERFORMANCE, parseRegQuery, readGpuSettings } from "../../packaging/desktop/gpu.mjs";

const EXE = "C:\\Users\\me\\AppData\\Local\\Programs\\Monge3D\\Monge3D.exe";

describe("the desktop shell's graphics card", () => {
  // The value Windows' Graphics settings writes for High performance, per executable path:
  // elevenforum.com/t/change-graphics-performance-preference-for-apps-in-windows-11.5675
  it("writes Windows' high performance value for the executable", () => {
    expect(GPU_PREFERENCE_KEY).toBe("HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences");
    expect(HIGH_PERFORMANCE).toBe("GpuPreference=2;");
    expect(gpuPreferenceCommand(EXE, true, null)).toEqual(["add", GPU_PREFERENCE_KEY, "/v", EXE, "/t", "REG_SZ", "/d", "GpuPreference=2;", "/f"]);
    expect(gpuPreferenceCommand(EXE, true, "GpuPreference=1;")).toEqual(["add", GPU_PREFERENCE_KEY, "/v", EXE, "/t", "REG_SZ", "/d", "GpuPreference=2;", "/f"]);
    expect(gpuPreferenceCommand(EXE, true, "GpuPreference=2;")).toBeNull();
  });

  it("turned off, removes only its own value", () => {
    expect(gpuPreferenceCommand(EXE, false, "GpuPreference=2;")).toEqual(["delete", GPU_PREFERENCE_KEY, "/v", EXE, "/f"]);
    expect(gpuPreferenceCommand(EXE, false, "GpuPreference=1;")).toBeNull();
    expect(gpuPreferenceCommand(EXE, false, null)).toBeNull();
  });

  it("reads the value out of reg query, whatever the case of the path", () => {
    const output = `\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\DirectX\\UserGpuPreferences\r\n    ${EXE.toUpperCase()}    REG_SZ    GpuPreference=2;\r\n\r\n`;
    expect(parseRegQuery(output, EXE)).toBe("GpuPreference=2;");
    expect(parseRegQuery(output, "C:\\other.exe")).toBeNull();
  });

  it("lists every adapter Chromium found and marks the one it draws with", () => {
    const info = {
      gpuDevice: [
        { active: true, vendorId: 0x8086, deviceId: 0x9bc4, vendorString: "Intel", deviceString: "Intel(R) UHD Graphics" },
        { active: false, vendorId: 0x10de, deviceId: 0x1f91, deviceString: "NVIDIA GeForce GTX 1650" },
        { active: false, vendorId: 0x1414, deviceId: 0x8c },
      ],
      auxAttributes: { glRenderer: "ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)" },
    };
    expect(graphicsAdapters(info)).toEqual([
      { name: "Intel Intel(R) UHD Graphics", active: true },
      { name: "NVIDIA GeForce GTX 1650", active: false },
      { name: "vendor 0x1414 device 0x008c", active: false },
    ]);
    expect(gpuLogLine(info)).toBe("gpu adapters: Intel Intel(R) UHD Graphics (active); NVIDIA GeForce GTX 1650; vendor 0x1414 device 0x008c | renderer: ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)");
    expect(graphicsAdapters({})).toEqual([]);
    expect(graphicsAdapters(null)).toEqual([]);
  });

  it("reads gpu.json field by field: the high-performance card through OpenGL by default", () => {
    expect(readGpuSettings(null)).toEqual({ highPerformance: true, graphicsInterface: "gl" });
    expect(readGpuSettings("not json")).toEqual({ highPerformance: true, graphicsInterface: "gl" });
    expect(readGpuSettings('{"highPerformance":false}')).toEqual({ highPerformance: false, graphicsInterface: "gl" });
    expect(readGpuSettings('{"graphicsInterface":"d3d11"}')).toEqual({ highPerformance: true, graphicsInterface: "d3d11" });
    expect(readGpuSettings('{"graphicsInterface":"vulkan"}')).toEqual({ highPerformance: true, graphicsInterface: "gl" });
  });

  it("counts the share of a region's pixels of a colour in a BGRA bitmap", () => {
    // Two by two, blue-green-red-alpha per pixel: the left column red, the right one black.
    const bitmap = new Uint8Array([0, 0, 255, 255, 0, 0, 0, 255, 0, 0, 255, 255, 0, 0, 0, 255]);
    const red = (r, g, b) => r > 200 && g < 50 && b < 50;
    expect(colourShare(bitmap, 2, { x: 0, y: 0, width: 2, height: 2 }, red)).toBe(0.5);
    expect(colourShare(bitmap, 2, { x: 0, y: 0, width: 1, height: 2 }, red)).toBe(1);
    expect(colourShare(bitmap, 2, { x: 1, y: 0, width: 1, height: 2 }, red)).toBe(0);
    expect(colourShare(bitmap, 2, { x: 0, y: 5, width: 1, height: 1 }, red)).toBe(0);
  });
});
