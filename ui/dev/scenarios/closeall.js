// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, frames, more, okAndWait, settled, tab } from "./helpers.js";

/**
 * Every part closed: the only part closed by its tab leaves the start state, the ribbon down to
 * the File tab and Command Search offering only what runs without a part; New from the start
 * state; two parts, one changed, closed by File > Close All after one question, Cancel
 * keeping both, Save and Close writing the changed one, checked; a reload bringing back no part.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function closeall(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const empty = page.getByRole("region", { name: "No part open" });
  const partTabs = page.locator('[aria-label="Graphics windows"] [role="tab"]');
  const ribbon = page.locator('header[aria-label="Ribbon"]');
  const ribbonTabs =page.getByRole("tablist", { name: "Ribbon tabs" }).getByRole("tab");
  const noAlert = async () => check((await page.getByRole("alertdialog").count()) === 0, `no message should be shown: ${await page.getByRole("alertdialog").allTextContents()}`);
  const expectEmpty = async () => {
    await empty.waitFor();
    await frames(page);
    check((await partTabs.count()) === 0, `no tab should be left, ${await partTabs.count()} are`);
    check((await page.locator('[data-testid="viewport"]').count()) === 0, "no graphics window should be drawn");
    check((await ribbonTabs.allTextContents()).join(",") === "File", `only the File tab should be offered, not ${(await ribbonTabs.allTextContents()).join(",")}`);
    for (const name of ["Save", "Save As", "Export", "Close"]) check(await ribbon.getByRole("button", { name, exact: true }).isDisabled(), `${name} should be off without a part`);
    for (const name of ["New", "Open", "Import STEP", "Preferences"]) check(await ribbon.getByRole("button", { name, exact: true }).isEnabled(), `${name} should stay available without a part`);
    check(await page.getByRole("button", { name: "Fit", exact: true }).isDisabled(), "Fit should be off without a part");
    await noAlert();
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  // The cross of the only tab: no part is left, and none is made in its place.
  await partTabs.filter({ hasText: /^model1/ }).getByRole("button", { name: "Close model1" }).click();
  await expectEmpty();

  // Command Search finds commands that need a part, and offers them greyed with the reason.
  const search = page.getByRole("combobox", { name: "Command Search" });
  await search.click();
  await search.fill("extrude");
  const found = page.getByRole("listbox", { name: "Commands found" });
  await found.getByRole("option", { name: "Extrude" }).first().waitFor();
  check((await found.getByRole("option", { name: "Extrude" }).first().getAttribute("aria-disabled")) === "true", "Extrude should be offered greyed without a part");
  await search.fill("open");
  check((await found.getByRole("option", { name: "Open", exact: true }).getAttribute("aria-disabled")) === "false", "Open should run without a part");
  await shot("search-without-part");
  await search.press("Escape");
  await page.keyboard.press("x");
  await page.keyboard.press("Control+d");
  await frames(page);
  check((await page.getByRole("dialog").count()) === 0, "a shortcut should start nothing without a part");
  await noAlert();
  await shot("no-part-open");

  // New from the start state: a part again, in a tab of its own.
  await empty.getByRole("button", { name: "New" }).click();
  const dialog = page.getByRole("dialog", { name: "New" });
  await dialog.getByRole("button", { name: "OK" }).click();
  await dialog.waitFor({ state: "detached" });
  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  check((await partTabs.count()) === 1, "New should open one part");
  check((await ribbonTabs.count()) > 1, "the ribbon tabs should be back with a part");
  await noAlert();

  // The application belongs to the displayed part: closing the only part from Simulation or from
  // Ray Traced Studio, then New, opens Modeling in the default style.
  const closeOnly = async () => {
    await partTabs.first().getByRole("button", { name: /^Close / }).click();
    await page.getByRole("alertdialog", { name: "Close" }).getByRole("button", { name: "Close Without Saving" }).click();
    await expectEmpty();
    await empty.getByRole("button", { name: "New" }).click();
    const again = page.getByRole("dialog", { name: "New" });
    await again.getByRole("button", { name: "OK" }).click();
    await again.waitFor({ state: "detached" });
    await parts.getByText("The part is empty").waitFor();
    await settled(page);
  };
  const block = async () => {
    await more(page, "Block");
    await field(page, "Length (XC)", "30");
    await field(page, "Width (YC)", "20");
    await field(page, "Height (ZC)", "10");
    await okAndWait(page, "Block (1)");
  };
  await block();
  await tab(page, "Application");
  await button(page, "Simulation").click();
  await page.getByRole("tab", { name: "Results", exact: true }).waitFor();
  await closeOnly();
  check((await page.getByRole("tab", { name: "Results", exact: true }).count()) === 0, "a new part should not open in Simulation");
  check(await page.getByRole("tab", { name: "Home", exact: true }).isVisible(), "a new part should show the Modeling Home tab");
  await shot("new-after-simulation");
  await block();
  await tab(page, "Render");
  await button(page, "Studio").click();
  await button(page, "Ray Traced Studio").click();
  await closeOnly();
  check((await page.locator('[data-testid="viewport"]').getAttribute("data-render-style")) !== "studio", "a new part should not open in Studio");
  await shot("new-after-ray-traced");

  // Two parts, the first changed: Close All asks once, naming the changed one.
  await more(page, "Block");
  await field(page, "Length (XC)", "60");
  await field(page, "Width (YC)", "40");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  const changed = (await partTabs.first().textContent())?.replace(/[*×]/g, "") ?? "";
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  check((await partTabs.count()) === 2, `two parts should be open, ${await partTabs.count()} are`);
  const closeAll = async () => {
    await tab(page, "File");
    await button(page, "Close All").click();
  };
  await closeAll();
  const asking = page.getByRole("alertdialog", { name: "Close All Parts" });
  await asking.getByRole("list", { name: "Files with changes" }).waitFor();
  const listed = (await asking.getByRole("checkbox").evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")))).join(",");
  check(listed === changed, `only the changed part ${changed} should be listed, not ${listed}`);
  for (const name of ["Save and Close", "Close Without Saving", "Cancel"]) await asking.getByRole("button", { name, exact: true }).waitFor();
  await shot("close-all-asks");

  // Cancel keeps both parts.
  await asking.getByRole("button", { name: "Cancel" }).click();
  await asking.waitFor({ state: "detached" });
  check((await partTabs.count()) === 2, "Cancel should keep both parts open");

  // Save and Close: the changed part written to a file, then every part closed.
  await closeAll();
  const saved = page.waitForEvent("download");
  await asking.getByRole("button", { name: "Save and Close" }).click();
  const download = await saved;
  check(download.suggestedFilename() === `${changed}.mprt`, `the changed part should be saved as ${changed}.mprt, not ${download.suggestedFilename()}`);
  await expectEmpty();
  await shot("all-closed");

  // A reload of the page: no part comes back, and none is made.
  await page.waitForTimeout(300);
  await page.reload();
  await page.getByRole("combobox", { name: "Command Search" }).waitFor();
  await expectEmpty();
  await page.waitForTimeout(500);
  check((await partTabs.count()) === 0, "a reload should not open a part");
  await shot("reloaded-without-part");

  // Ctrl+N works from there.
  await page.keyboard.press("Control+n");
  await page.getByRole("dialog", { name: "New" }).waitFor();
  await page.getByRole("dialog", { name: "New" }).getByRole("button", { name: "OK" }).click();
  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  await noAlert();
}
