// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, file, frames, orient, settled, tab } from "./helpers.js";

const JOURNAL = `const assembly = await part.currentPart();
const plate = await part.newPart("plate");
await part.addFeature("block", { dx: 120, dy: 80, dz: 10 });
await part.addFeature("cylinder", { point: [95, 55, -1], diameter: 10, height: 12, boolean: "subtract" });
const cube = await part.newPart("cube");
await part.addFeature("block", { dx: 30, dy: 30, dz: 20 });
const pin = await part.newPart("pin");
await part.addFeature("cylinder", { diameter: 10, height: 30 });
await part.usePart(assembly);
const base = await part.addComponent(plate, "plate");
const first = await part.addComponent(cube, "first", { origin: [10, 10, 40] });
const second = await part.addComponent(cube, "second", { origin: [60, 5, 40] });
const third = await part.addComponent(cube, "third", { origin: [20, 45, 40] });
const peg = await part.addComponent(pin, "peg", { origin: [95, 55, 30] });
const face = async (component, filter) => ({ occurrence: [component], ref: { type: "face", name: (await part.findFaces({ component, ...filter })).names[0] } });
const top = await face(base, { normal: [0, 0, 1] });
const front = await face(base, { normal: [0, -1, 0] });
await part.addConstraint({ type: "fix", a: { occurrence: [base] } });
await part.addConstraint({ type: "touchAlign", orientation: "touch", a: await face(first, { normal: [0, 0, -1] }), b: top });
await part.addConstraint({ type: "touchAlign", orientation: "align", a: await face(first, { normal: [-1, 0, 0] }), b: await face(base, { normal: [-1, 0, 0] }) });
await part.addConstraint({ type: "distance", value: 15, a: await face(first, { normal: [0, -1, 0] }), b: front });
await part.addConstraint({ type: "touchAlign", orientation: "inferCenterAxis", a: await face(peg, { surface: ["cylinder"] }), b: await face(base, { surface: ["cylinder"] }) });
await part.addConstraint({ type: "touchAlign", orientation: "touch", a: await face(second, { normal: [0, 0, -1] }), b: top });
await part.addConstraint({ type: "parallel", a: await face(second, { normal: [0, -1, 0] }), b: front });
await part.addConstraint({ type: "perpendicular", a: await face(second, { normal: [-1, 0, 0] }), b: front });
await part.addConstraint({ type: "touchAlign", orientation: "touch", a: await face(third, { normal: [0, 0, -1] }), b: top });
await part.addConstraint({ type: "angle", value: 30, a: await face(third, { normal: [0, -1, 0] }), b: front });
await part.addConstraint({ type: "distance", value: 5, a: await face(first, { normal: [0, 0, -1] }), b: top });`;

/**
 * The symbols of an assembly's constraints (Fix, Touch, Align, Distance, Concentric, Parallel, Perpendicular,
 * Angle, a Distance at odds with a Touch on the same faces) in the dark and light themes, fitted, zoomed and
 * close up at the same places in both. The symbols follow a rotation of the view while the middle button is
 * still held: where they are at the end of the drag is where they stay once it is released.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string, options?: { clip?: { x: number, y: number, width: number, height: number }, density?: number }) => Promise<void>} shot
 */
