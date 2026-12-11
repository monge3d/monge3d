// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";

import { button, clickAt, field, file, frames, hoverUntil, more, settled, tab, viewportBox } from "./helpers.js";

const catalogue = (name) => JSON.parse(readFileSync(new URL(`../../src/i18n/${name}`, import.meta.url), "utf8"));
const catalogued = { ...catalogue("fr-messages.json"), ...catalogue("fr.json") };
const frenchTexts = new Set(Object.values(catalogued));
/** English text with a French of its own: seen on a French screen, it was left untranslated. */
const english = [...new Set(Object.entries(catalogued).filter(([key, into]) => key.split("@@")[0] !== into).map(([key]) => key.split("@@")[0]))].filter((text) => !frenchTexts.has(text) && /[A-Za-z]{2,}/.test(text));
/** Words no French label holds. */
const ENGLISH_WORDS = /\b(?:the|Select|Specify|Click|Choose|with|Cancel|Apply|None|Show|Hide|Reverse|Direction|Settings)\b/;

/**
 * The visible text of `scope`, and the titles and placeholders of its visible elements, that is left in English.
 *
 * @param {import("playwright").Page} page
 * @param {string} scope a CSS selector
 * @returns {Promise<string[]>}
 */
async function leftInEnglish(page, scope) {
  const shown = await page.evaluate((selector) => {
    const texts = [];
    const visible = (element) => element.getClientRects().length > 0 && document.defaultView?.getComputedStyle(element).visibility !== "hidden";
    for (const root of document.querySelectorAll(selector)) {
      const walker = document.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        const text = node.textContent?.trim() ?? "";
        if (text && parent && visible(parent) && !parent.closest("canvas, input, textarea")) texts.push(text);
      }
      for (const element of root.querySelectorAll("[title], [placeholder]")) {
        if (!visible(element)) continue;
        for (const name of ["title", "placeholder"]) if (element.getAttribute(name)) texts.push(element.getAttribute(name));
      }
    }
    return texts;
  }, scope);
  const known = new Set(english);
  return [...new Set(shown.filter((text) => !frenchTexts.has(text) && (known.has(text) || ENGLISH_WORDS.test(text))))];
}

/**
 * The ribbon buttons of the tab shown whose label spills out of the button or over its icon.
 *
 * @param {import("playwright").Page} page
 */
function spilling(page) {
  return page.evaluate(() => {
    const ribbon = document.querySelector('header[aria-label="Ribbon"]');
    if (!ribbon) return [];
    const found = [];
    for (const each of ribbon.querySelectorAll("button")) {
      const box = each.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const span = each.querySelector(":scope > span");
      // A ribbon pressed for room hides the labels of its smallest buttons.
      if (!span || span.getClientRects().length === 0) continue;
      const text = span.getBoundingClientRect();
      const icon = each.querySelector(":scope > svg")?.getBoundingClientRect();
      const clipped = span.scrollWidth > span.clientWidth + 1 || span.scrollHeight > span.clientHeight + 1;
      const outside = text.left < box.left - 1 || text.right > box.right + 1 || text.top < box.top - 1 || text.bottom > box.bottom + 1;
      // A label too long squeezes the icon rather than pushing it out of the button.
      const overIcon = icon !== undefined && (icon.top < box.top - 1 || Math.abs(icon.height - icon.width) > 1 || (icon.bottom > text.top + 1 && icon.right > text.left + 1 && icon.left < text.right - 1));
      if (clipped || outside || overIcon) found.push(`${each.getAttribute("aria-label")}: "${span.textContent}"`);
    }
    return found;
  });
}

/**
 * Shows every tab of the ribbon in turn and gathers the buttons that spill.
 *
 * @param {import("playwright").Page} page
 * @param {string} where
 * @param {string[]} found
 */
async function everyTab(page, where, found) {
  const tabs = page.getByRole("tablist", { name: "Ribbon tabs" }).getByRole("tab");
  const count = await tabs.count();
  for (let index = 0; index < count; index++) {
    const name = (await tabs.nth(index).getAttribute("aria-label")) ?? "";
    if (name === "File") continue;
    await tabs.nth(index).click();
    await frames(page);
    for (const each of await spilling(page)) {
      console.log(`spills: ${where} > ${name} > ${each}`);
      found.push(`${where} > ${name} > ${each}`);
    }
  }
}

/**
 * The part, its Assemblies, PMI and Sheet Metal tabs, the Simulation, the sketch and the drawing: every ribbon the interface has.
 *
 * @param {import("playwright").Page} page
 */
