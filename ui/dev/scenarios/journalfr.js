// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, settled, tab } from "./helpers.js";

/** A French system: the Journal Editor comes up in French. */
export const locale = "fr-FR";

/**
 * Journal Editor in French: every button of its toolbar holds its whole label, on one line.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function journalfr(page, shot) {
  await page.getByLabel("Part Navigator").waitFor();
  await settled(page);
  await tab(page, "Tools");
  await button(page, "Record").click();
  await tab(page, "Tools");
  await button(page, "Stop Recording").click();
  const editor = page.getByRole("dialog", { name: "Journal Editor" });
  await editor.waitFor();
  await editor.getByLabel("Journal", { exact: true }).fill('await part.addFeature("block", {});\n');
  await settled(page);
  await shot("editor-fr");

  const spilled = await editor.getByRole("button").evaluateAll((buttons) =>
    buttons.filter((one) => one.scrollWidth > one.clientWidth + 1 || one.getClientRects()[0]?.height > 34).map((one) => one.textContent));
  check(spilled.length === 0, `buttons whose label does not fit: ${spilled.join(", ")}`);
}
