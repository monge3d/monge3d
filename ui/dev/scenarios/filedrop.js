// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { check, expectStatus, settled } from "./helpers.js";

/**
 * Files dragged in from the system's file explorer. Over the graphics window the zone is outlined and says
 * Open; a drag that carries no file shows nothing. A dropped STEP file opens in a tab of its own, a dropped STL
 * file asks its units in the Import STL dialog, a file of another kind is named in the status bar.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function filedrop(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);

  /** A drag event on the graphics window that carries the files given, or none. */
  const drag = (/** @type {string} */ type, /** @type {{ name: string, base64: string }[]} */ files) =>
    page.evaluate(
      ({ type, files }) => {
        const data = new DataTransfer();
        for (const file of files) {
          const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
          data.items.add(new File([bytes], file.name));
        }
        const target = document.querySelector('[data-testid="viewport"] canvas') ?? document.body;
        target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
      },
      { type, files },
    );
  const encoded = (/** @type {string} */ name, /** @type {Buffer} */ buffer) => ({ name, base64: buffer.toString("base64") });

  const zone = page.getByTestId("file-drop");
  await drag("dragover", []);
  check((await zone.count()) === 0, "a drag that carries no file should show no drop zone");

  const rig = encoded("rig.step", await readFile(new URL("../fixtures/rig.step", import.meta.url)));
  await drag("dragover", [rig]);
  await zone.getByText("Open").waitFor();
  await shot("drag-over");

  const tabs = page.getByRole("tablist", { name: "Open parts" });
  await drag("drop", [rig]);
  await expectStatus(page, "rig.step opened as an assembly of 3 parts placed by 8 components; 1 subassembly");
  await tabs.getByRole("tab", { name: "rig" }).waitFor();
  check((await zone.count()) === 0, "the drop zone should go away once the files are dropped");
  await settled(page);
  await shot("dropped-step");

  const triangle = Buffer.alloc(84 + 50);
  triangle.writeUInt32LE(1, 80);
  [0, 0, 0, 10, 0, 0, 0, 10, 0].forEach((value, n) => triangle.writeFloatLE(value, 84 + 12 + 4 * n));
  await drag("drop", [encoded("plate.stl", triangle)]);
  const dialog = page.getByRole("dialog", { name: "Import STL" });
  await dialog.getByText("plate.stl").waitFor();
  await shot("dropped-stl");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await drag("drop", [encoded("notes.txt", Buffer.from("hello"))]);
  await expectStatus(page, "notes.txt cannot be opened: files .txt are not read");
  await shot("unknown-file");
}
