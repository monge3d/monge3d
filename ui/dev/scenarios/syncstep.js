// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, clickAt, expectStatus, expectVolume, field, file, frames, more, okAndWait, pick, probe, screenOf, settled } from "./helpers.js";

/**
 * The Direct Modeling dialogs on a body read from a STEP file, whose faces carry no feature words: a
 * block with a rounded top edge is exported, opened again, its top moved up (the moved faces drawn
 * strong in the preview, the rest of the body faint), its round resized from the radius the dialog
 * reads on the face and from a handle on it, several picks told apart in the list, Delete Face and
 * Replace Face without options that do nothing, a move through the body refused in words that say
 * which face, and Undo naming the step it takes back.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function syncstep(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  const loss = (radius) => (1 - Math.PI / 4) * radius * radius * 40;

  await more(page, "Block");
  await field(page, "Length (XC)", "60");
  await field(page, "Width (YC)", "40");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "Edge Blend").click();
  await pick(page, /^edge:edge\(box:1:(xmax\|box:1:zmax|zmax\|box:1:xmax)\)/, 8);
  await field(page, "Radius 1", "5");
  await okAndWait(page, "Edge Blend (2)");
  await file(page, "Export");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "STEP…" }).click();
  const download = page.waitForEvent("download");
  await button(page, "OK").click();
  const exported = await readFile(await (await download).path());
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "rounded.step", mimeType: "model/step", buffer: exported });
  await expectStatus(page, "rounded.step imported as a body");
  await navigator.getByText("Body (1)", { exact: true }).waitFor();
  await page.getByRole("tab", { name: "Home", exact: true }).click();
  await settled(page);
  await expectVolume(page, 48000 - loss(5));

  // The top, picked where it is drawn, moved 3 up: the round follows it.
  await button(page, "Move Face").click();
  const top = await screenOf(page, [20, 20, 20]);
  await clickAt(page, top.x, top.y);
  await dialog.getByText("Select Face (1)").waitFor();
  await field(page, "Distance", "3");
  await page.waitForTimeout(400);
  check((await viewport.getAttribute("data-preview")) === "tool", "the move of the top has no preview");
  await shot("move-top");
  await okAndWait(page, "Move Face (2)");
  await expectVolume(page, 55200 - loss(5));

  // Resize Blend opens on the radius of the round picked.
  await button(page, "Resize Blend").click();
  const round = await screenOf(page, [60 - 5 + 5 * Math.SQRT1_2, 20, 23 - 5 + 5 * Math.SQRT1_2]);
  await clickAt(page, round.x, round.y);
  await dialog.getByText("Select Face (1)").waitFor();
  const radius = dialog.getByLabel("Radius", { exact: true });
  await page.waitForFunction(() => document.querySelector('[role="dialog"] input[aria-label="Radius"]')?.value === "5", undefined, { timeout: 15000 }).catch(async () => {
    throw new Error(`Resize Blend should read 5 on the round, it shows ${await radius.inputValue()}`);
  });
  await shot("resize-blend-recognised");
  const shaft = await shaftOf(page, 95, 5);
  const surface = await screenOf(page, shaft.tail);
  await dragRadius(page, surface, await screenOf(page, shaft.tip));
  const dragged = Number(await radius.inputValue());
  check(Number.isFinite(dragged) && dragged > 5, `the Radius handle dragged outwards should widen the round, it reads ${dragged}`);
  await shot("resize-blend-dragged");
  await field(page, "Radius", "8");
  await okAndWait(page, "Resize Blend (3)");
  await expectVolume(page, 55200 - loss(8));

  // Two faces of the same body are told apart in the list.
  await button(page, "Move Face").click();
  await clickAt(page, top.x, top.y);
  const front = await screenOf(page, [30, 0, 11]);
  await clickAt(page, front.x, front.y);
  await dialog.getByText("Select Face (2)").waitFor();
  const listed = await dialog.getByLabel("Selected objects").innerText();
  check(/Face of Body \(1\) 1/.test(listed) && /Face of Body \(1\) 2/.test(listed), `the picks should be numbered: ${listed.replace(/\s+/g, " ")}`);
  await shot("picks-numbered");
  await button(page, "Cancel").click();

  // Delete Face and Replace Face show only what works.
  await button(page, "Delete Face").click();
  await clickAt(page, front.x, front.y);
  await dialog.getByText("Select Face (1)").waitFor();
  const deleting = await dialog.innerText();
  check(!/Heal|Blend/.test(deleting), `Delete Face lists an option that does nothing: ${deleting.replace(/\s+/g, " ")}`);
  check(/Hole/.test(await dialog.getByLabel("Type", { exact: true }).first().innerText()), "Delete Face offers the Hole type");
  await shot("delete-face");
  await button(page, "Cancel").click();
  await button(page, "Replace Face").click();
  await dialog.getByText("Reverse Direction").waitFor();
  await shot("replace-face");
  await button(page, "Cancel").click();

  // Moved down through the whole body: refused, the face picked said to be the selected face.
  await button(page, "Move Face").click();
  await clickAt(page, top.x, top.y);
  await dialog.getByText("Select Face (1)").waitFor();
  await field(page, "Distance", "-40");
  await page.waitForFunction(() => /selected face|highlighted face/.test(document.querySelector('[role="dialog"]')?.textContent ?? ""), undefined, { timeout: 30000 }).catch(async () => {
    throw new Error(`the refusal should name the face as the user sees it: ${(await dialog.innerText()).replace(/\s+/g, " ")}`);
  });
  check(!/a face of Body/.test(await dialog.innerText()), "the refusal still names the face by its body only");
  console.log(`refused: ${(await dialog.innerText()).replace(/\s+/g, " ")}; faces highlighted ${await viewport.getAttribute("data-problem-faces")}`);
  await shot("move-refused");
  await button(page, "Cancel").click();

  await page.keyboard.press("Control+z");
  await expectStatus(page, "Undo: Resize Blend (3)");
  await expectVolume(page, 55200 - loss(5));
  await shot("undo-named");
}

/**
 * The id, tail and tip of a handle as the viewport publishes them.
 *
 * @param {import("playwright").Page} page
 * @param {number} id
 * @param {number} length
 */