async function everyRibbon(page) {
  /** @type {string[]} */
  const found = [];
  await everyTab(page, "Modeling", found);
  for (const name of ["Assemblies", "PMI", "Sheet Metal"]) {
    await tab(page, "Application");
    await button(page, name).click();
  }
  await everyTab(page, "Modeling with Assemblies, PMI and Sheet Metal", found);
  for (const name of ["Sheet Metal", "PMI"]) {
    await tab(page, "Application");
    await button(page, name).click();
  }

  await tab(page, "Home");
  await button(page, "Sketch").click();
  await page.getByRole("dialog", { name: "Create Sketch" }).waitFor();
  const plane = await hoverUntil(page, /^datum:XY/);
  await clickAt(page, plane.x, plane.y);
  await frames(page);
  await button(page, "OK").click();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  for (const each of await spilling(page)) found.push(`Sketch > ${each}`);
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await settled(page);

  await tab(page, "Home");
  const block = page.getByRole("banner", { name: "Ribbon" }).getByRole("button", { name: "Block", exact: true });
  if ((await block.count()) > 0) await block.first().click();
  else {
    await button(page, "More").click();
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Block", exact: true }).click();
  }
  await page.getByRole("dialog", { name: "Block" }).waitFor();
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Block" }).waitFor({ state: "detached" });
  await settled(page);
  await tab(page, "Application");
  const simulation = page.locator('button[data-large][aria-label="Simulation"]');
  await page.locator('button[data-large][aria-label="Simulation"]:enabled').waitFor();
  await simulation.click();
  await everyTab(page, "Simulation", found);
  await tab(page, "Application");
  await simulation.click();

  await tab(page, "Application");
  await button(page, "Drafting").click();
  // The part's drawing made in the first language is opened again in the second.
  const create = page.getByRole("dialog", { name: "New" });
  if (await create.waitFor({ timeout: 5000 }).then(() => true, () => false)) {
    await create.getByRole("button", { name: "OK" }).click();
    await create.waitFor({ state: "detached" });
  }
  await settled(page);
  await everyTab(page, "Drafting", found);
  await tab(page, "Application");
  await button(page, "Modeling").click();
  await settled(page);
  await tab(page, "Home");
  return found;
}

/** A French system: the interface comes up in French by itself, then English is chosen in Preferences and kept. */
export const locale = "fr-FR";

/** What the scans of a run found, as `where: "text"`. */
/** @type {string[]} */
const untranslated = [];

/**
 * @param {import("playwright").Page} page
 * @param {string} where
 * @param {string} [scope]
 */
async function scan(page, where, scope = "body") {
  for (const text of await leftInEnglish(page, scope)) untranslated.push(`${where}: ${JSON.stringify(text)}`);
}

/**
 * File > New on a French screen: the templates are named in French.
 *
 * @param {import("playwright").Page} page
 * @param {"Model" | "Drawing"} kind
 * @param {string} template
 */
async function newFrench(page, kind, template) {
  await tab(page, "File");
  await button(page, "New").click();
  const dialog = page.getByRole("dialog", { name: "New" });
  await dialog.getByRole("tab", { name: kind }).click();
  await dialog.getByRole("row").filter({ hasText: template }).first().click();
  await frames(page);
  await scan(page, "New", '[role="dialog"]');
  await dialog.getByRole("button", { name: "OK" }).click();
  await dialog.waitFor({ state: "detached" });
}

