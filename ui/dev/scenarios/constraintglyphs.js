// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, file, finishSketch, frames, settled, tab } from "./helpers.js";

const JOURNAL = `await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [
  { type: "rectangle", width: 120, height: 80 },
  { type: "circles", diameter: 10, at: [[-35, -15], [-35, 15], [35, -15], [35, 15]] },
  { type: "circle", diameter: 24 },
  { type: "slot", length: 60, width: 20, center: [0, 75] },
  { type: "slot", length: 40, width: 16, center: [-120, 10], angle: 60 },
  { type: "polygon", points: [[90, 40], [140, 40], [140, 90]] },
  { type: "circle", diameter: 30, center: [120, -25] },
  ...[0, 1, 2, 3, 4, 5].map((k) => ({ type: "rectangle", width: 16, height: 12, corner: [-110 + 32 * k, -80] })),
] });`;

/**
 * The constraint symbols of a loaded sketch in the dark and light themes, the sketch fitted and zoomed in on a corner. The
 * symbols and dimension texts follow a rotation of the view while the button is still held: where
 * they are at the end of the drag is where they stay once it is released.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function constraintglyphs(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "Tools");
  await button(page, "Edit").click();
  const editor = page.getByRole("dialog", { name: "Journal Editor" });
  await editor.waitFor();
  await editor.getByLabel("Journal", { exact: true }).fill(JOURNAL);
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await expectStatus(page, "Journal ran");
  await editor.getByRole("button", { name: "Close" }).last().click();
  await tab(page, "Home");
  const sketch = navigator.getByText(/^Sketch \(\d+\)/).first();
  await sketch.waitFor();
  const edit = async () => {
    await sketch.dblclick();
    await button(page, "Finish Sketch").waitFor();
    await button(page, "Fit").click();
    await settled(page);
  };
  await edit();

  const host = page.locator('[data-testid="viewport"]');
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await host.boundingBox());
  const screen = async (/** @type {number} */ x, /** @type {number} */ y) => {
    const at = await page.evaluate(([u, v]) => /** @type {any} */ (window).__monge3dView.project([u, v, 0]), [x, y]);
    return /** @type {[number, number]} */ ([box.x + at[0], box.y + at[1]]);
  };

  /** Zooms about a point of the sketch, by events given to the graphics window itself, over any symbol. */
  const wheel = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ deltaY) =>
    page.evaluate(([at, delta]) => {
      const canvas = /** @type {HTMLElement} */ (document.querySelector('[data-testid="viewport"] canvas'));
      const [u, v] = /** @type {any} */ (window).__monge3dView.project([at[0], at[1], 0]);
      const r = canvas.getBoundingClientRect();
      for (let k = 0; k < 4; k++) canvas.dispatchEvent(new window.WheelEvent("wheel", { deltaY: delta / 4, clientX: r.x + u, clientY: r.y + v, bubbles: true, cancelable: true }));
    }, [[x, y], deltaY]);

  // Two corners of the outer rectangle filleted, so that the sketch has tangent arcs at its corners.
  for (const [top, side, inside] of [[[40, 40], [60, 20], [52, 32]], [[-40, 40], [-60, 20], [-52, 32]]]) {
    await page.keyboard.press("f");
    await expectCue(page, "Select two curves, or the corner where they meet, to fillet");
    await clickAt(page, ...(await screen(top[0], top[1])));
    await clickAt(page, ...(await screen(side[0], side[1])));
    await expectCue(page, "Move the cursor to set the radius");
    const [x, y] = await screen(inside[0], inside[1]);
    await page.mouse.move(x, y);
    await frames(page);
    await clickAt(page, x, y);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  }
  const relations = button(page, "Display Persistent Relations");
  if ((await relations.getAttribute("aria-pressed")) !== "true") await relations.click();
  await page.mouse.move(box.x + 8, box.y + box.height - 8);
  await settled(page);
  const glyphs = page.locator("[data-glyph]");
  check((await glyphs.count()) >= 40, `the loaded sketch shows ${await glyphs.count()} constraint symbols, expected 40 or more`);

  // Held rotation: the symbols move with the view before the button is released, and not after.
  const places = () => page.$$eval("[data-glyph], [aria-label^='Dimension ']", (all) => all.map((each) => { const r = each.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
  const before = await places();
  // From an empty corner of the window: pressed on a symbol or a text, the button would not turn the view.
  const [fromX, fromY] = [box.x + 40, box.y + box.height - 40];
  await page.mouse.move(fromX, fromY);
  await page.mouse.down({ button: "middle" });
  for (let step = 1; step <= 6; step++) await page.mouse.move(fromX + step * 12, fromY - step * 4);
  await frames(page);
  const held = await places();
  await page.mouse.up({ button: "middle" });
  await settled(page);
  const after = await places();
  const moved = held.filter((p, k) => Math.hypot(p[0] - before[k][0], p[1] - before[k][1]) > 3).length;
  const lagging = held.filter((p, k) => after[k] && Math.hypot(p[0] - after[k][0], p[1] - after[k][1]) > 1).length;
  check(held.length === after.length && moved > held.length / 2, `while the rotation is held, ${moved} of ${held.length} symbols and texts moved`);
  check(lagging === 0, `${lagging} symbols or texts jumped when the rotation ended: they had not followed it`);

  // The cost of a change of view, written straight to the symbols, and with the render that follows.
  const cost = await page.evaluate(async () => {
    const canvas = /** @type {HTMLElement} */ (document.querySelector('[data-testid="viewport"] canvas'));
    const r = canvas.getBoundingClientRect();
    const hop = () => new Promise((done) => { const channel = new window.MessageChannel(); channel.port1.onmessage = done; channel.port2.postMessage(0); });
    let sync = 0;
    let settled = 0;
    for (let k = 0; k < 20; k++) {
      const start = performance.now();
      canvas.dispatchEvent(new window.WheelEvent("wheel", { deltaY: k % 2 ? 40 : -40, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true }));
      sync += performance.now() - start;
      await hop();
      await hop();
      settled += performance.now() - start;
    }
    return { sync: sync / 20, settled: settled / 20, glyphs: document.querySelectorAll("[data-glyph]").length };
  });
  console.info(`constraintglyphs: ${cost.glyphs} symbols, ${cost.sync.toFixed(2)} ms a change of view placing them, ${cost.settled.toFixed(2)} ms with the render after it`);
  await finishSketch(page);

  // The theme is set outside the sketch, whose ribbon has no File tab.
  for (const theme of ["dark", "light"]) {
    await file(page, "Preferences");
    const preferences = page.getByRole("dialog", { name: "Preferences" });
    await preferences.getByLabel("Theme").selectOption(theme);
    await preferences.getByRole("button", { name: "Close" }).last().click();
    await edit();
    await wheel(0, 0, 160);
    await settled(page);
    await shot(`${theme}-fit`);
    await wheel(45, 30, -600);
    await settled(page);
    await shot(`${theme}-zoom`);
    await finishSketch(page);
  }
}
