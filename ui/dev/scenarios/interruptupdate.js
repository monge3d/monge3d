// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, expectVolume, field, more, okAndWait, settled } from "./helpers.js";

/**
 * Stop on the panel of the engine at work, and Escape while it shows: the update is interrupted, the part stays as
 * it was, the dialog stays open with its values, and the Status line says what was interrupted.
 *
 * The update is held back here, to make a slow one of any part, and answered as the engine answers a request it was
 * asked to stop once the page asks the bridge to stop it. It never reaches the engine, which keeps the part as the
 * page shows it.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function interruptupdate(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await expectVolume(page, 120000, 1);

  let cancels = 0;
  /** @type {() => void} */
  let stopAsked = () => {};
  await page.route("**/engine/cancel", async (route) => {
    cancels++;
    stopAsked();
    await route.fulfill({ status: 204 });
  });
  await page.route("**/engine", async (route) => {
    const body = route.request().postDataBuffer();
    if (!body?.includes("feature.update")) return route.fallback();
    await new Promise((resolve) => (stopAsked = () => resolve(undefined)));
    await route.fulfill({ status: 200, contentType: "application/octet-stream", body: interruptedAnswer(body.readUInt32LE(0)) });
  });

  const busy = page.getByTestId("engine-busy");
  const edit = async () => {
    await page.getByLabel("Part Navigator").getByText("Block (1)", { exact: true }).dblclick();
    const dialog = page.getByRole("dialog", { name: "Block" });
    await dialog.waitFor();
    await field(page, "Length (XC)", "160");
    await page.waitForTimeout(350);
    await button(page, "OK").click();
    await busy.waitFor();
    return dialog;
  };

  const dialog = await edit();
  await busy.getByText("Updating the part").waitFor();
  const stop = busy.getByRole("button", { name: "Stop" });
  await stop.waitFor();
  await shot("interrupt-update-busy");
  await stop.click();
  await expectStatus(page, "Updating the part: interrupted, nothing was changed");
  await busy.waitFor({ state: "hidden" });
  check(cancels === 1, `Stop should ask the bridge once, not ${cancels} times`);
  await dialog.getByText(/Interrupted/).first().waitFor();
  check((await dialog.getByLabel("Length (XC)", { exact: true }).inputValue()) === "160", "the dialog should keep the value typed");
  await shot("interrupt-update-after");

  // Escape while the panel shows does the same.
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });
  await settled(page);
  await expectVolume(page, 120000, 1);
  const again = await edit();
  await page.keyboard.press("Escape");
  await expectStatus(page, "Updating the part: interrupted, nothing was changed");
  check(cancels === 2, `Escape should ask the bridge to stop, asked ${cancels} times in all`);
  check((await again.count()) === 1, "Escape should stop the update, not close the dialog");
  await button(page, "Cancel").click();
  await again.waitFor({ state: "detached" });
  await page.unroute("**/engine");
  await page.unroute("**/engine/cancel");
  await settled(page);
  await expectVolume(page, 120000, 1);
}

/**
 * The response of the engine to request `id` once stopped: status 1, flag interrupted, and its text.
 * @param {number} id
 */
function interruptedAnswer(id) {
  const text = Buffer.from("Interrupted: nothing was changed");
  const padded = Math.ceil(text.length / 4) * 4;
  const answer = Buffer.alloc(12 + padded);
  answer.writeUInt32LE(id, 0);
  answer.writeUInt16LE(1, 4);
  answer.writeUInt16LE(2, 6);
  answer.writeUInt32LE(text.length, 8);
  text.copy(answer, 12);
  return answer;
}
