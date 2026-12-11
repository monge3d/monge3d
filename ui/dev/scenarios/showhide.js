// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, frames, hoverUntil, more, okAndWait, probe, settled, tab } from "./helpers.js";

/**
 * Show and Hide (Ctrl+W), by type only: the solid bodies hidden and shown, the datum planes
 * hidden and still hidden after the engine forgot the part and the page was reloaded, then
 * everything hidden and shown by the All row.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function showhide(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "Datum Plane").click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("byCoefficients");
  await field(page, "d", "25");
  await okAndWait(page, "Datum Plane (2)");
  const at = await hoverUntil(page, /^face:box:1/);
  const under = async () => {
    await page.mouse.move(at.x + 1, at.y);
    await page.mouse.move(at.x, at.y);
    await frames(page);
    return (await probe(page)) ?? "";
  };
  const shown = async (/** @type {string} */ label) => (await dialog.getByLabel(`Shown ${label}`).textContent()) ?? "";

  await tab(page, "View");
  await button(page, "Show and Hide").click();
  await dialog.getByRole("list", { name: "By type" }).waitFor();
  check((await shown("Solid Bodies")) === "1/1", "one solid body, shown");
  check((await shown("Datum Planes")) === "1/1", "one datum plane, shown");
  await shot("show-and-hide");

  await button(page, "Hide Solid Bodies").click();
  await settled(page);
  await page.waitForTimeout(400);
  check((await shown("Solid Bodies")) === "0/1", "the solid body is hidden");
  check(!/^face:box/.test(await under()), "a hidden body is not under the pointer");
  await shot("solids-hidden");
  await button(page, "Show Solid Bodies").click();
  await settled(page);
  await page.waitForTimeout(400);
  check(/^face:box/.test(await under()), "the body is shown again");

  await button(page, "Hide Datum Planes").click();
  await dialog.getByLabel("Shown Datum Planes").filter({ hasText: /^0\/1$/ }).waitFor();
  await button(page, "Close").first().click();
  await page.waitForTimeout(2500);
  check((await page.evaluate(() => window.fetch("/engine/restart", { method: "POST" }).then((response) => response.status))) === 204, "the bench could not stop the engine");
  await page.reload();
  await navigator.getByText("Datum Plane (2)", { exact: true }).waitFor({ timeout: 60000 });
  await settled(page);
  await tab(page, "View");
  await button(page, "Show and Hide").click();
  await dialog.getByRole("list", { name: "By type" }).waitFor();
  check((await shown("Datum Planes")) === "0/1", "the datum plane should still be hidden after reopening");
  check((await shown("Solid Bodies")) === "1/1", "the solid body should still be shown after reopening");
  await shot("reopened");
  await button(page, "Hide All").click();
  await dialog.getByLabel("Shown Datum Planes").filter({ hasText: /^0\/1$/ }).waitFor();
  await settled(page);
  await page.waitForTimeout(400);
  check(await button(page, "Hide All").isDisabled(), "nothing is left to hide");
  await shot("all-hidden");
  await dialog.getByRole("button", { name: "Show All", exact: true }).click();
  await settled(page);
  await page.waitForTimeout(400);
  check((await shown("Solid Bodies")) === "1/1" && (await shown("Datum Planes")) === "1/1", "All shows every type again");
  await button(page, "Close").first().click();
}