async function shaftOf(page, id, length) {
  const found = await page
    .waitForFunction(
      ([wanted, expected]) => {
        const shafts = JSON.parse(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-handle-shafts") ?? "[]");
        const one = shafts.find((/** @type {{ id: number }} */ shaft) => shaft.id === wanted);
        return one && Math.abs(Math.hypot(...one.tip.map((/** @type {number} */ v, /** @type {number} */ k) => v - one.tail[k])) - expected) < 1e-3 ? one : null;
      },
      [id, length],
      { timeout: 5000 },
    )
    .catch(() => null);
  check(found !== null, `the shaft of handle ${id} should be ${length} long`);
  return /** @type {{ tail: [number, number, number], tip: [number, number, number] }} */ (await found.jsonValue());
}

/**
 * Finds the head of the Radius handle at the tip of its shaft and drags it on, away from the face it stands on.
 *
 * @param {import("playwright").Page} page
 * @param {{ x: number, y: number }} from
 * @param {{ x: number, y: number }} tip
 */
async function dragRadius(page, from, tip) {
  const [tipX, tipY] = [tip.x, tip.y];
  for (let r = 0; r <= 30; r += 3) {
    for (let k = 0; k < Math.max(1, r * 2); k++) {
      const [x, y] = [tipX + r * Math.cos((k * Math.PI) / Math.max(1, r)), tipY + r * Math.sin((k * Math.PI) / Math.max(1, r))];
      await page.mouse.move(x, y);
      await frames(page);
      if ((await probe(page)) !== "handle:95") continue;
      const away = [x - from.x, y - from.y];
      const norm = Math.hypot(...away) || 1;
      await page.mouse.down();
      await page.mouse.move(x + (away[0] / norm) * 40, y + (away[1] / norm) * 40, { steps: 12 });
      await frames(page);
      await page.mouse.up();
      return;
    }
  }
  check(false, "the Radius handle could not be found at the tip of its shaft");
}
