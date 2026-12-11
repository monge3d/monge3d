// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { biggerRig } from "./bigassembly.js";
import { check, expectStatus, orient, settled } from "./helpers.js";
import { timedSwitch } from "./windowswitch.js";

/** Longer than this, a switch back to a kept assembly would show the busy cue. */
const BUSY_DELAY_MS = 300;
/** A switch back to a kept assembly that asks nothing, to the end of the switch and to the first frame drawn after it: measured up to 84 and 229 ms. */
const KEPT_MS = 200;
const KEPT_DRAWN_MS = 450;
/** A Make Work Part reads the work part's history and curves, nothing of the assembly again. */
const WORK_PART_MS = 1000;
/** Requests that read, mesh or save an assembly again: none is due going back to a kept one, nor when the work part changes. */
const HEAVY = /^(doc\.state|assembly\.state|assembly\.solve|Tessellate|doc\.names|doc\.wireframe|session\.save|doc\.save|doc\.sets|doc\.datums)\b/;

/**
 * Two assemblies of nested bolt pairs, a small one of a few tens of components and a large one of several hundred,
 * each in its own tab. Going back to either asks the engine for nothing, with the assembly or a component as the work
 * part; Make Work Part and back to the assembly only read the work part. Times and requests of each step are logged.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assemblyswitch(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  const rig = await readFile(new URL("../fixtures/rig.step", import.meta.url), "utf8");
  const open = async (/** @type {string} */ name, /** @type {string} */ text) => {
    await page.getByRole("tab", { name: "File", exact: true }).click();
    await page.getByLabel("Part file").setInputFiles({ name, mimeType: "model/step", buffer: Buffer.from(text) });
    await page.getByLabel("Status", { exact: true }).getByText(new RegExp(`^${name.replace(".", "\\.")} opened as an assembly`)).waitFor({ timeout: 120000 });
    await orient(page, "Top");
    await settled(page);
  };
  await open("smallrig.step", biggerRig(rig, 6));
  await open("largerig.step", biggerRig(rig, 400));
  await page.waitForTimeout(1500);

  const tabs = page.getByRole("tablist", { name: "Open parts" }).getByRole("tab");
  const tabOf = async (/** @type {RegExp} */ label) => {
    const count = await tabs.count();
    for (let k = 0; k < count; k++) if (label.test((await tabs.nth(k).getAttribute("aria-label")) ?? "")) return tabs.nth(k);
    throw new Error(`no tab is labelled ${label}`);
  };
  const small = await tabOf(/^smallrig/);
  const large = await tabOf(/^largerig/);
  /** `asked`: the work part changed since the window was left, so the state of each assembly may be asked once. */
  const back = async (/** @type {import("playwright").Locator} */ target, /** @type {string} */ label, asked = false) => {
    const { busy, ms, drawn, requests } = await timedSwitch(page, target, label);
    check(!busy, `going back to the ${label} should show no busy cue, it took ${Math.round(ms)} ms`);
    const [bound, drawnBound] = asked ? [BUSY_DELAY_MS, Infinity] : [KEPT_MS, KEPT_DRAWN_MS];
    check(ms < bound, `going back to the ${label} should take less than ${bound} ms, it took ${Math.round(ms)} ms`);
    check(drawn < drawnBound, `going back to the ${label} should be drawn within ${drawnBound} ms of the click, it took ${Math.round(drawn)} ms`);
    const heavy = requests.filter((each) => HEAVY.test(each) && !(asked && /^doc\.state\b/.test(each)));
    check(heavy.length === 0, `going back to the ${label} should ask the engine for nothing: ${requests.join("; ")}`);
  };

  await timedSwitch(page, small, "small assembly, first");
  await timedSwitch(page, large, "large assembly, first");
  for (let round = 0; round < 3; round++) {
    await back(small, "small assembly");
    await back(large, "large assembly");
  }

  // A component of the large assembly made the work part, then the assembly again: only the work part is read.
  const tree = page.getByRole("tree", { name: "Components" });
  const plate = tree.getByRole("treeitem").filter({ hasText: "base plate" }).first();
  await plate.waitFor();
  const workPart = async (/** @type {string} */ label, /** @type {() => Promise<void>} */ act, /** @type {string | RegExp} */ status) => {
    const { wall, requests } = await timedSwitch(page, page.getByTestId("assembly-root"), label, async () => {
      await act();
      await expectStatus(page, status);
    });
    check(wall < WORK_PART_MS, `${label} should take less than ${WORK_PART_MS} ms, it took ${Math.round(wall)} ms`);
    check(!requests.some((each) => /^(assembly\.state|assembly\.solve|Tessellate|doc\.names|session\.save|doc\.save)\b/.test(each)), `${label} should neither read the assembly again nor save it: ${requests.join("; ")}`);
  };
  const plateWork = () =>
    workPart("Make Work Part of the plate", async () => {
      await plate.click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: "Make Work Part", exact: true }).click();
    }, /is the work part$/);
  await plateWork();
  await shot("assembly-switch-work-part");

  // Left with a component as the work part, the large assembly comes back with itself as the work part, without a round trip.
  await back(small, "small assembly, after the work part changed", true);
  await back(large, "large assembly, left with its plate the work part");
  check((await page.getByTestId("assembly-root").getAttribute("data-work-part")) === "true", "the large assembly should come back as its own work part");
  await back(small, "small assembly");
  await back(large, "large assembly");

  await plateWork();
  await workPart("the large assembly the work part again", () => page.getByTestId("assembly-root").dblclick(), "The assembly is the work part");
  await back(small, "small assembly, after the work part changed", true);
  await back(large, "large assembly");
  await shot("assembly-switch-large");
}
