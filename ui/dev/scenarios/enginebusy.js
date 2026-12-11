// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { check, expectStatus, settled, viewportBox } from "./helpers.js";

/**
 * The engine at work on what the user asked: past a moment the window shows the wait cursor and a panel over the
 * graphics window saying what is done, with the stage of an opening and its bar; the ribbon, the navigators and the
 * keys that change the model wait, while the graphics window stays free for moving the view.
 *
 * The answer to the import is held back here, to make a slow opening of any file, and the reports of the engine
 * are given in its place: the engine sends its own only while it works, which a held answer has already ended.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function enginebusy(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);

  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((resolve) => (release = () => resolve(undefined)));
  await page.route("**/engine", async (route) => {
    const body = route.request().postDataBuffer();
    if (!body?.includes("doc.importStep")) return route.fallback();
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  let report = { request: 1, stage: "building", done: 2, total: 12 };
  await page.route("**/engine/progress*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(report) }),
  );

  const rig = await readFile(new URL("../fixtures/rig.step", import.meta.url));
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "rig.step", mimeType: "model/step", buffer: rig });

  const busy = page.getByTestId("engine-busy");
  await busy.waitFor();
  await busy.getByText("Opening rig.step").waitFor();
  await busy.getByLabel("Stage").getByText("Building part 3 of 12").waitFor();
  check((await busy.getByText("17%", { exact: true }).count()) === 1, "a counted stage should show its share done");
  check((await busy.getByRole("progressbar").getAttribute("aria-valuenow")) === "17", "the bar should stand at the share done");
  check((await page.evaluate(() => document.defaultView?.getComputedStyle(document.body).cursor)) === "wait", "the window should show the wait cursor");

  // The ribbon takes no click; the graphics window does, for moving the view.
  const homeTab = await page.getByRole("tab", { name: "Home", exact: true }).boundingBox();
  if (!homeTab) throw new Error("the Home tab of the ribbon is not on the page");
  const ribbonTakes = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[role="tab"]')?.textContent ?? null, { x: homeTab.x + homeTab.width / 2, y: homeTab.y + homeTab.height / 2 });
  check(ribbonTakes === null, "the ribbon should take no click while the engine works");
  const view = await viewportBox(page);
  const viewTakes = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName ?? "", { x: view.cx, y: view.y + view.height - 40 });
  check(viewTakes === "CANVAS", `the graphics window should still take the mouse, not ${viewTakes}`);
  await page.mouse.wheel(0, -120);
  // A key that would start a command waits for nothing: it is dropped.
  await page.keyboard.press("x");
  await shot("engine-busy-opening");

  report = { request: 1, stage: "assembling", done: 0, total: 0 };
  await busy.getByLabel("Stage").getByText("Placing the components").waitFor();
  check((await busy.getByText(/%$/).count()) === 0, "a stage that is not counted should show no share");
  check((await busy.getByRole("progressbar").getAttribute("aria-valuenow")) === null, "the bar of a stage not counted should hold no value");
  await shot("engine-busy-uncounted");

  // The iterative solver reports each iteration; the panel counts them without a share.
  report = { request: 1, stage: "solving", done: 412, total: 5000, residual: 0.00031 };
  await busy.getByLabel("Stage").getByText("Solving: iteration 412, residual 3.1e-4").waitFor();
  check((await busy.getByText(/%$/).count()) === 0, "the iterations of a solve should show no share");
  await shot("engine-busy-solving");

  release();
  await expectStatus(page, "rig.step opened as an assembly of 3 parts placed by 8 components; 1 subassembly");
  await busy.waitFor({ state: "hidden" });
  await settled(page);
  check((await page.evaluate(() => document.defaultView?.getComputedStyle(document.body).cursor)) !== "wait", "the wait cursor should go with the work");
  check((await page.getByRole("dialog", { name: "Extrude" }).count()) === 0, "a key pressed while the engine worked should not have started a command");
  await page.unroute("**/engine");
  await page.unroute("**/engine/progress*");
  await shot("engine-busy-done");

  // A save counts the parts it writes and names the one under way; it offers no Stop, its files being written whole.
  /** @type {() => void} */
  let releaseSave = () => {};
  const heldSave = new Promise((resolve) => (releaseSave = () => resolve(undefined)));
  await page.route("**/engine", async (route) => {
    const body = route.request().postDataBuffer();
    if (!body?.includes("doc.save") || !body.includes('"file":true')) return route.fallback();
    const response = await route.fetch();
    await heldSave;
    await route.fulfill({ response });
  });
  report = { request: 2, stage: "saving", done: 1, total: 3, part: "bolt" };
  await page.route("**/engine/progress*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(report) }),
  );
  await page.keyboard.press("Control+s");
  await busy.waitFor();
  await busy.getByText("Saving", { exact: true }).waitFor();
  await busy.getByLabel("Stage").getByText("Saving part 2 of 3: bolt").waitFor();
  check((await busy.getByRole("progressbar").getAttribute("aria-valuenow")) === "33", "the bar should stand at the parts written");
  check((await busy.locator("[data-busy-stop]").count()) === 0, "a save offers no Stop");
  await shot("engine-busy-saving");
  report = { request: 2, stage: "saving", done: 2, total: 3, part: "rig" };
  await busy.getByLabel("Stage").getByText("Saving part 3 of 3: rig").waitFor();
  releaseSave();
  await busy.waitFor({ state: "hidden" });
  await page.unroute("**/engine");
  await page.unroute("**/engine/progress*");
}
