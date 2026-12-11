// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, frames, more, okAndWait, pick, settled, tab } from "./helpers.js";

/**
 * A visual review of the window: the chrome, a dialog, the menus and popups, each shot whole and
 * zoomed, with the boxes and computed styles of the chrome written to the log. `tour` is shared by
 * the theme and language variants.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string, options?: object) => Promise<void>} shot
 */
export default async function looktour(page, shot) {
  await start(page);
  await tour(page, shot, "dark", { extras: true });
}

/** @param {import("playwright").Page} page */
export async function start(page) {
  await page.getByLabel("Part Navigator").waitFor();
  await settled(page);
  await more(page, /^(Block|Bloc)$/);
  await field(page, /^(Length \(XC\)|Longueur \(XC\))$/, "80");
  await okAndWait(page, /Block \(1\)|Bloc \(1\)/);
}

/**
 * @param {import("playwright").Page} page
 * @param {import("playwright").Locator} target
 */
async function boxOf(target, pad = 6) {
  const box = await target.first().boundingBox();
  if (!box) return null;
  const x = Math.max(0, Math.floor(box.x - pad));
  const y = Math.max(0, Math.floor(box.y - pad));
  return { x, y, width: Math.min(1440 - x, Math.ceil(box.width + 2 * pad)), height: Math.min(900 - y, Math.ceil(box.height + 2 * pad)) };
}

/** Shots `target` at `density` pixels to the pixel. */
export async function zoom(page, shot, name, target, { pad = 6, density = 2 } = {}) {
  const clip = typeof target.boundingBox === "function" ? await boxOf(target, pad) : target;
  if (!clip) return console.log(`zoom ${name}: nothing to shoot`);
  await frames(page);
  await shot(name, { clip, density });
}

/** Runs `step`, logging rather than failing: a review goes on past a popup it could not open. */
export async function safe(page, name, step) {
  try {
    await step();
  } catch (error) {
    console.log(`step ${name} failed: ${String(error).split("\n")[0]}`);
    await page.keyboard.press("Escape").catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
  }
}

/** The boxes, font and colours of what the chrome shows, for measuring gaps and heights. */
export async function measure(page, label) {
  const found = await page.evaluate(() => {
    const css = (node) => window.getComputedStyle(node);
    const out = [];
    const roots = [
      ['nav[aria-label="Ribbon tabs"]', "tabrow"],
      ['header[aria-label="Ribbon"]', "ribbon"],
      ['[role="toolbar"][aria-label="Top Border Bar"]', "topborder"],
      ["footer", "status"],
    ];
    for (const [selector, name] of roots) {
      const root = document.querySelector(selector);
      if (!root) continue;
      const box = root.getBoundingClientRect();
      const style = css(root);
      out.push(`${name} ROOT y=${box.top} h=${box.height} bg=${style.backgroundColor} border=${style.borderTopWidth}/${style.borderBottomWidth} ${style.borderBottomColor} pad=${style.padding}`);
      const items = root.querySelectorAll("button, input, select, label, kbd, [aria-label], span");
      let count = 0;
      for (const item of items) {
        const b = item.getBoundingClientRect();
        if (b.width === 0 || b.height === 0 || count > 70) continue;
        if (name === "ribbon" && item.tagName === "SPAN") continue;
        count++;
        const s = css(item);
        out.push(`  ${name} ${item.tagName.toLowerCase()} "${(item.getAttribute("aria-label") || item.textContent || "").trim().slice(0, 24)}" x=${Math.round(b.left)} y=${b.top.toFixed(1)} w=${Math.round(b.width)} h=${b.height.toFixed(1)} gapTop=${(b.top - box.top).toFixed(1)} gapBottom=${(box.bottom - b.bottom).toFixed(1)} fs=${s.fontSize} fw=${s.fontWeight} lh=${s.lineHeight} r=${s.borderTopLeftRadius} bd=${s.borderTopWidth} ${s.borderTopColor} bg=${s.backgroundColor} c=${s.color} ff=${s.fontFamily.slice(0, 14)}`);
      }
    }
    for (const list of document.querySelectorAll('[role="tablist"]')) {
      const b = list.getBoundingClientRect();
      out.push(`tablist "${list.getAttribute("aria-label")}" y=${b.top} h=${b.height} x=${b.left} w=${b.width}`);
      for (const t of list.querySelectorAll('[role="tab"]')) {
        const r = t.getBoundingClientRect();
        const s = css(t);
        out.push(`  tab "${(t.textContent || t.getAttribute("aria-label") || "").trim().slice(0, 20)}" y=${r.top} h=${r.height} w=${Math.round(r.width)} fs=${s.fontSize} fw=${s.fontWeight} r=${s.borderTopLeftRadius} bg=${s.backgroundColor} c=${s.color}`);
      }
    }
    const fonts = new Map();
    for (const node of document.querySelectorAll("body *")) {
      if (node.getClientRects().length === 0 || !node.childNodes.length) continue;
      const own = [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim());
      if (!own) continue;
      const s = css(node);
      const key = `${s.fontFamily.split(",")[0]} ${s.fontSize} ${s.fontWeight}`;
      fonts.set(key, (fonts.get(key) || 0) + 1);
    }
    out.push(`fonts ${JSON.stringify([...fonts].sort((a, b) => b[1] - a[1]))}`);
    return out;
  });
  console.log(`MEASURE ${label}\n${found.join("\n")}`);
}

