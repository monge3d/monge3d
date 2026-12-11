// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { autosaved, button, check, expectStatus, expectVolume, field, file, more, okAndWait, settled, tab } from "./helpers.js";

const MB = 1024 * 1024;

/**
 * A part with a STEP file of more than 20 MB imported into it comes back whole after the engine
 * stopped and the page was reloaded: the browser keeps it in its automatic save, the imported file
 * once, beside the part.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function autosave(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await expectVolume(page, 192000);

  // The part exported as STEP, padded with comments to a large file, imported back as a body.
  await file(page, "Export");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "STEP…" }).click();
  const download = page.waitForEvent("download");
  await button(page, "OK").click();
  const exported = await readFile(await (await download).path(), "utf8");
  const header = "ISO-10303-21;";
  check(exported.startsWith(header), "the STEP export does not start as a STEP file does");
  const line = `/* ${"padding ".repeat(12)}*/\n`;
  const padding = line.repeat(Math.ceil((20 * MB) / line.length));
  const large = `${header}\n${padding}${exported.slice(header.length)}`;
  check(large.length > 20 * MB, "the generated STEP file is not large");
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("STEP file").setInputFiles({ name: "large.step", mimeType: "model/step", buffer: Buffer.from(large) });
  await page.getByRole("dialog", { name: "Import STEP" }).getByRole("button", { name: "OK" }).click();
  await navigator.getByText("Body (2)", { exact: true }).waitFor({ timeout: 60000 });
  await expectStatus(page, "large.step imported as a body");
  await expectVolume(page, 384000);
  await settled(page);
  await shot("large-import");

  // The automatic save names the imported file by a key; the file itself is stored once beside it.
  let saved = null;
  for (let tries = 0; tries < 200; tries++) {
    saved = await autosaved(page);
    if (JSON.stringify(saved ?? {}).includes('"pooledContent"')) break;
    await page.waitForTimeout(100);
  }
  check(JSON.stringify(saved ?? {}).length < MB, "the automatic save of the part holds the imported file itself");
  const stored = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const opening = window.indexedDB.open("monge3d");
        opening.onsuccess = () => {
          const asked = opening.result.transaction("contents").objectStore("contents").getAll();
          asked.onsuccess = () => (opening.result.close(), resolve(asked.result.filter((text) => !text.startsWith("monge3d-facets ")).map((text) => text.length)));
        };
      }),
  );
  // Beside it, the shapes read from it in the engine's binary form, much smaller.
  const whole = stored.filter((length) => length === large.length).length;
  const small = stored.filter((length) => length < MB).length;
  check(whole === 1 && small <= 1 && whole + small === stored.length, `the imported file is not stored once, whole: ${JSON.stringify(stored)}`);
  check(!(await page.getByLabel("Status", { exact: true }).innerText()).includes("automatic save"), "the status says the part could not be kept");

  // The engine forgets the part, the page is reloaded: the part comes back from the automatic save.
  check((await page.evaluate(() => window.fetch("/engine/restart", { method: "POST" }).then((response) => response.status))) === 204, "the bench could not stop the engine");
  await page.reload();
  await navigator.getByText("Body (2)", { exact: true }).waitFor({ timeout: 60000 });
  await navigator.getByText("Block (1)", { exact: true }).waitFor();
  await expectVolume(page, 384000);
  check((await page.getByRole("alertdialog").count()) === 0, "the part of the automatic save was refused");
  await settled(page);
  await shot("reloaded");

  // An autosave kept under the working name, by a version before the rename, is copied once to the new database and opens.
  const moved = await page.evaluate(async () => {
    const opened = (/** @type {string} */ name) =>
      new Promise((resolve, reject) => {
        const opening = window.indexedDB.open(name);
        opening.onupgradeneeded = () => ["autosave", "contents"].forEach((store) => opening.result.createObjectStore(store));
        opening.onsuccess = () => resolve(opening.result);
        opening.onerror = () => reject(opening.error);
      });
    const done = (/** @type {IDBRequest | IDBTransaction} */ asked) =>
      new Promise((resolve, reject) => {
        if ("oncomplete" in asked) asked.oncomplete = () => resolve(undefined);
        else asked.onsuccess = () => resolve(asked.result);
        asked.onerror = () => reject(asked.error);
      });
    const current = /** @type {IDBDatabase} */ (await opened("monge3d"));
    const records = [];
    for (const store of ["autosave", "contents"]) {
      const reading = current.transaction(store).objectStore(store);
      const [keys, values] = await Promise.all([done(reading.getAllKeys()), done(reading.getAll())]);
      records.push({ store, keys, values });
    }
    current.close();
    const former = /** @type {IDBDatabase} */ (await opened("forge3d"));
    const writing = former.transaction(["autosave", "contents"], "readwrite");
    for (const { store, keys, values } of records) keys.forEach((key, index) => writing.objectStore(store).put(values[index], key));
    await done(writing);
    former.close();
    window.localStorage.removeItem("monge3d.formerAutosaveCopied");
    const removing = window.indexedDB.deleteDatabase("monge3d");
    await new Promise((resolve) => (removing.onsuccess = removing.onerror = () => resolve(undefined)));
    return (await window.indexedDB.databases()).map((each) => each.name);
  });
  check(moved.includes("forge3d") && !moved.includes("monge3d"), `the autosave was not moved to the working name: ${JSON.stringify(moved)}`);
  await page.reload();
  await navigator.getByText("Body (2)", { exact: true }).waitFor({ timeout: 60000 });
  await expectVolume(page, 384000);
  check((await page.getByRole("alertdialog").count()) === 0, "the autosave of the working name was refused");
  check((await autosaved(page)) !== null, "the autosave of the working name was not copied to the new database");
  await settled(page);
  await shot("former-name");

  // A new start, not a reload: an empty part, the previous one offered by Recover Session.
  await page.evaluate(() => window.sessionStorage.clear());
  await page.reload();
  await navigator.getByText("The part is empty").waitFor({ timeout: 60000 });
  await expectStatus(page, /Unsaved work of the previous session/);
  await settled(page);
  await shot("new-start");
  await file(page, "Recover Session");
  await navigator.getByText("Body (2)", { exact: true }).waitFor({ timeout: 60000 });
  await expectVolume(page, 384000);
  // The recovered tab is drawn before the empty one is closed, in the same action.
  await settled(page);
  await expectStatus(page, "model1 recovered");
  check((await page.getByRole("tablist", { name: "Open parts" }).getByRole("tab").count()) === 1, "the empty part of the new start stayed open beside the recovered one");
  await tab(page, "File");
  check((await button(page, "Recover Session").count()) === 0, "Recover Session stayed offered");
  await settled(page);
  await shot("recovered");
}