export default async function assemblyconstraintglyphs(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await file(page, "New Assembly");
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
  const symbols = page.locator("[data-constraint-symbol]");
  await page.waitForFunction(() => document.querySelectorAll("[data-constraint-symbol]").length === 11, null, { timeout: 20000 }).catch(() => {});
  check((await symbols.count()) === 11, `the assembly shows ${await symbols.count()} constraint symbols, expected 11`);
  const failing = page.locator('[data-constraint-symbol][data-tone="conflicting"]');
  check((await failing.count()) >= 1, "the Distance at odds with the Touch should be drawn as conflicting");
  const marks = new Set(await page.$$eval("[data-mark]", (all) => all.map((each) => each.getAttribute("data-mark"))));
  check(["F", "T", "A", "D", "◎", "∥", "⊥", "∠"].every((mark) => marks.has(mark)), `symbols drawn: ${[...marks].join(" ")}`);

  const fit = async () => {
    await orient(page, "Trimetric");
    await button(page, "Fit").click();
    await page.mouse.move(4, 4);
    await settled(page);
  };
  await fit();
  const host = page.locator('[data-testid="viewport"]');
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await host.boundingBox());

  // Held rotation: the symbols move with the view before the button is released, and not after.
  const places = () => page.$$eval("[data-constraint-symbol] [data-mark-at]", (all) => all.map((each) => { const r = each.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
  const before = await places();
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
  check(held.length === after.length && moved > held.length / 2, `while the rotation is held, ${moved} of ${held.length} symbols moved`);
  check(lagging === 0, `${lagging} symbols jumped when the rotation ended: they had not followed it`);

  const cost = await page.evaluate(async () => {
    const canvas = /** @type {HTMLElement} */ (document.querySelector('[data-testid="viewport"] canvas'));
    const r = canvas.getBoundingClientRect();
    const hop = () => new Promise((done) => { const channel = new window.MessageChannel(); channel.port1.onmessage = done; channel.port2.postMessage(0); });
    let sync = 0;
    for (let k = 0; k < 20; k++) {
      const start = performance.now();
      canvas.dispatchEvent(new window.WheelEvent("wheel", { deltaY: k % 2 ? 40 : -40, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true }));
      sync += performance.now() - start;
      await hop();
    }
    return sync / 20;
  });
  console.info(`assemblyconstraintglyphs: ${held.length} symbols, ${cost.toFixed(2)} ms a change of view placing them`);

  /** Zooms by wheel steps given to the graphics window about the failing symbol until the model is `factor` times larger than fitted. */
  const zoom = async (/** @type {number} */ factor) => {
    for (let k = 0; k < 60; k++) {
      const reached = await page.evaluate(([wanted]) => {
        const view = /** @type {any} */ (window).__monge3dView;
        const [a, b] = [view.project([0, 0, 0]), view.project([120, 80, 0])];
        const size = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const fitted = /** @type {any} */ (window).__fittedSize ?? ((/** @type {any} */ (window).__fittedSize = size));
        if (size >= fitted * wanted) return true;
        const canvas = /** @type {HTMLElement} */ (document.querySelector('[data-testid="viewport"] canvas'));
        const at = /** @type {HTMLElement} */ (document.querySelector('[data-constraint-symbol][data-tone="conflicting"] [data-mark-at]')).getBoundingClientRect();
        canvas.dispatchEvent(new window.WheelEvent("wheel", { deltaY: -20, clientX: at.x + at.width / 2, clientY: at.y + at.height / 2, bubbles: true, cancelable: true }));
        return false;
      }, [factor]);
      if (reached) break;
      await frames(page);
    }
    await page.mouse.move(4, 4);
    await settled(page);
  };
  const failingCentre = async () => {
    const r = /** @type {{ x: number, y: number, width: number, height: number }} */ (await failing.first().locator("[data-mark-at]").boundingBox());
    return [r.x + r.width / 2, r.y + r.height / 2];
  };

  for (const theme of ["dark", "light"]) {
    await file(page, "Preferences");
    const preferences = page.getByRole("dialog", { name: "Preferences" });
    await preferences.getByLabel("Theme").selectOption(theme);
    await preferences.getByRole("button", { name: "Close" }).last().click();
    await fit();
    await page.evaluate(() => delete (/** @type {any} */ (window).__fittedSize));
    await shot(`${theme}-fit`);
    await zoom(1.8);
    await shot(`${theme}-zoom`);
    await zoom(3.5);
    await shot(`${theme}-close`);
    // The close view again at twice the density, around the failing symbol and its neighbours.
    const [cx, cy] = await failingCentre();
    const clip = { x: Math.max(0, cx - 180), y: Math.max(0, cy - 120), width: 360, height: 240 };
    await shot(`${theme}-close-2x`, { clip, density: 2 });
    await settled(page);
  }
}
