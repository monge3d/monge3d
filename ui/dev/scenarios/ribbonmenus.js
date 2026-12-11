// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, settled } from "./helpers.js";

/**
 * A ribbon drop-down opens right under its button, whatever the width of the navigator.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function ribbonmenus(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  const more = button(page, "More").first();
  await more.click();
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.waitFor();
  const at = await more.boundingBox();
  const box = await menu.boundingBox();
  const covered = await menu.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return !node.contains(document.elementFromPoint(box.left + 20, box.top + 8));
  });
  check(!covered, "the top of the More menu should be in front of the ribbon");
  await shot("feature-more");
  console.log(`button ${JSON.stringify(at)} menu ${JSON.stringify(box)}`);
  check(Math.abs(box.x - at.x) < 8, `the More menu should start under its button at x ${at.x}, it starts at ${box.x}`);
  check(Math.abs(box.y - (at.y + at.height)) < 8, `the More menu should start right below its button at y ${at.y + at.height}, it starts at ${box.y}`);

  await page.keyboard.press("Escape");
  // Nothing may stand past the right or bottom edge of the window, at any size: the page would scroll.
  for (const [width, height] of [[1440, 900], [1280, 720], [1920, 1080], [1366, 768], [1000, 700]]) {
    await page.setViewportSize({ width, height });
    await settled(page);
    const past = await page.evaluate(() => {
      const root = document.documentElement;
      const out = [];
      for (const node of document.querySelectorAll("body *")) {
        const box = node.getBoundingClientRect();
        if (box.width > 0 && (box.right > root.clientWidth + 0.5 || box.bottom > root.clientHeight + 0.5)) out.push(`${node.tagName.toLowerCase()}.${String(node.className).slice(0, 60)} ${Math.round(box.right)}x${Math.round(box.bottom)}`);
      }
      return { scroll: [root.scrollWidth, root.scrollHeight, root.clientWidth, root.clientHeight], out: out.slice(0, 8) };
    });
    console.log(`${width}x${height} ${JSON.stringify(past)}`);
    check(past.scroll[0] <= past.scroll[2] && past.scroll[1] <= past.scroll[3], `at ${width}x${height} the page is larger than the window: ${JSON.stringify(past)}`);
  }
}
