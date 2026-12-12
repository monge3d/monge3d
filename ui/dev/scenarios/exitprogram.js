// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, settled } from "./helpers.js";

/**
 * Leaving the program with changes no file holds. In a browser, leaving the page is held by the
 * browser's own question once a part has changes, and not before. In the installed program, whose
 * shell is stood in for by one that counts its quits and keeps the files written in memory, a close
 * of the window quits at once with nothing to save; with plate.mprt changed it asks Exit with the
 * file listed and checked, and a second close keeps that question; Cancel keeps the program; Save
 * and Exit whose write fails does not quit; Save and Exit writes plate.mprt, then quits; Exit
 * Without Saving quits and writes nothing.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function exitprogram(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const block = async (/** @type {string[]} */ sizes) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
    await button(page, "OK").click();
    await settled(page);
  };
  const leaving = () =>
    page.evaluate(() => {
      const event = new window.Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });

  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  check(!(await leaving()), "a browser should leave a part without changes without asking");
  await block(["40", "30", "20"]);
  check(await leaving(), "a browser should ask before leaving a part with changes");
  /** @type {string[]} */
  const browserQuestions = [];
  page.on("dialog", (dialog) => void browserQuestions.push(dialog.type()));

  await page.addInitScript(() => {
    const folders = { work: "/work", search: [], subfolders: [] };
    const shell = { writes: /** @type {string[][]} */ ([]), quits: 0, fail: false, ask: /** @type {null | (() => void)} */ (null) };
    Object.assign(window, { __shell: shell });
    Object.assign(window, {
      monge3dDesktop: {
        platform: "linux",
        openFile: async () => null,
        saveFile: async () => null,
        folders: async () => folders,
        chooseWorkFolder: async () => folders,
        addSearchFolder: async () => folders,
        removeSearchFolder: async () => folders,
        readPart: async () => null,
        findParts: async () => ({}),
        pickPart: async () => null,
        openPart: async () => null,
        adoptOpenedFolder: async () => folders,
        writeParts: async (/** @type {{ path: string }[]} */ files) => {
          if (shell.fail) return { written: [], error: "The disk is full" };
          shell.writes.push(files.map((each) => each.path).sort());
          return { written: files.map((each) => each.path) };
        },
        // Each load a start of the program: the part of the browser's visit is not brought back.
        launch: async () => String(Math.random()),
        onCloseRequested: (/** @type {() => void} */ callback) => void (shell.ask = callback),
        quit: async () => void (shell.quits += 1),
      },
    });
  });
  await page.reload();
  check(browserQuestions.includes("beforeunload"), `the reload of a page with changes should have been asked by the browser, not ${browserQuestions.join(",") || "nothing"}`);
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  /** @returns {Promise<{ writes: string[][], quits: number }>} */
  const shell = () => page.evaluate(() => /** @type {any} */ (window).__shell);
  const closeWindow = async () => {
    await page.waitForFunction(() => typeof (/** @type {any} */ (window).__shell.ask) === "function");
    await page.evaluate(() => /** @type {any} */ (window).__shell.ask());
  };
  const quitsReach = (/** @type {number} */ count) => page.waitForFunction((n) => /** @type {any} */ (window).__shell.quits >= n, count);
  const question = page.getByRole("alertdialog", { name: "Exit" });

  await closeWindow();
  await quitsReach(1);
  check((await question.count()) === 0, "nothing to save: the close should not ask");

  await block(["100", "60", "10"]);
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("plate");
  await button(page, "OK").click();
  await page.waitForFunction(() => /** @type {any} */ (window).__shell.writes.length >= 1);
  await settled(page);
  await block(["20", "20", "20"]);

  await closeWindow();
  await question.waitFor();
  const listed = question.getByRole("list", { name: "Files with changes" });
  check((await listed.getByRole("checkbox").count()) === 1, `Exit should list plate.mprt alone, not ${await listed.getByRole("checkbox").count()} files`);
  check(await listed.getByRole("checkbox", { name: "plate", exact: true }).isChecked(), "plate should be checked at first");
  for (const name of ["Cancel", "Exit Without Saving", "Save and Exit"]) await question.getByRole("button", { name, exact: true }).waitFor();
  await shot("exit-asked");
  await closeWindow();
  await settled(page);
  check((await page.getByRole("alertdialog", { name: "Exit" }).count()) === 1, "a second close should keep the one question");
  check((await shell()).quits === 1, "the question should not quit by itself");

  await question.getByRole("button", { name: "Cancel" }).click();
  await question.waitFor({ state: "detached" });
  await settled(page);
  check((await shell()).quits === 1, "Cancel should keep the program open");
  check((await parts.getByText("Block (2)").count()) > 0, "Cancel should keep the part as it was");

  await page.evaluate(() => void (/** @type {any} */ (window).__shell.fail = true));
  await closeWindow();
  await question.getByRole("button", { name: "Save and Exit" }).click();
  const alert = page.getByRole("alertdialog", { name: "Alert" });
  await alert.waitFor();
  await settled(page);
  check((await shell()).quits === 1, "a failed save should not quit");
  await shot("exit-save-failed");
  await alert.getByRole("button", { name: "OK" }).click();
  await page.evaluate(() => void (/** @type {any} */ (window).__shell.fail = false));

  await closeWindow();
  await question.getByRole("button", { name: "Save and Exit" }).click();
  await quitsReach(2);
  const written = (await shell()).writes.at(-1)?.join(",");
  check(written === "plate.mprt", `Save and Exit should write plate.mprt, not ${written}`);
  await settled(page);

  await block(["5", "5", "5"]);
  const writes = (await shell()).writes.length;
  await closeWindow();
  await question.getByRole("button", { name: "Exit Without Saving" }).click();
  await quitsReach(3);
  check((await shell()).writes.length === writes, "Exit Without Saving should write nothing");
  await shot("exit-without-saving");
}
