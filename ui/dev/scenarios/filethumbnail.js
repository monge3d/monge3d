// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";

import { button, check, field, file, more, okAndWait, settled } from "./helpers.js";

/**
 * A saved part file carries a 256 by 256 PNG of the part as its first member, and opens again. The
 * picture is saved from the downloaded file and shown on a page of its own for the capture.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function filethumbnail(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "50");
  await field(page, "Height (ZC)", "30");
  await okAndWait(page, "Block (1)");
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("thumbed");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  const text = readFileSync((await (await saved).path()) ?? "", "utf8");

  const content = JSON.parse(text);
  check(text.startsWith('{\n "thumbnail": "'), "the thumbnail should be the first member of the file");
  const png = Buffer.from(content.thumbnail, "base64");
  check(png.subarray(1, 4).toString() === "PNG", "the thumbnail should be a PNG");
  check(png.readUInt32BE(16) === 256 && png.readUInt32BE(20) === 256, `the thumbnail should be 256 by 256, it is ${png.readUInt32BE(16)} by ${png.readUInt32BE(20)}`);

  await page.evaluate((source) => {
    const image = document.createElement("img");
    image.src = source;
    image.setAttribute("aria-label", "Thumbnail of the file");
    Object.assign(image.style, { position: "fixed", right: "24px", bottom: "24px", width: "256px", height: "256px", zIndex: "99999", border: "1px solid #888" });
    document.body.append(image);
  }, `data:image/png;base64,${content.thumbnail}`);
  await page.waitForTimeout(200);
  await shot("filethumbnail");
}
