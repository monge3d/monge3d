// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, expectVolume, field, finishSketch, more, okAndWait, screenOf, settled, sketchOn, tab } from "./helpers.js";

/**
 * Project Curve in a sketch on the top of a block whose length is an expression: an edge, then the
 * face (its other edges), drawn in the colour of projected curves and listed in the Sketch Navigator.
 * Once the sketch is finished, the block is made longer: the projected curves follow its edges.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchproject(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const expressions = page.getByRole("dialog", { name: "Expressions" });
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "Tools");
  await button(page, "Expressions").click();
  await expressions.getByLabel("New expression name").fill("len");
  await expressions.getByLabel("New expression formula").fill("40");
  await expressions.getByRole("button", { name: "Create", exact: true }).click();
  await expressions.getByLabel("Value of len").getByText("40").waitFor();
  await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
  await expressions.waitFor({ state: "detached" });

  await tab(page, "Home");
  await more(page, "Block");
  await field(page, "Length (XC)", "len");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await settled(page);
  await expectVolume(page, 96000, 1);

  await sketchOn(page, /^face:box:1:zmax/);
  await button(page, "Project Curve").click();
  const dialog = page.getByRole("dialog", { name: "Project Curve" });
  await dialog.waitFor();
  check(await dialog.getByLabel("Associative").isChecked(), "Project Curve is associative by default");

  // The edge of the top face at the far end of the block's length.
  const edge = await screenOf(page, [40, 30, 40]);
  await clickAt(page, edge.x, edge.y);
  await expectStatus(page, "1 curve projected");
  await shot("projected-edge");

  // The face itself: its four edges, of which one is projected already.
  const face = await screenOf(page, [20, 20, 40]);
  await clickAt(page, face.x, face.y);
  await expectStatus(page, "3 curves projected");
  await shot("projected-face");

  // Projecting an edge again adds nothing.
  await clickAt(page, edge.x, edge.y);
  await expectStatus(page, "Already projected");

  await page.keyboard.press("Escape");
  const navigator = page.getByLabel("Sketch Objects");
  await navigator.getByText(/^Projected Line \d+$/).first().waitFor();
  check((await navigator.getByText(/^Projected Line \d+$/).count()) === 4, "the Sketch Navigator lists the four projected lines");
  await shot("navigator");
  await finishSketch(page);

  // The block grows: the sketch follows its edges.
  await tab(page, "Tools");
  await button(page, "Expressions").click();
  await expressions.getByRole("button", { name: "Formula of len" }).dblclick();
  await expressions.getByRole("textbox", { name: "Formula of len" }).fill("70");
  await expressions.getByRole("textbox", { name: "Formula of len" }).press("Enter");
  await expressions.getByLabel("Value of len").getByText("70").waitFor();
  await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
  await expressions.waitFor({ state: "detached" });
  await settled(page);
  await expectVolume(page, 168000, 1);
  check((await parts.getByText(/Sketch \(2\)/).count()) > 0, "the sketch is still in the history");
  await shot("projection-follows");
}