/**
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function french(page, shot) {
  untranslated.length = 0;
  const ribbon = page.getByRole("banner", { name: "Ribbon" });
  await page.getByLabel("Part Navigator").waitFor();
  await settled(page);

  await tab(page, "Home");
  await ribbon.getByText("Extrusion", { exact: true }).first().waitFor();
  if ((await page.getByRole("tab", { name: "Home" }).textContent()) !== "Accueil") throw new Error("the Home tab is not named in French");
  await frames(page);
  await shot("ribbon");
  await scan(page, "ribbon and navigator");

  // The ribbon's small buttons hold a short French label: the full name of the command would spill over.
  await tab(page, "Render");
  const studioPreferences = button(page, "Ray Traced Studio Preferences");
  if ((await studioPreferences.textContent()) !== "Préférences rendu") throw new Error("the ray traced preferences button does not show its short French label");
  const fits = await studioPreferences.evaluate((element) => [...element.querySelectorAll("span")].every((span) => span.scrollWidth <= span.clientWidth + 1 && span.scrollHeight <= span.clientHeight + 1));
  if (!fits) throw new Error("the studio preferences label spills out of its button");
  await frames(page);
  await shot("render-ribbon");
  await tab(page, "Home");

  const french = await everyRibbon(page);
  await tab(page, "Home");
  await frames(page);
  await shot("home-ribbon");
  await tab(page, "Application");
  await button(page, "Assemblies").click();
  await tab(page, "Assemblies");
  await frames(page);
  await shot("assemblies-ribbon");
  await tab(page, "Application");
  await button(page, "Assemblies").click();
  await tab(page, "Home");

  await button(page, "More").click();
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.waitFor();
  await frames(page);
  await shot("more-menu");
  await scan(page, "More menu", '[role="menu"]');
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });

  await button(page, "Sketch").click();
  const sketch = page.getByRole("dialog").first();
  await sketch.getByRole("button", { name: "Cancel" }).waitFor();
  if ((await sketch.getByRole("button", { name: "Cancel" }).textContent())?.trim() !== "Annuler") throw new Error("Cancel is not in French");
  await frames(page);
  await shot("sketch-dialog");
  await scan(page, "Sketch", '[role="dialog"]');
  await sketch.getByRole("button", { name: "Cancel" }).click();
  await sketch.waitFor({ state: "detached" });

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await button(page, "OK").click();
  await page.getByLabel("Part Navigator").getByText("Bloc (1)", { exact: true }).waitFor();
  await settled(page);
  await scan(page, "part with a block");

  for (const command of ["Extrude", "Edge Blend", "Move Face"]) {
    await button(page, command).click();
    const dialog = page.getByRole("dialog", { name: command });
    await dialog.waitFor();
    await frames(page);
    await shot(command.toLowerCase().replaceAll(" ", "-"));
    await scan(page, command, '[role="dialog"]');
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
  }

  // F1 in a French dialog: the French page, at the French heading of the group that has focus.
  await button(page, "Edge Blend").click();
  const blend = page.getByRole("dialog", { name: "Edge Blend" });
  await blend.waitFor();
  await blend.getByLabel("Rayon 1").click();
  await page.keyboard.press("F1");
  const help = page.locator('[role="complementary"][data-help-page="commands/edge-blend"]');
  await help.waitFor();
  await help.locator("h3[data-target]").waitFor();
  const title = await help.locator("h3").first().textContent();
  if (title !== "Arrondi d'arête") throw new Error(`F1 should open the French page, not ${title}`);
  const target = await help.locator("h3[data-target]").textContent();
  if (target !== "Arête") throw new Error(`F1 should mark the French heading of the group, not ${target}`);
  await frames(page);
  await shot("help-edge-blend");
  await help.getByRole("button", { name: /^(Fermer l'aide|Close Help)$/ }).click();
  await help.waitFor({ state: "detached" });
  await blend.getByRole("button", { name: "Cancel" }).click();
  await blend.waitFor({ state: "detached" });

  await page.getByLabel("Part Navigator").getByText("Bloc (1)", { exact: true }).click({ button: "right" });
  await menu.waitFor();
  await frames(page);
  await shot("feature-menu");
  await scan(page, "context menu of a feature", '[role="menu"]');
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });

  const view = await viewportBox(page);
  await page.mouse.click(view.cx, view.cy);
  await settled(page);
  await page.mouse.click(view.cx, view.cy, { button: "right" });
  await menu.waitFor();
  await frames(page);
  await shot("body-menu");
  await scan(page, "context menu of a body", '[role="menu"]');
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });

  const finder = page.getByRole("combobox", { name: "Command Search" });
  await finder.click();
  await finder.fill("blend");
  await page.getByRole("listbox", { name: "Commands found" }).waitFor();
  await frames(page);
  await shot("command-finder");
  await scan(page, "Command Finder", '[role="listbox"]');
  await finder.press("Escape");

  await file(page, "Preferences");
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  await preferences.getByText("Préférences", { exact: true }).waitFor();
  await frames(page);
  await shot("preferences");
  await scan(page, "Preferences", '[role="dialog"]');
  await preferences.getByRole("button", { name: "Close" }).last().click();
  await preferences.waitFor({ state: "detached" });

  await newFrench(page, "Model", "Assemblage");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Add Component").click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  await add.waitFor();
  await frames(page);
  await shot("add-component");
  await scan(page, "Add Component", '[role="dialog"]');
  await add.getByRole("button", { name: "Cancel" }).click();

  await newFrench(page, "Drawing", "A3 - Format");
  await button(page, "Base View").click();
  const baseView = page.getByRole("dialog", { name: "Base View" });
  await baseView.waitFor();
  await frames(page);
  await shot("base-view");
  await scan(page, "Base View", '[role="dialog"]');
  await page.keyboard.press("Escape");

  if (untranslated.length > 0) throw new Error(`left in English on a French screen:\n${untranslated.join("\n")}`);

  await file(page, "Preferences");
  await preferences.getByText("Préférences", { exact: true }).waitFor();
  await preferences.getByLabel("Language").selectOption("en");
  await preferences.getByText("Preferences", { exact: true }).waitFor();
  await page.reload();
  await page.getByRole("tab", { name: "File" }).waitFor();
  if ((await page.getByRole("tab", { name: "File" }).textContent()) !== "File") throw new Error("English chosen in Preferences was not kept");
  await shot("english-kept");

  await page.getByLabel("Part Navigator").waitFor();
  await settled(page);
  // The drawing opened last comes back after the reload: the ribbons are walked from a new part, where every application can start.
  await tab(page, "File");
  await button(page, "New").click();
  const create = page.getByRole("dialog", { name: "New" });
  await create.getByRole("tab", { name: "Model" }).click();
  await create.getByRole("row").filter({ hasText: "Model" }).first().click();
  await create.getByRole("button", { name: "OK" }).click();
  await create.waitFor({ state: "detached" });
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  const english = await everyRibbon(page);
  const spilt = [...french.map((each) => `fr: ${each}`), ...english.map((each) => `en: ${each}`)];
  if (spilt.length > 0) throw new Error(`ribbon labels spill out of their button:\n${spilt.join("\n")}`);
}
