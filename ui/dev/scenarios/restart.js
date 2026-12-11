// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, settled, status } from "./helpers.js";

/**
 * A graphics setting changed in the installed program, whose shell is stood in for by one that
 * records its restart. Changing the Graphics Interface says it applies after a restart and shows
 * the Restart button; putting the setting back removes it. With a part changed, Restart asks to save
 * first, and Close Without Saving calls the shell's restart.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function restart(page, shot) {
  await page.addInitScript(() => {
    const folders = { work: "/work", search: [] };
    /** @type {string[][]} */
    const restarts = [];
    Object.assign(window, { __restarts: restarts });
    Object.assign(window, {
      monge3dDesktop: {
        platform: "win32",
        openFile: async () => null,
        saveFile: async () => null,
        folders: async () => folders,
        readPart: async () => null,
        findParts: async () => ({}),
        pickPart: async () => null,
        openPart: async () => null,
        writeParts: async (/** @type {{ path: string }[]} */ files) => ({ written: files.map((each) => each.path) }),
        setHighPerformanceGpu: async () => {},
        graphicsCards: async () => [],
        graphicsInterface: async () => "gl",
        setGraphicsInterface: async () => {},
        restart: async (/** @type {string[]} */ files) => void restarts.push(files),
      },
    });
  });
  await page.reload();
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);

  await file(page, "Preferences");
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  const choice = preferences.getByLabel("Graphics Interface", { exact: true }).last();
  await choice.waitFor();
  check(!(await button(page, "Restart").isVisible().catch(() => false)), "Restart should be absent before any change");
  await choice.selectOption("d3d11");
  check((await status(page)).includes("Applies after a restart"), "the status line should say the change applies after a restart");
  await button(page, "Restart").waitFor();
  await shot("restart-pending");
  await choice.selectOption("gl");
  check(!(await button(page, "Restart").isVisible().catch(() => false)), "putting the setting back should remove Restart");
  await choice.selectOption("d3d11");
  await preferences.getByRole("button", { name: "Close" }).first().click();

  await more(page, "Block");
  await field(page, "Length (XC)", "20");
  await button(page, "OK").click();
  await settled(page);
  await button(page, "Restart").click();
  const ask = page.getByRole("alertdialog", { name: "Restart" });
  await ask.waitFor();
  await shot("restart-asks");
  await ask.getByRole("button", { name: "Cancel" }).click();
  check((await page.evaluate(() => /** @type {any} */ (window).__restarts.length)) === 0, "Cancel should not restart");
  await button(page, "Restart").click();
  await ask.getByRole("button", { name: "Close Without Saving" }).click();
  await page.waitForFunction(() => /** @type {any} */ (window).__restarts.length === 1);
}
