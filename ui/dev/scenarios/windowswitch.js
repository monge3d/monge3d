// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { biggerRig } from "./bigassembly.js";
import { check, field, more, okAndWait, orient, settled } from "./helpers.js";

/** Longer than this, a switch would show the busy cue: the delay before the page says it works. */
const BUSY_DELAY_MS = 300;

/**
 * A block, the rig and the rig with 150 more bolt pairs, each in its own tab. Going back to a window
 * shown before takes no busy cue and asks the engine for nothing it already gave: the times of each
 * switch and the requests it made are logged.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function windowswitch(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "120");
  await field(page, "Width (YC)", "80");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await settled(page);

  const rig = await readFile(new URL("../fixtures/rig.step", import.meta.url), "utf8");
  const open = async (/** @type {string} */ name, /** @type {string} */ text) => {
    await page.getByRole("tab", { name: "File", exact: true }).click();
    await page.getByLabel("Part file").setInputFiles({ name, mimeType: "model/step", buffer: Buffer.from(text) });
    await page.getByLabel("Status", { exact: true }).getByText(new RegExp(`^${name.replace(".", "\\.")} opened as an assembly`)).waitFor({ timeout: 60000 });
    await orient(page, "Top");
    await settled(page);
  };
  await open("rig.step", rig);
  await open("bigrig.step", biggerRig(rig));
  await page.waitForTimeout(1500);

  const tabs = page.getByRole("tablist", { name: "Open parts" }).getByRole("tab");
  check((await tabs.count()) === 3, `the block, the rig and the bigger rig should each have a tab, there are ${await tabs.count()}`);
  const tabOf = async (/** @type {RegExp} */ label) => {
    const count = await tabs.count();
    for (let k = 0; k < count; k++) if (label.test((await tabs.nth(k).getAttribute("aria-label")) ?? "")) return tabs.nth(k);
    throw new Error(`no tab is labelled ${label}`);
  };
  const block = await tabOf(/^model/);
  const small = await tabOf(/^rig/);
  const big = await tabOf(/^bigrig/);

  const switchTo = (/** @type {import("playwright").Locator} */ target, /** @type {string} */ label) => timedSwitch(page, target, label);

  // The first visit of each window may build its scene; the visits after it are of windows shown before.
  await switchTo(small, "rig, first");
  await switchTo(block, "block, first");
  await switchTo(big, "bigger rig, first");
  const visits = [
    [small, "rig"],
    [big, "bigger rig"],
    [block, "block"],
    [big, "bigger rig"],
    [small, "rig"],
    [block, "block"],
  ];
  for (const [target, label] of /** @type {[import("playwright").Locator, string][]} */ (visits)) {
    const { busy, ms, requests } = await switchTo(target, label);
    check(!busy, `going back to the ${label} should show no busy cue, it took ${Math.round(ms)} ms`);
    check(ms < BUSY_DELAY_MS, `going back to the ${label} should take less than ${BUSY_DELAY_MS} ms, it took ${Math.round(ms)} ms`);
    check(!requests.some((each) => /^(Tessellate|doc\.names|doc\.wireframe|session\.save|doc\.save)\b/.test(each)), `going back to the ${label} should not mesh or save again: ${requests.join("; ")}`);
  }
  await shot("window-switch-block");
  await switchTo(big, "bigger rig");
  await shot("window-switch-big");
}

/**
 * A click on `target`, timed in the page from the click to the end of the switch and to the page settled, every frame
 * watched for the busy cue; the engine requests made meanwhile are logged with their round trips.
 *
 * @param {import("playwright").Page} page
 * @param {import("playwright").Locator} target
 * @param {string} label
 * @param {() => Promise<void>} [act] what makes the switch, a click on `target` by default
 */
export async function timedSwitch(page, target, label, act) {
  const id = await target.getAttribute("data-window");
  await page.evaluate(() => /** @type {any} */ (window).__monge3dView.exchanges());
  await page.evaluate(() => {
    const watch = { busy: false, on: true, clicked: 0, drawn: 0, before: /** @type {any} */ (window).__monge3dSwitch().total };
    Object.assign(window, { __switchWatch: watch });
    document.addEventListener("pointerdown", () => (watch.clicked = performance.now()), { once: true, capture: true });
    const look = () => {
      if (!watch.on) return;
      if (document.documentElement.hasAttribute("data-engine-busy")) watch.busy = true;
      // The first frame after the switch ended draws what it left in the page.
      const laps = /** @type {any} */ (window).__monge3dSwitch();
      if (watch.clicked > 0 && watch.drawn === 0 && laps.end !== undefined && laps.total !== watch.before) watch.drawn = performance.now();
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await (act ? act() : target.click());
  if (id !== null) await page.waitForFunction((window) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-window") === window, id);
  await settled(page);
  const { busy, steps, ms, drawn, wall, requests } = await page.evaluate(() => {
    const watch = /** @type {any} */ (window).__switchWatch;
    watch.on = false;
    const steps = /** @type {any} */ (window).__monge3dSwitch();
    const exchanges = /** @type {{ operation: string, milliseconds: number }[]} */ (/** @type {any} */ (window).__monge3dView.exchanges());
    return { busy: watch.busy, steps, ms: steps.total ?? 0, drawn: watch.drawn > 0 ? watch.drawn - watch.clicked : 0, wall: watch.clicked > 0 ? performance.now() - watch.clicked : 0, requests: exchanges.map((each) => `${each.operation} ${each.milliseconds.toFixed(0)}`) };
  });
  const rounded = Object.fromEntries(Object.entries(steps).map(([step, value]) => [step, Math.round(/** @type {number} */ (value))]));
  console.log(`  bench: switch ${label}: ${Math.round(ms)} ms, ${Math.round(drawn)} ms to the first frame after it, ${Math.round(wall)} ms to settled${id !== null ? ` ${JSON.stringify(rounded)}` : ""}, ${requests.length} requests (${requests.join("; ")})`);
  return { busy, ms, drawn, wall, requests };
}
