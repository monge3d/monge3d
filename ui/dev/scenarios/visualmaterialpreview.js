// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, frames, more, okAndWait, orient, screenOf, settled, tab, typePoint } from "./helpers.js";

/**
 * Visual Material from the right-click on a body with the default Feature priority; the material
 * chosen shown on the body before Apply, the selection colour let go meanwhile; a system material
 * edited and applied under a free name of its own; a dark metal read in Shaded with Edges.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function visualmaterialpreview(page, shot) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "15");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "30");
  await field(page, "Height", "40");
  const cylinder = page.getByRole("dialog");
  await typePoint(page, "Specify Point", ["25", "30", "15"], cylinder);
  await cylinder.getByLabel("Boolean", { exact: true }).selectOption("unite");
  await okAndWait(page, "Cylinder (2)");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);

  // Right-click on the plate: Visual Material is offered for the body under the pointer.
  const plate = await screenOf(page, [70, 45, 15]);
  await page.mouse.click(plate.x, plate.y, { button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.waitFor();
  const items = await menu.getByRole("menuitem").allInnerTexts();
  check(items.some((item) => item.trim() === "Visual Material"), `the menu of the body's feature offers Visual Material: ${items.join(" | ")}`);
  await shot("context-menu");
  await menu.getByRole("menuitem", { name: "Visual Material", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Visual Material" });
  await dialog.waitFor();
  check(/Select Body \(1\)/.test((await dialog.textContent()) ?? ""), "the body clicked is the one selected");

  // A swatch clicked: the body shows it before Apply.
  const aspects = () => viewport.getAttribute("data-aspects");
  const before = await aspects();
  await dialog.getByLabel("Category").selectOption("Metals");
  await dialog.getByRole("listbox", { name: "Visual Materials" }).getByRole("option", { name: "Cast Iron", exact: true }).click();
  await page.waitForFunction(() => (document.querySelector('[data-testid="viewport"]')?.getAttribute("data-aspects") ?? "").startsWith("Cast Iron+"), undefined, { timeout: 10000 });
  await frames(page);
  await shot("preview-before-apply");
  check((await aspects()) !== before, "the material is previewed on the body before Apply");

  // Cancel takes the preview away.
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.waitForFunction((kept) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-aspects") === kept, before, { timeout: 10000 });

  // A system material edited: applied as "<name> 1" instead of being refused.
  await tab(page, "Render");
  await button(page, "Visual Material").click();
  await dialog.waitFor();
  await clickAt(page, plate.x, plate.y);
  await dialog.getByLabel("Category").selectOption("Plastics");
  await dialog.getByRole("listbox", { name: "Visual Materials" }).getByRole("option", { name: "Matte Plastic White", exact: true }).click();
  await dialog.getByLabel("Color").fill("#20a040");
  await page.waitForFunction(() => (document.querySelector('[data-testid="viewport"]')?.getAttribute("data-aspects") ?? "").startsWith("Matte Plastic White+"), undefined, { timeout: 10000 });
  await frames(page);
  await shot("edited-preview");
  await dialog.getByRole("button", { name: "Apply", exact: true }).click();
  await page.waitForFunction(() => (document.querySelector('[data-testid="viewport"]')?.getAttribute("data-aspects") ?? "").startsWith("Matte Plastic White 1+"), undefined, { timeout: 30000 });
  check((await dialog.getByLabel("Visual Material Name").inputValue()) === "Matte Plastic White 1", "the edited material takes a free name");
  check((await dialog.locator('[role="alert"]').count()) === 0 || !((await dialog.locator('[role="alert"]').first().textContent()) ?? "").trim(), "nothing is refused");

  // Cast Iron given for good, then read in Shaded with Edges.
  await clickAt(page, plate.x, plate.y);
  await dialog.getByLabel("Category").selectOption("Metals");
  await dialog.getByRole("listbox", { name: "Visual Materials" }).getByRole("option", { name: "Cast Iron", exact: true }).click();
  await dialog.getByRole("button", { name: "OK", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await settled(page);
  await page.keyboard.press("Escape");
  await settled(page);
  await shot("cast-iron-shaded");
}
