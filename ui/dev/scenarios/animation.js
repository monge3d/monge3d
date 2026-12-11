// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, expectStatus, expectVolume, field, more, okAndWait, settled, tab, viewportBox } from "./helpers.js";

/**
 * Tools > Animation: a block whose length is an expression, driven from 40 to 80 and back in eleven
 * frames. The frames are computed, stepped through and played from what was computed; the part
 * keeps its length all along, and the study is kept with the part. Render > Animation Movie makes a
 * WebM movie of the saved study at another frame rate and size, where the browser has a video encoder.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function animation(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const expressions = page.getByRole("dialog", { name: "Expressions" });
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "Tools");
  await button(page, "Expressions").click();
  await expressions.getByLabel("New expression name").fill("len");
  await expressions.getByLabel("New expression formula").fill("40");
  await expressions.getByRole("button", { name: "Create", exact: true }).click();
  await expressions.getByLabel("Value of len").getByText("40").waitFor();
  await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
  await expressions.waitFor({ state: "detached" });

  await tab(page, "Home");
  await more(page, "Block");
  await field(page, "Length (XC)", "len");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await settled(page);
  await expectVolume(page, 96000, 1);

  await tab(page, "Tools");
  await button(page, "Animation").click();
  const dialog = page.getByRole("dialog", { name: "Animation" });
  await dialog.getByLabel("Driven Value").locator("option", { hasText: "len" }).waitFor({ state: "attached" });
  await dialog.getByLabel("Driven Value").selectOption({ label: "len" });
  await dialog.getByRole("button", { name: "Add Track" }).click();
  await dialog.getByLabel("To 1").fill("80");
  await dialog.getByLabel("Frames per Second").fill("10");
  await dialog.getByLabel("Duration", { exact: true }).fill("1");
  await dialog.getByLabel("Back and Forth").check();
  check((await dialog.getByText("11 frames").count()) === 1, "one second at ten frames per second is eleven frames");

  await dialog.getByRole("button", { name: "Compute", exact: true }).click();
  await dialog.getByRole("button", { name: "Compute Again" }).waitFor({ timeout: 30000 });
  check((await dialog.getByLabel("Frame", { exact: true }).innerText()).startsWith("1 / 11"), "the first frame is shown once computed");
  await expectVolume(page, 96000, 1);
  await settled(page);
  const box = await viewportBox(page);
  const first = await page.screenshot({ clip: box });

  for (let k = 0; k < 5; k++) await dialog.getByRole("button", { name: "Step", exact: true }).click();
  check((await dialog.getByLabel("Frame", { exact: true }).innerText()).startsWith("6 / 11"), "five steps lead to the sixth frame");
  await settled(page);
  const middle = await page.screenshot({ clip: box });
  check(!first.equals(middle), "the sixth frame, twice as long, is drawn differently from the first");
  await shot("animation-middle-frame");

  // At a quarter speed the five frames left play for two seconds, long enough to see Pause on a loaded bench.
  await dialog.getByLabel("Speed", { exact: true }).selectOption("0.25");
  await dialog.getByRole("button", { name: "Play" }).click();
  await dialog.getByRole("button", { name: "Pause" }).waitFor();
  await dialog.getByRole("button", { name: "Play" }).waitFor({ timeout: 10000 });
  check((await dialog.getByLabel("Frame", { exact: true }).innerText()).startsWith("11 / 11"), "playback stops on the last frame");
  await expectVolume(page, 96000, 1);

  await dialog.getByRole("button", { name: "Save" }).click();
  await expectStatus(page, "Animation Animation1 saved with the part");
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await dialog.waitFor({ state: "detached" });
  await settled(page);
  const after = await page.screenshot({ clip: box });
  check(first.equals(after) || !middle.equals(after), "closing shows the part as it is");

  await button(page, "Animation").click();
  await dialog.getByRole("row", { name: "Track 1" }).waitFor();
  check((await dialog.getByLabel("To 1").inputValue()) === "80", "the saved study comes back with its track");
  await shot("animation-dialog");
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await dialog.waitFor({ state: "detached" });

  // Render > Animation Movie: the saved study computed again at 24 frames per second, rendered as it plays.
  await tab(page, "Render");
  const encoder = await page.evaluate(async () => {
    if (typeof window.VideoEncoder === "undefined") return "none";
    const config = { codec: "vp09.00.31.08", width: 320, height: 240, framerate: 24, bitrate: 500000 };
    return (await window.VideoEncoder.isConfigSupported(config)).supported ? "vp9" : "no-vp9";
  });
  if (encoder !== "vp9") {
    console.log(`video encoder in the capture browser: ${encoder}; the animation movie is not made`);
    return;
  }
  await button(page, "Animation Movie").click();
  const movie = page.getByRole("dialog", { name: "Animation Movie" });
  await movie.getByLabel("Animation", { exact: true }).selectOption("Animation1");
  await movie.getByLabel("File Name").fill("stretch");
  await movie.getByLabel("Size").selectOption("custom");
  await field(page, "Width", "320");
  await field(page, "Height", "240");
  await movie.getByLabel("Frames per Second").selectOption("24");
  await shot("animation-movie-dialog");
  const download = page.waitForEvent("download", { timeout: 60000 });
  await movie.getByRole("button", { name: "OK" }).click();
  const saved = await download;
  check(saved.suggestedFilename() === "stretch.webm", `the movie is named ${saved.suggestedFilename()}`);
  const bytes = await readFile(await saved.path());
  const read = await page.evaluate(async (data) => {
    const webm = await import("/src/render/webm.ts");
    const summary = webm.summarizeWebm(Uint8Array.from(window.atob(data), (c) => c.charCodeAt(0)));
    return { width: summary.width, height: summary.height, frames: summary.frames, durationMs: summary.durationMs };
  }, bytes.toString("base64"));
  console.log(`animation movie: ${JSON.stringify(read)}`);
  check(read.width === 320 && read.height === 240, `320 x 240 expected, got ${read.width} x ${read.height}`);
  // One second at 24 frames per second: 25 frames, both ends included, the movie one frame longer.
  check(read.frames === 25, `25 frames expected, got ${read.frames}`);
  check(Math.abs(read.durationMs - 25000 / 24) < 2, `${25000 / 24} ms expected, got ${read.durationMs}`);
  await movie.waitFor({ state: "detached" });
  await expectVolume(page, 96000, 1);
  await settled(page);
  await shot("after-animation-movie");
}