/**
 * @param {import("playwright").Page} page
 * @param {(name: string, options?: object) => Promise<void>} shot
 * @param {string} p prefix of the shots
 * @param {{ extras?: boolean }} options
 */
export async function tour(page, shot, p, { extras = false } = {}) {
  const ribbon = page.locator('header[aria-label="Ribbon"]');
  const top = page.getByRole("toolbar", { name: "Top Border Bar" });
  const footer = page.locator("footer").first();
  const navigator = page.getByLabel("Part Navigator");
  const menu = page.getByRole("menu", { name: "Context menu" });
  await frames(page);
  await shot(`${p}-window`);
  await measure(page, p);
  await checkChrome(page);

  // The top of the window in two halves, then the bar holding the finder at three pixels to the pixel.
  await zoom(page, shot, `${p}-top-left`, { x: 0, y: 0, width: 720, height: 150 });
  await zoom(page, shot, `${p}-top-right`, { x: 720, y: 0, width: 720, height: 150 });
  await zoom(page, shot, `${p}-finder`, { x: 1040, y: 0, width: 400, height: 40 }, { density: 4 });
  await zoom(page, shot, `${p}-topborder`, top, { pad: 2, density: 3 });
  const status = await footer.boundingBox();
  if (status) {
    await zoom(page, shot, `${p}-status-left`, { x: 0, y: status.y - 6, width: 720, height: status.height + 8 }, { density: 3 });
    await zoom(page, shot, `${p}-status-right`, { x: 720, y: status.y - 6, width: 720, height: status.height + 8 }, { density: 3 });
  }
  const nav = await navigator.boundingBox();
  if (nav) await zoom(page, shot, `${p}-navigator`, { x: 0, y: Math.max(0, nav.y - 40), width: Math.min(nav.x + nav.width + 10, 480), height: 260 });
  const view = await page.locator('[data-testid="viewport"]').boundingBox();
  if (view) {
    await zoom(page, shot, `${p}-view-bottomleft`, { x: view.x, y: view.y + view.height - 180, width: 260, height: 180 });
    await zoom(page, shot, `${p}-view-topright`, { x: view.x + view.width - 300, y: view.y, width: 300, height: 140 });
    await zoom(page, shot, `${p}-view-topleft`, { x: view.x, y: view.y - 34, width: 480, height: 120 });
  }

  // The Command Finder with results.
  await safe(page, "finder", async () => {
    const finder = page.getByRole("combobox", { name: "Command Search" });
    await finder.click();
    await finder.fill("ex");
    await page.getByRole("listbox", { name: "Commands found" }).waitFor();
    await page.keyboard.press("ArrowDown");
    await zoom(page, shot, `${p}-finder-results`, { x: 980, y: 0, width: 460, height: 420 });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  });

  // A ribbon drop-down and a ribbon button under the pointer.
  await safe(page, "more", async () => {
    await tab(page, /^(Home|Accueil)$/);
    const moreButton = button(page, /^(More|Plus)$/).first();
    await moreButton.click();
    await menu.waitFor();
    await menu.getByRole("menuitem").nth(2).hover();
    await zoom(page, shot, `${p}-more-menu`, menu, { pad: 30 });
    await page.keyboard.press("Escape");
    const first = ribbon.getByRole("button").nth(1);
    await first.hover();
    await page.waitForTimeout(400);
    await zoom(page, shot, `${p}-ribbon-hover`, { x: 0, y: 0, width: 520, height: 140 }, { density: 3 });
    await page.mouse.move(700, 600);
  });

  // A right-click menu on the navigator.
  await safe(page, "context", async () => {
    await navigator.getByText(/^(Block|Bloc) \(1\)$/).first().click({ button: "right" });
    await menu.waitFor();
    await menu.getByRole("menuitem").nth(1).hover();
    await zoom(page, shot, `${p}-context-menu`, menu, { pad: 20 });
    await page.keyboard.press("Escape");
  });

  // Dialogs: an empty step, a step holding an edge, fields and a footer.
  /** @type {{ lefts: number[], rights: number[] } | null} */
  let columns = null;
  /** @type {number | null} */
  let under = null;
  await safe(page, "extrude", async () => {
    await more(page, /^(Extrude|Extrusion)$/);
    const dialog = page.getByRole("dialog").first();
    await dialog.waitFor();
    await frames(page);
    await zoom(page, shot, `${p}-extrude`, dialog, { pad: 12 });
    columns = await valueColumns(dialog);
    const strip = await page.locator('main [role="tablist"][data-group]').first().boundingBox();
    const box = await dialog.boundingBox();
    under = strip && box ? box.y - (strip.y + strip.height) : null;
    await dialog.getByRole("button", { name: /^(Cancel|Annuler)$/ }).click();
  });
  check(under !== null && under >= 4, `the Extrude dialog should open under the window tabs: ${under} px below them`);
  check(columns !== null && columns.lefts.length >= 4 && Math.max(...columns.lefts) - Math.min(...columns.lefts) <= 1 && Math.max(...columns.rights) - Math.min(...columns.rights) <= 1, `the values of the Extrude dialog should share one column: ${JSON.stringify(columns)}`);
  await safe(page, "blend", async () => {
    await more(page, /^(Edge Blend|Arrondi d'arête)$/);
    await pick(page, /^edge:/, 12);
    const dialog = page.getByRole("dialog").first();
    await frames(page);
    await zoom(page, shot, `${p}-blend`, dialog, { pad: 12 });
    await shot(`${p}-blend-window`);
    await dialog.getByRole("button", { name: /^(Cancel|Annuler)$/ }).click();
  });
  await safe(page, "hole", async () => {
    await more(page, /^(Hole|Trou)$/);
    const dialog = page.getByRole("dialog").first();
    await dialog.waitFor();
    await frames(page);
    await zoom(page, shot, `${p}-hole`, dialog, { pad: 12 });
    await dialog.getByRole("button", { name: /^(Cancel|Annuler)$/ }).click();
  });
  await safe(page, "preferences", async () => {
    await file(page, "Preferences");
    const dialog = page.getByRole("dialog").first();
    await dialog.waitFor();
    await frames(page);
    await zoom(page, shot, `${p}-preferences`, dialog, { pad: 12 });
    await dialog.getByRole("button", { name: /^(Close|Fermer)$/ }).last().click();
  });

  if (!extras) return;
  /** @type {string[]} */
  const folded = [];
  await safe(page, "repeat", async () => {
    await top.getByRole("button", { name: "Repeat Command" }).click();
    await menu.waitFor();
    await zoom(page, shot, `${p}-repeat-menu`, { x: 0, y: 60, width: 700, height: 260 });
    await page.keyboard.press("Escape");
  });
  await safe(page, "typefilter", async () => {
    await top.getByLabel("Type Filter").focus();
    await zoom(page, shot, `${p}-topborder-focus`, top, { pad: 2, density: 3 });
    await page.mouse.click(700, 600);
  });
  await safe(page, "background", async () => {
    await page.mouse.click(1200, 700, { button: "right" });
    await page.waitForTimeout(500);
    await shot(`${p}-background-menu`);
    await page.keyboard.press("Escape");
  });
  await safe(page, "tabs", async () => {
    for (const name of ["Curve", "View", "Tools", "Analysis", "File"]) {
      await tab(page, name);
      await frames(page);
      folded.push(...(await foldedLabels(page)).map((each) => `${name}: ${each}`));
      await zoom(page, shot, `${p}-tab-${name.toLowerCase()}`, { x: 0, y: 0, width: 1440, height: 130 });
    }
    await tab(page, "Home");
  });
  check(folded.length === 0, `a ribbon label folds to 10 px on a group with room: ${folded.join("; ")}`);
  await safe(page, "about", async () => {
    await tab(page, "Tools");
    await button(page, "About Monge3D").click();
    const dialog = page.getByRole("dialog", { name: "About Monge3D" });
    await dialog.waitFor();
    await frames(page);
    await zoom(page, shot, `${p}-about`, dialog, { pad: 12 });
    await page.keyboard.press("Escape");
    await tab(page, "Home");
  });
  await safe(page, "new", async () => {
    await tab(page, "File");
    await button(page, "New").click();
    const dialog = page.getByRole("dialog", { name: "New" });
    await dialog.waitFor();
    await frames(page);
    await zoom(page, shot, `${p}-new`, dialog, { pad: 12 });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await tab(page, "Home");
  });
  await safe(page, "minimized", async () => {
    await button(page, "Minimize Ribbon").click();
    await frames(page);
    await zoom(page, shot, `${p}-minimized`, { x: 0, y: 0, width: 1440, height: 90 });
    await button(page, "Expand Ribbon").click();
  });
}

/**
 * The chrome on whole pixels: the Command Finder 3 px clear of the hairline under the tab row, the
 * small ribbon buttons on whole rows, the visibility boxes of the navigator in one column.
 *
 * @param {import("playwright").Page} page
 */
async function checkChrome(page) {
  const found = await page.evaluate(() => {
    const finder = document.querySelector('nav[aria-label="Ribbon tabs"] label')?.getBoundingClientRect();
    const row = document.querySelector('nav[aria-label="Ribbon tabs"]')?.getBoundingClientRect();
    const small = [...document.querySelectorAll('header[aria-label="Ribbon"] [data-ribbon-group]:not([data-overflow]) button:not([data-large])')].map((each) => each.getBoundingClientRect()).filter((box) => box.height > 0);
    const boxes = [...document.querySelectorAll('[aria-label="Part Navigator"] input[type="checkbox"][aria-label^="Suppress"], [aria-label="Part Navigator"] input[type="checkbox"][aria-label^="Unsuppress"]')].map((each) => Math.round(each.getBoundingClientRect().left));
    const centre = (/** @type {Element} */ each) => {
      const box = each.getBoundingClientRect();
      return Math.round(box.left + box.width / 2);
    };
    const columns = ["upToDate", "layer"].map((id) => {
      const cells = [...document.querySelectorAll(`[aria-label="Part Navigator"] [data-col="${id}"]`)].filter((each) => each.getClientRects().length > 0);
      return { id, centres: [...new Set(cells.map(centre))] };
    });
    const bar = document.querySelector('[aria-label="Part Navigator"] [role="separator"][aria-label="Rollback Bar"] > div')?.getBoundingClientRect();
    const item = document.querySelector('[aria-label="Part Navigator"] li[data-feature-id]')?.getBoundingClientRect();
    const groups = [...document.querySelectorAll('header[aria-label="Ribbon"] [data-ribbon-group]')].map((each) => `${each.getAttribute("aria-label")}:${each.dataset.stage ?? 0}:${Math.round(each.getBoundingClientRect().width)}`);
    return { finder: finder && row ? { top: finder.top - row.top, bottom: row.bottom - 1 - finder.bottom, height: finder.height } : null, fractions: small.filter((box) => box.top % 1 !== 0).length, boxes, groups, columns, bar: bar && item ? { left: bar.left - item.left, right: item.right - bar.right } : null };
  });
  console.log(`chrome ${JSON.stringify(found)}`);
  if (found.finder) check(found.finder.height === 16 && found.finder.bottom >= 3, `the Command Finder should be 16 px high, 3 px clear of the hairline: ${JSON.stringify(found.finder)}`);
  check(found.fractions === 0, `${found.fractions} small ribbon buttons sit on a fraction of a pixel`);
  check(new Set(found.boxes).size <= 1, `the visibility boxes of the navigator should be in one column: ${found.boxes.join(", ")}`);
  for (const column of found.columns) check(column.centres.length <= 1, `the ${column.id} column of the navigator should centre its title and its cells alike: ${column.centres.join(", ")}`);
  if (found.bar) check(Math.abs(found.bar.left) <= 1 && Math.abs(found.bar.right) <= 1, `the rollback bar should span its rows: ${JSON.stringify(found.bar)}`);
}

/** The left and right edges of the lists and number fields of a dialog. */
async function valueColumns(dialog) {
  return dialog.evaluate((root) => {
    const values = [...root.querySelectorAll("select, input[inputmode='decimal'], input[aria-label]:not([type='checkbox'])")]
      .filter((each) => each.closest("label") && each.getClientRects().length > 0)
      .map((each) => ({ box: (each.tagName === "SELECT" ? each : each.parentElement).getBoundingClientRect(), beside: / Type$/.test(each.getAttribute("aria-label") ?? "") }));
    // A list with a button at its right (Specify Vector) shares the left edge only.
    return { lefts: values.map(({ box }) => Math.round(box.left)), rights: values.filter(({ beside }) => !beside).map(({ box }) => Math.round(box.right)) };
  });
}

/** The labels drawn at 10 px in a group shown in full: a fold where the ribbon has room. */
async function foldedLabels(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('header[aria-label="Ribbon"] [data-ribbon-group]:not([data-stage]):not([data-overflow]) button > span')]
      .filter((each) => each.getClientRects().length > 0 && parseFloat(window.getComputedStyle(each).fontSize) < 11)
      .map((each) => each.textContent?.trim() ?? ""),
  );
}
