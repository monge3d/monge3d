// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, file, finishSketch, more, okAndWait, settled, sketchOn, tab, viewportBox } from "./helpers.js";

/**
 * The window of a part that is not displayed shows that part fully: a part with a datum
 * plane and a sketch, a second part displayed, the first in a tabbed group beside it with its sketch and its
 * datums; the first part changed, the second displayed again, the first window showing the change;
 * a layout of the first part's window drawn in every view while the second part is displayed.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function tiledparts(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tabs = page.getByRole("tablist", { name: "Open parts" });
  const expectSelected = async (/** @type {RegExp} */ name) => {
    await page.waitForFunction((source) => {
      const list = document.querySelector('[role="tablist"][aria-label="Open parts"]');
      return list?.getAttribute("aria-busy") === "false" && new RegExp(source).test(list.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("aria-label") ?? "");
    }, name.source);
    await settled(page);
  };
  const plane = async (/** @type {string} */ d, /** @type {string} */ feature) => {
    await button(page, "Datum Plane").click();
    await page.getByRole("dialog").getByLabel("Type", { exact: true }).selectOption("byCoefficients");
    await field(page, "d", d);
    await okAndWait(page, feature);
  };
  /** What a window draws, by the counts its scene writes on its host. */
  const drawn = async (/** @type {string} */ doc) =>
    page.evaluate((which) => {
      const hosts = [...document.querySelectorAll(`[aria-label="Graphics windows"] section[data-window-doc="${which}"] [data-doc][data-view]`)];
      return hosts.map((host) => `${/** @type {HTMLElement} */ (host).dataset.sketches ?? "-"}/${/** @type {HTMLElement} */ (host).dataset.datums ?? "-"}`);
    }, doc);
  const waitDrawn = async (/** @type {string} */ doc, /** @type {string} */ expected, /** @type {string} */ what) => {
    let now = /** @type {string[]} */ ([]);
    for (let attempt = 0; attempt < 30; attempt++) {
      now = await drawn(doc);
      if (now.length > 0 && now.every((each) => each === expected)) return;
      await page.waitForTimeout(150);
    }
    check(false, `${what}: every view should draw ${expected} (sketches/datums), they draw ${now.join(", ")}`);
  };

  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  // Part A: a datum plane above the origin and a sketch of one line on XY.
  await plane("25", "Datum Plane (1)");
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  await page.keyboard.press("l");
  await page.keyboard.down("Alt");
  await clickAt(page, cx - 160, cy + 40);
  await clickAt(page, cx + 120, cy - 60);
  await page.keyboard.up("Alt");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await parts.getByText("Sketch (2)", { exact: true }).waitFor();
  const docA = (await tabs.getByRole("tab", { selected: true }).getAttribute("data-doc")) ?? "";
  const [shownA] = await drawn(docA);
  check(shownA !== undefined && shownA.startsWith("1/"), `part A displayed should draw its sketch, it draws ${shownA}`);

  // Part B, a block, displayed; Window Layout in two groups side by side, part A's window beside it.
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await more(page, "Block");
  await okAndWait(page, "Block (1)");
  const docB = (await tabs.getByRole("tab", { selected: true }).getAttribute("data-doc")) ?? "";
  await tab(page, "View");
  await button(page, "Window Layout").click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "2 Tabbed Groups, Side by Side", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Graphics windows"] section canvas').length === 2);
  await expectSelected(/^model2/);
  await waitDrawn(docA, shownA ?? "", "part A's window beside part B");
  await shot("a-beside-b");

  // Part A changed: a second datum plane. Back to part B, part A's window shows it.
  const windowOf = (/** @type {string} */ doc) => page.locator(`[aria-label="Graphics windows"] section[data-window-doc="${doc}"]`);
  const click = async (/** @type {string} */ doc) => {
    const box = (await windowOf(doc).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 30);
  };
  await click(docA);
  await expectSelected(/^model1/);
  await tab(page, "Home");
  await plane("60", "Datum Plane (3)");
  const [changedA] = await drawn(docA);
  check(changedA !== shownA, `part A should draw one datum more once changed: ${shownA} then ${changedA}`);
  await click(docB);
  await expectSelected(/^model2/);
  await page.waitForTimeout(400);
  await waitDrawn(docA, changedA ?? "", "part A's window once changed and left");
  await shot("a-changed-then-b-displayed");

  // A layout of part A's window: the views made while part B is displayed draw part A fully too.
  await click(docA);
  await expectSelected(/^model1/);
  await tab(page, "View");
  await button(page, "Layout").click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "L4: four views, Top, Isometric, Front and Right", exact: true }).click();
  await page.waitForFunction((doc) => document.querySelectorAll(`section[data-window-doc="${doc}"] canvas`).length === 4, docA);
  await settled(page);
  await click(docB);
  await expectSelected(/^model2/);
  await page.waitForTimeout(400);
  await waitDrawn(docA, changedA ?? "", "the views of part A's layout");
  await shot("a-layout-beside-b");

  // A reload of the page: part A's window, not displayed, comes back with its sketch and datums.
  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForFunction((doc) => document.querySelectorAll(`section[data-window-doc="${doc}"] canvas`).length === 4, docA);
  await expectSelected(/^model2/);
  await page.waitForTimeout(400);
  await waitDrawn(docA, changedA ?? "", "part A's views after a reload");
  await shot("a-after-reload");

  // An assembly of part A takes part B's window; part A, made the work part there, gets a datum plane: its own window shows it.
  await file(page, "New Assembly");
  await tab(page, "Assemblies");
  await button(page, "Add Component").click();
  await page.getByRole("dialog", { name: "Add Component" }).getByRole("option", { name: "model1", exact: true }).last().click();
  await button(page, "OK").click();
  const row = page.getByRole("tree", { name: "Components" }).getByRole("treeitem").filter({ hasText: "model1" });
  await row.waitFor();
  await settled(page);
  check((await drawn(docB)).length === 0, "the assembly should take the window of part B");
  await row.dblclick();
  await page.getByText("model1 is the work part").first().waitFor();
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await tab(page, "Home");
  await plane("90", "Datum Plane (4)");
  const [sketches, datums] = (changedA ?? "0/0").split("/").map(Number);
  await waitDrawn(docA, `${sketches}/${(datums ?? 0) + 1}`, "part A's window once part A is changed in the assembly");
  await shot("a-changed-in-the-assembly");
}
