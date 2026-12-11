// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, tab } from "./helpers.js";

/**
 * Recently opened parts: File > Recent lists the files opened before, latest first, with Remove from
 * List and Clear List; the start page lists the same files; the list outlives a reload; Clear List
 * empties both and the Recent button goes grey.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function recentparts(page, shot) {
  const names = ["bracket.mprt", "flange.mprt", "shaft.mprt"];
  await page.evaluate((list) => window.localStorage.setItem("monge3d.recentParts", JSON.stringify(list.map((name) => ({ name })))), names);
  await page.reload();
  await page.getByRole("combobox", { name: "Command Search" }).waitFor();

  await tab(page, "File");
  const recent = button(page, "Recent");
  check(await recent.isEnabled(), "Recent should be offered once files were opened");
  await recent.click();
  const menu = page.getByRole("menu");
  const items = await menu.getByRole("menuitem").allTextContents();
  check(items.slice(0, 3).join(",") === names.join(","), `the menu should list the files in order, not ${items.join(",")}`);
  check((await menu.getByRole("menuitem", { name: "shaft.mprt" }).first().getAttribute("title")) === "shaft.mprt", "a line should say the file in its tooltip");
  await shot("recent-menu");
  await page.keyboard.press("Escape");

  await page.locator('[aria-label="Graphics windows"] [role="tab"]').first().getByRole("button", { name: /^Close / }).click();
  const empty = page.getByRole("region", { name: "No part open" });
  await empty.waitFor();
  const group = empty.getByRole("group", { name: "Recent" });
  await group.waitFor();
  check((await group.getByRole("listitem").count()) === 3, "the start page should list three files");
  await shot("start-page-recent");

  await group.getByRole("listitem").nth(1).hover();
  await group.getByRole("button", { name: "Remove flange.mprt from List" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Recent"] li').length === 2);
  const kept = JSON.parse(await page.evaluate(() => window.localStorage.getItem("monge3d.recentParts") ?? "[]"));
  check(kept.map((each) => each.name).join(",") === "bracket.mprt,shaft.mprt", `the list kept should be bracket and shaft, not ${JSON.stringify(kept)}`);

  await page.reload();
  await page.getByRole("combobox", { name: "Command Search" }).waitFor();
  await tab(page, "File");
  await button(page, "Recent").click();
  check((await page.getByRole("menu").getByRole("menuitem", { name: "flange.mprt" }).count()) === 0, "a removed file should stay out after a reload");
  await page.getByRole("menuitem", { name: "Clear List" }).click();
  await page.waitForFunction(() => window.localStorage.getItem("monge3d.recentParts") === "[]");
  check(await button(page, "Recent").isDisabled(), "Recent should go grey once the list is cleared");
  await shot("recent-cleared");
}
