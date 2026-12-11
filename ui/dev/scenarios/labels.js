// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, frames, settled, tab } from "./helpers.js";

/** A French system: the ribbon is shown in French first, then in English chosen in Preferences. */
export const locale = "fr-FR";

/** The width every ribbon is captured at, in both languages. */
const WIDTH = 1440;

/**
 * The labels of the tab shown that draw outside their button, and those cut by an ellipsis, which
 * are allowed: their tooltip names them in full.
 *
 * @param {import("playwright").Page} page
 */
function labelsOfTab(page) {
  return page.evaluate(() => {
    const ribbon = document.querySelector('header[aria-label="Ribbon"]');
    const outside = [];
    const cut = [];
    for (const each of ribbon?.querySelectorAll("button") ?? []) {
      const box = each.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      for (const line of each.querySelectorAll("[data-label-line]")) {
        if (line.getClientRects().length === 0) continue;
        const text = line.getBoundingClientRect();
        if (text.left < box.left - 1 || text.right > box.right + 1 || text.top < box.top - 1 || text.bottom > box.bottom + 1) outside.push(`${each.getAttribute("aria-label")}: "${line.textContent}"`);
        if (line.scrollWidth > line.clientWidth + 1) cut.push(`${each.getAttribute("aria-label")}: "${line.textContent}"`);
      }
    }
    return { outside, cut };
  });
}

/**
 * Every tab of the left bar in turn: icon only, its full name as accessible name and tooltip, the
 * full name as the title line of the open navigator, and nothing drawn outside the tab or the title.
 * A native tooltip is not drawn in a capture: the shot follows a hover, and the title attribute is
 * what the check reads.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 * @param {string} language
 * @param {string[]} spilt
 */
async function leftBar(page, shot, language, spilt) {
  const tabs = page.getByRole("tablist", { name: "Navigators" }).getByRole("tab");
  const count = await tabs.count();
  check(count >= 4, `the left bar should list its navigators, it has ${count}`);
  for (let index = 0; index < count; index++) {
    const each = tabs.nth(index);
    await each.click();
    await frames(page);
    const seen = await each.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const icon = node.querySelector("svg")?.getBoundingClientRect();
      const title = document.querySelector('[data-testid="navigator-title"]');
      const shown = [...node.childNodes].filter((child) => child.nodeType === 3 && (child.textContent ?? "").trim() !== "");
      return {
        name: node.getAttribute("title") ?? "",
        hidden: node.querySelector(".sr-only")?.textContent ?? "",
        drawnText: shown.length,
        iconOutside: icon === undefined || icon.left < box.left - 1 || icon.right > box.right + 1 || icon.top < box.top - 1 || icon.bottom > box.bottom + 1,
        tabCut: node.scrollWidth > node.clientWidth + 1,
        heading: title?.textContent ?? "",
        headingCut: title === null || title.scrollWidth > title.clientWidth + 1,
      };
    });
    const where = `${language} > left bar > ${seen.name}`;
    if (seen.name === "" || seen.hidden !== seen.name || seen.drawnText > 0) spilt.push(`${where}: the tab should be an icon named ${seen.name}`);
    if (seen.heading !== seen.name) spilt.push(`${where}: the open navigator is titled "${seen.heading}"`);
    if (seen.iconOutside || seen.tabCut) spilt.push(`${where}: the tab's content is clipped`);
    if (seen.headingCut) spilt.push(`${where}: the title line is clipped`);
  }
  await tabs.nth(1).hover();
  await frames(page);
  await shot(`${language}-left-bar`);
  await tabs.nth(0).click();
}

/**
 * The exploded-view list of the Assemblies tab: inside its ribbon group, with a tooltip.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 * @param {string} language
 * @param {string[]} spilt
 */
async function explosionList(page, shot, language, spilt) {
  await tab(page, "Assemblies");
  await frames(page);
  const list = page.getByLabel("Work View Explosion");
  const seen = await list.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const group = node.parentElement?.getBoundingClientRect();
    return { outside: group === undefined || box.left < group.left - 1 || box.right > group.right + 1, title: node.getAttribute("title") ?? "" };
  });
  if (seen.outside) spilt.push(`${language} > Assemblies > the exploded-view list overflows its group`);
  if (seen.title === "") spilt.push(`${language} > Assemblies > the exploded-view list has no tooltip`);
  await shot(`${language}-assemblies-explosion-list`);
}

/**
 * Every tab of the ribbon, the File tab first, then the Save and Close drop-downs opened.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 * @param {string} language
 * @param {string[]} spilt
 */
async function everyTab(page, shot, language, spilt) {
  await leftBar(page, shot, language, spilt);
  await explosionList(page, shot, language, spilt);
  const tabs = page.getByRole("tablist", { name: "Ribbon tabs" }).getByRole("tab");
  const count = await tabs.count();
  for (let index = 0; index < count; index++) {
    const name = (await tabs.nth(index).getAttribute("aria-label")) ?? String(index);
    await tabs.nth(index).click();
    await frames(page);
    const { outside, cut } = await labelsOfTab(page);
    for (const each of cut) console.log(`ellipsis: ${language} > ${name} > ${each}`);
    spilt.push(...outside.map((each) => `${language} > ${name} > ${each}`));
    await shot(`${language}-${name.toLowerCase().replaceAll(" ", "-")}`);
  }
  await tab(page, "File");
  for (const [opener, first] of [["More Save Commands", "Save As…"], ["More Close Commands", "Close All"]]) {
    await button(page, opener).click();
    const menu = page.getByRole("menu", { name: "Context menu" });
    await menu.waitFor();
    const entries = await menu.getByRole("menuitem").allTextContents();
    console.log(`${language} > ${opener}: ${entries.join(" | ")}`);
    await frames(page);
    await shot(`${language}-${opener === "More Save Commands" ? "save" : "close"}-menu`);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    check(entries.length >= 3, `${opener} should list the other commands, it lists ${entries.join(", ")}`);
    if (language === "en") check(entries[0]?.startsWith(first) === true, `${opener} should list ${first} first, not ${entries[0]}`);
  }
  for (const name of ["Save", "Save As", "Close", "Close All"]) check(await button(page, name).isEnabled(), `${name} should be on beside its drop-down`);
}

/**
 * The ribbon in French then in English at one width, with Assemblies, PMI and Sheet Metal on so
 * that their tabs show: each tab captured, and the Save and Close drop-downs of the File tab. No
 * label may draw outside its button; a label cut by an ellipsis is logged. The tabs of the left bar are icons whose content must not be clipped, and the exploded-view list must stay in its group.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function labels(page, shot) {
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.getByLabel("Part Navigator").waitFor();
  await settled(page);
  const applications = async () => {
    for (const name of ["Assemblies", "PMI", "Sheet Metal"]) {
      await tab(page, "Application");
      await button(page, name).click();
      await settled(page);
    }
  };
  /** @type {string[]} */
  const spilt = [];
  await applications();
  await everyTab(page, shot, "fr", spilt);
  await applications();

  await tab(page, "File");
  await button(page, "Preferences").click();
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  await preferences.getByLabel("Language").selectOption("en");
  await preferences.getByText("Preferences", { exact: true }).waitFor();
  await page.reload();
  await page.getByRole("tab", { name: "File" }).waitFor();
  await page.getByLabel("Part Navigator").waitFor();
  await settled(page);
  await applications();
  await everyTab(page, shot, "en", spilt);
  await applications();
  check(spilt.length === 0, `ribbon labels draw outside their button:\n${spilt.join("\n")}`);
}
