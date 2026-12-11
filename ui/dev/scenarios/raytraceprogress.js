// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, orient, settled, status, tab } from "./helpers.js";

/**
 * The status line of Ray Traced Studio counts the samples against their target while they are gathered,
 * in English, then in French once the language is changed.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function raytraceprogress(page, shot) {
  await page.setViewportSize({ width: 960, height: 640 });
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await tab(page, "Render");
  await settled(page);

  await button(page, "Ray Traced Studio").click();
  const counted = /^Ray Traced Studio: (\d+) \/ (\d+) samples$/;
  const started = await status(page);
  check(counted.test(started), `the status line counts the samples from the press on: "${started}"`);
  check(!started.includes("refining"), "the status line no longer says refining");
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-samples") ?? -1) >= 2, undefined, { polling: "raf", timeout: 240000 });
  await page.getByTestId("ray-trace-bar").getByRole("button", { name: "Pause" }).click();
  await page.getByTestId("ray-trace-bar").getByText(/^Paused:/).waitFor();
  const gathered = Number(await page.getByTestId("viewport").getAttribute("data-ray-samples"));
  const line = await status(page);
  const found = counted.exec(line);
  check(found !== null && Number(found[1]) === gathered && Number(found[2]) === 64, `the status line says ${gathered} / 64 samples: "${line}"`);
  await shot("status-english");

  // The bar of Ray Traced Studio has a Preferences button of its own.
  await tab(page, "File");
  await button(page, "Preferences").first().click();
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  await preferences.getByLabel("Language").selectOption("fr");
  await preferences.getByText("Préférences", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  // Applying the preferences redraws the bodies in the theme's colours, which gathers the samples again.
  const french = await status(page);
  check(/^Studio lancer de rayons : \d+ \/ 64 échantillons$/.test(french.replace(/\s/g, " ")), `the status line is in French: "${french}"`);
  await shot("status-french");
}
