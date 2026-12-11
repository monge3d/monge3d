// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The startup screen: the page told what it loaded as it started (interface, fonts, command index,
 * the engine's answer, then each library the engine loaded), and the screen, which a driven browser
 * is not shown, is played again from those lines: held on a library of the geometry library, then on
 * Ready, then once more with reduced motion, after which it goes away by itself. Each replay names its
 * quote, so that the pictures do not change from one run to the next.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function splash(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  /** @returns {Promise<{ name: string, what: string, quick?: boolean }[]>} */
  const said = () => page.evaluate(() => /** @type {any} */ (window).__monge3dSplash.lines());
  // The libraries arrive after the first part is shown, without holding it up.
  await page.waitForFunction(() => /** @type {any} */ (window).__monge3dSplash.lines().some((/** @type {{ what: string }} */ l) => l.what === "Open CASCADE"));
  const lines = await said();
  const names = lines.map((l) => l.name);
  for (const wanted of ["Monge3D", "Command index", "IBM Plex Sans", "monge3d-engine"]) {
    if (!names.includes(wanted)) throw new Error(`the startup did not tell ${wanted}: ${names.join(", ")}`);
  }
  if (!lines.some((l) => l.quick && /^libTK\w+\.so/.test(l.name))) throw new Error("no library of the geometry library was told");
  const engine = lines.find((l) => l.name === "monge3d-engine");
  if (!/^engine \S+, Open CASCADE \d/.test(engine?.what ?? "")) throw new Error(`the engine line says ${engine?.what}`);

  const screen = page.locator(".m3d-splash");
  const line = screen.locator("[data-splash-line]");
  await page.evaluate(() => /** @type {any} */ (window).__monge3dSplash.replay(true, "Open CASCADE", 0));
  await line.filter({ hasText: /Loading libTK/ }).waitFor();
  const original = screen.locator(".m3d-splash-original");
  if ((await original.getAttribute("lang")) !== "fr" || !(await screen.locator(".m3d-splash-source").textContent())?.startsWith("Gaspard Monge")) throw new Error("the first quote is not Monge's, in French");
  if (!(await screen.locator(".m3d-splash-translation").textContent())?.startsWith("To represent")) throw new Error("Monge's quote is not translated into English");
  await page.waitForTimeout(400);
  const version = (await screen.locator(".m3d-splash-version").textContent()) ?? "";
  if (!/^Version \d+\.\d+\.\d+ · build (\d+\+?|dev)/.test(version)) throw new Error(`the version line says ${version}`);
  if ((await screen.locator(".m3d-splash-legal").textContent()) !== "AGPL-3.0-or-later") throw new Error("the licence is not shown");
  await shot("splash-library");

  await page.evaluate(() => /** @type {any} */ (window).__monge3dSplash.replay(true, undefined, 2));
  await line.filter({ hasText: /^Ready$/ }).waitFor();
  if ((await original.getAttribute("lang")) !== "la" || (await screen.locator(".m3d-splash-translation").getAttribute("lang")) !== "en") throw new Error("the Latin quote is not marked, or not translated into English");
  await page.waitForTimeout(300);
  if ((await screen.locator(".m3d-splash-bar").getAttribute("aria-valuenow")) !== "100") throw new Error("the bar is not full at Ready");
  await shot("splash-ready");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => /** @type {any} */ (window).__monge3dSplash.replay(false, "font", 0));
  await line.filter({ hasText: "font" }).waitFor();
  await shot("splash-reduced-motion");
  await page.evaluate(() => /** @type {any} */ (window).__monge3dSplash.replay(false));
  await screen.waitFor({ state: "detached", timeout: 30000 });
  await page.emulateMedia({ reducedMotion: null });
  await shot("splash-gone");
}
