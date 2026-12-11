// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, settled, tab } from "./helpers.js";

/**
 * The help built into the application: F1 in a dialog opens its page beside the work, at the group
 * that has focus; the search finds pages by their words; links, Back and Forward move between
 * pages; with no dialog open, F1 over a ribbon button opens that command's page.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function help(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const panel = page.getByRole("complementary", { name: "Help" });
  /** @param {string} id @param {string | null} anchor */
  const showing = async (id, anchor = null) => {
    await page.locator(`[role="complementary"][aria-label="Help"][data-help-page="${id}"]`).waitFor();
    const at = await panel.getAttribute("data-help-anchor");
    check(at === anchor, `the help should be at ${anchor ?? "the top of the page"}, not ${at}`);
  };

  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");

  // F1 with the focus in a group of the dialog: the page of the command, at that group, beside the dialog.
  await button(page, "Edge Blend").click();
  const dialog = page.getByRole("dialog", { name: "Edge Blend", exact: true });
  await dialog.waitFor();
  await dialog.getByLabel("Radius 1").click();
  await page.keyboard.press("F1");
  await showing("commands/edge-blend", "edge");
  check((await panel.locator("h3[data-target]").textContent()) === "Edge", "the heading of the group should be marked");
  await dialog.waitFor();
  const [helpBox, dialogBox, main] = await Promise.all([panel.boundingBox(), dialog.boundingBox(), page.locator("main").boundingBox()]);
  check(helpBox !== null && main !== null && helpBox.x >= main.x + main.width - 1, "the help should sit beside the graphics window, not over it");
  check(dialogBox !== null && helpBox !== null && dialogBox.x + dialogBox.width <= helpBox.x, "the dialog should not cover the help");
  await shot("edge-blend-at-group");

  // The search: titles first, then the pages that use the words most.
  await panel.getByLabel("Search Help").fill("blend");
  const results = panel.getByRole("list", { name: "Search results" });
  await results.getByRole("button").first().waitFor();
  const first = await results.getByRole("button").first().textContent();
  check(first?.startsWith("Edge Blend") ?? false, `the first result for blend should be Edge Blend, not ${first}`);
  await shot("search-blend");

  // A result, Back to the search, Forward to the page again, a link to another page.
  await results.getByRole("button", { name: /^Your first part/ }).click();
  await showing("getting-started/first-part");
  await panel.getByRole("button", { name: "Help Back" }).click();
  await results.waitFor();
  await panel.getByRole("button", { name: "Help Forward" }).click();
  await showing("getting-started/first-part");
  await panel.getByRole("button", { name: "Extrude", exact: true }).first().click();
  await showing("commands/extrude");

  // The ? of the dialog's title bar opens its page at the group last used.
  await dialog.getByRole("button", { name: "Help", exact: true }).click();
  await showing("commands/edge-blend", "edge");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });

  // No dialog: F1 over a ribbon button opens the page of its command, and the help stays open beside the work.
  await page.getByLabel("Ribbon", { exact: true }).getByRole("button", { name: "Hole", exact: true }).hover();
  await page.keyboard.press("F1");
  await showing("commands/hole");
  await shot("hole-from-ribbon");

  // Sphere shares the page of the other primitives.
  await button(page, "Sphere").hover();
  await page.keyboard.press("F1");
  await showing("commands/block");

  await panel.getByRole("button", { name: "Close Help" }).click();
  await panel.waitFor({ state: "detached" });

  // About Monge3D, next to Help: identity, licence, and the links, the source code among them.
  await tab(page, "Tools");
  await button(page, "About Monge3D").click();
  const about = page.getByRole("dialog", { name: "About Monge3D" });
  await about.waitFor();
  const source = about.getByRole("link", { name: "monge3d.org/source" });
  check((await source.getAttribute("href")) === "https://monge3d.org/source", "the About dialog should offer the source code");
  await shot("about");
  await about.getByRole("button", { name: "Close", exact: true }).last().click();
  await about.waitFor({ state: "detached" });
}
