// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, more, settled } from "./helpers.js";

/**
 * A dialog dragged past the edge of the window by small pointer moves, as a hand drags it. In a browser
 * it stays in the page, drawn against the edge, and comes back with the pointer from where it was
 * grabbed. With the development hook that lets a browser detach dialogs as the desktop does, the same
 * drag takes it into a window of its own, where OK still makes the feature; the next Block opens
 * there again, and Escape in it ends the command.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string, options?: { of?: import("playwright").Page }) => Promise<void>} shot
 */
export default async function dialogdetach(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor({ timeout: 60000 });
  await settled(page);
  const room = page.viewportSize() ?? { width: 1440, height: 900 };
  /** @type {import("playwright").Page[]} */
  const popups = [];
  page.on("popup", (popup) => popups.push(popup));

  /** Drags the title bar of `dialog` to the right by `by`, four pixels a move. */
  const drag = async (/** @type {import("playwright").Locator} */ dialog, /** @type {number} */ by) => {
    const title = await dialog.getByTestId("dialog-title").boundingBox();
    if (!title) throw new Error("the dialog's title bar is not shown");
    const from = { x: title.x + 60, y: title.y + title.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + by, from.y, { steps: Math.ceil(Math.abs(by) / 4) });
    return from;
  };

  // In a browser: held against the edge however far the pointer goes, never in a window of its own.
  await more(page, "Block");
  const block = page.getByRole("dialog", { name: "Block" });
  const start = await block.boundingBox();
  if (!start) throw new Error("Block did not open");
  const from = await drag(block, room.width - start.x + 200);
  const held = await block.boundingBox();
  check(held !== null && Math.abs(held.x + held.width - room.width) <= 1, `Block should be held against the right edge of the page, it ends at ${held && held.x + held.width} of ${room.width}`);
  check(popups.length === 0, "a dialog dragged past the edge of a browser page should open no window");
  await shot("browser-held-at-edge");
  // Back with the pointer, from where it was grabbed: not from where it was held.
  await page.mouse.move(from.x + 300, from.y, { steps: 60 });
  await page.mouse.up();
  const back = await block.boundingBox();
  check(back !== null && Math.abs(back.x - (start.x + 300)) <= 1, `Block should come back with the pointer to ${start.x + 300}, it is at ${back?.x}`);
  await shot("browser-back-with-pointer");
  await page.keyboard.press("Escape");
  await block.waitFor({ state: "detached" });

  // With the hook: the same slow drag takes the dialog out into a window of its own.
  await page.evaluate(() => /** @type {any} */ (window).__monge3dDialogs.detachInBrowser(true));
  await more(page, "Block");
  const leaving = page.waitForEvent("popup", { timeout: 10000 });
  const placed = await block.boundingBox();
  if (!placed) throw new Error("Block did not open again");
  await drag(block, room.width - placed.x + 200);
  const own = await leaving;
  await page.mouse.up();
  const outside = own.getByRole("dialog", { name: "Block" });
  await outside.waitFor({ timeout: 10000 });
  check((await page.locator('form[role="dialog"]').count()) === 0, "the dialog should have left the page for its own window");
  await outside.getByLabel("Length (XC)", { exact: true }).fill("80");
  await outside.getByLabel("Width (YC)", { exact: true }).fill("50");
  await outside.getByLabel("Height (ZC)", { exact: true }).fill("20");
  await shot("own-window", { of: own });
  await page.waitForTimeout(350);
  await outside.getByRole("button", { name: "OK", exact: true }).click();
  await page.getByLabel("Part Navigator").getByText("Block (1)", { exact: true }).waitFor();
  await settled(page);
  check(own.isClosed(), "OK in the dialog's own window should close it with the command");
  await shot("made-from-own-window");

  // Left outside, it opens outside again; Escape there ends its command.
  const before = popups.length;
  await page.getByRole("banner", { name: "Ribbon" }).getByRole("button", { name: "Block", exact: true }).first().click();
  // A development build mounts the dialog twice: the first window it opens is closed at once.
  let reopened = /** @type {import("playwright").Page | undefined} */ (undefined);
  for (let tries = 0; tries < 50 && !reopened; tries++) {
    for (const each of popups.slice(before)) if (!each.isClosed() && (await each.getByRole("dialog", { name: "Block" }).count().catch(() => 0)) > 0) reopened = each;
    if (!reopened) await page.waitForTimeout(200);
  }
  if (!reopened) throw new Error("Block left outside did not open in a window of its own");
  check((await page.locator('form[role="dialog"]').count()) === 0, "Block left outside should open outside again");
  await reopened.getByRole("dialog", { name: "Block" }).getByLabel("Length (XC)", { exact: true }).focus();
  await shot("reopened-outside", { of: reopened });
  // The window closes between the key going down and coming up.
  await reopened.keyboard.press("Escape").catch(() => undefined);
  if (!reopened.isClosed()) await reopened.waitForEvent("close", { timeout: 10000 }).catch(() => check(false, "Escape in the dialog's own window should end its command"));
  await page.getByText("Select objects and use MB3, or double-click an object").first().waitFor({ timeout: 10000 });
  await shot("ended-by-escape");
  await page.evaluate(() => /** @type {any} */ (window).__monge3dDialogs.detachInBrowser(false));
}
