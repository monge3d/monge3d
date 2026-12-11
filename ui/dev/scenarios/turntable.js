// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, expectStatus, field, more, okAndWait, pick, settled, tab, viewportBox } from "./helpers.js";

/**
 * Render > Movie > Turntable: a block turned a whole turn in one second at 24 frames per second,
 * 320 x 240, saved as WebM. The file is read back: EBML header, track, duration, frames and
 * keyframes, cues. Then Record, Pause and Stop save a second movie of the graphics window. Where
 * the browser has no video encoder, the commands must say so and nothing else is checked.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function turntable(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await settled(page);
  const before = await viewportBox(page);

  await tab(page, "Render");
  const encoder = await page.evaluate(async () => {
    if (typeof window.VideoEncoder === "undefined") return "none";
    const config = { codec: "vp09.00.31.08", width: 320, height: 240, framerate: 24, bitrate: 500000 };
    return (await window.VideoEncoder.isConfigSupported(config)).supported ? "vp9" : "no-vp9";
  });
  console.log(`video encoder in the capture browser: ${encoder}`);

  if (encoder !== "vp9") {
    if (encoder === "none") check(await button(page, "Turntable").isDisabled(), "Turntable should be unavailable without a video encoder");
    await shot("no-encoder");
    return;
  }

  /** @param {string} path */
  const summary = async (path) => {
    const bytes = await readFile(path);
    check(bytes.subarray(0, 4).toString("hex") === "1a45dfa3", `a WebM file starts with the EBML magic, got ${bytes.subarray(0, 4).toString("hex")}`);
    return page.evaluate(async (data) => {
      const webm = await import("/src/render/webm.ts");
      const raw = Uint8Array.from(window.atob(data), (c) => c.charCodeAt(0));
      const read = webm.summarizeWebm(raw);
      const blob = new window.Blob([raw], { type: "video/webm" });
      const video = document.createElement("video");
      video.muted = true;
      video.src = window.URL.createObjectURL(blob);
      const playable = await new Promise((resolve) => {
        video.onloadedmetadata = () => resolve({ width: video.videoWidth, height: video.videoHeight, duration: video.duration });
        video.onerror = () => resolve(null);
        window.setTimeout(() => resolve(null), 5000);
      });
      return { ...read, times: read.times.slice(0, 3), playable };
    }, bytes.toString("base64"));
  };

  await button(page, "Turntable").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("File Name").fill("spin");
  await dialog.getByLabel("Size").selectOption("custom");
  await field(page, "Width", "320");
  await field(page, "Height", "240");
  await dialog.getByLabel("Frames per Second").selectOption("24");
  await field(page, "Duration", "1");
  await dialog.getByLabel("Background").selectOption("white");
  await page.waitForTimeout(300);
  await shot("turntable-dialog");
  const download = page.waitForEvent("download", { timeout: 60000 });
  await button(page, "OK").click();
  const saved = await download;
  check(saved.suggestedFilename() === "spin.webm", `the movie is named ${saved.suggestedFilename()}`);
  const spin = await summary(await saved.path());
  console.log(`turntable: ${JSON.stringify(spin)}`);
  check(spin.docType === "webm" && spin.codec === "V_VP9", `WebM VP9 expected, got ${spin.docType} ${spin.codec}`);
  check(spin.width === 320 && spin.height === 240, `320 x 240 expected, got ${spin.width} x ${spin.height}`);
  check(spin.frames === 24, `24 frames expected, got ${spin.frames}`);
  check(Math.abs(spin.durationMs - 1000) < 1, `1 s expected, got ${spin.durationMs} ms`);
  check(spin.keyframes >= 1 && spin.cues === spin.clusters && spin.cuesValid, `keyframes ${spin.keyframes}, clusters ${spin.clusters}, cues ${spin.cues}`);
  check(spin.playable !== null && spin.playable.width === 320, `the browser should open the movie, got ${JSON.stringify(spin.playable)}`);
  await expectStatus(page, "spin.webm");

  // Any vector as the axis: an edge of the block, then its direction reversed.
  await button(page, "Turntable").click();
  const turning = page.getByRole("dialog");
  check((await turning.getByLabel("Axis").locator("option").allTextContents()).join("|") === "Screen Vertical|XC of the Part|YC of the Part|ZC of the Part|Specified Vector", "the turntable turns about the screen vertical, a principal axis or a vector");
  await turning.getByLabel("File Name").fill("edge");
  await turning.getByLabel("Axis").selectOption("vector");
  check(await turning.getByRole("button", { name: "OK", exact: true }).isDisabled(), "OK should wait for the vector");
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:zmax/, 8);
  await turning.getByRole("button", { name: "Reverse Direction" }).waitFor();
  await turning.getByRole("button", { name: "Reverse Direction" }).click();
  await turning.getByLabel("Size").selectOption("custom");
  await field(page, "Width", "320");
  await field(page, "Height", "240");
  await turning.getByLabel("Frames per Second").selectOption("24");
  await field(page, "Duration", "0.5");
  check(!(await turning.getByRole("button", { name: "OK", exact: true }).isDisabled()), "OK should be offered once the vector is given");
  await shot("turntable-vector");
  const edgeDownload = page.waitForEvent("download", { timeout: 60000 });
  await button(page, "OK").click();
  const edgeSpin = await summary(await (await edgeDownload).path());
  check(edgeSpin.frames === 12 && edgeSpin.width === 320, `12 frames of 320 pixels expected about the edge, got ${edgeSpin.frames} of ${edgeSpin.width}`);
  await expectStatus(page, "edge.webm");

  await button(page, "Record").click();
  await page.getByRole("dialog").getByLabel("File Name").fill("session");
  await button(page, "Record").last().click();
  await expectStatus(page, "Recording");
  const began = Date.now();
  await page.waitForTimeout(1200);
  await button(page, "Pause Recording").click();
  await expectStatus(page, "paused");
  const pausedAt = Date.now();
  await shot("recording-paused");
  await page.waitForTimeout(600);
  await button(page, "Resume Recording").click();
  const pausedFor = Date.now() - pausedAt;
  await page.waitForTimeout(800);
  const recorded = page.waitForEvent("download", { timeout: 30000 });
  await button(page, "Stop Recording").click();
  const movie = await recorded;
  check(movie.suggestedFilename() === "session.webm", `the recording is named ${movie.suggestedFilename()}`);
  const live = await summary(await movie.path());
  console.log(`recording: ${JSON.stringify(live)}`);
  check(live.frames > 5 && live.keyframes >= 1, `frames recorded: ${live.frames}`);
  // Software rendering stretches the clicks, so the ceiling is the wall time minus the pause, not a fixed figure.
  const wall = Date.now() - began;
  check(live.durationMs > 1500 && live.durationMs < wall - pausedFor + 300, `the pause is left out of the duration, got ${live.durationMs} ms of ${wall} ms with ${pausedFor} ms paused`);
  check(live.width === Math.round(before.width / 2) * 2 || Math.abs(live.width - before.width) <= 2, `the recording is at the window's size, got ${live.width}`);

  await settled(page);
  const after = await viewportBox(page);
  check(Math.round(after.width) === Math.round(before.width) && Math.round(after.height) === Math.round(before.height), "the graphics window changed size");
  await shot("finished");
}
