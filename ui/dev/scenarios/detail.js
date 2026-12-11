// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, field, hoverUntil, more, okAndWait, pick, settled, typePoint } from "./helpers.js";

/**
 * The detail features on a block: Shell, Edge Blend with two radius sets, an asymmetric Chamfer,
 * Draft and Offset Face on a second body, then a blend edited with rollback: the part is shown as
 * it was before the blend, its edges still selected, and one more edge is added to a set.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function detail(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const volume = navigator.getByTestId("volume");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");

  // Shell: the face picked is removed, the walls go inward.
  await button(page, "Shell").click();
  await expectCue(page, "Select faces to remove");
  await pick(page, /^face:box:1:zmax/);
  await dialog.getByText("Select Face (1)").waitFor();
  await field(page, "Thickness", "4");
  await page.waitForTimeout(600);
  await shot("shell-preview");
  await okAndWait(page, "Shell (2)");
  // 80 x 60 x 40 less the void 72 x 52 x 36.
  await volume.getByText("57216.00").waitFor();

  // Edge Blend: two sets, each with its radius.
  await button(page, "Edge Blend").click();
  await expectCue(page, "Select edges for new set");
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:ymin\)/, 8);
  await dialog.getByText("Select Edge (1)").waitFor();
  await field(page, "Radius 1", "3");
  await dialog.getByRole("button", { name: "Add New Set" }).click();
  await dialog.getByText("Select Edge (0)").waitFor();
  await pick(page, /^edge:edge\(box:1:xmin\|box:1:ymin\)/, 8);
  await field(page, "Radius 2", "2");
  await dialog.getByRole("list", { name: "List" }).getByText("Radius 1 = 3").waitFor();
  await page.waitForTimeout(600);
  await shot("edge-blend-two-sets");
  await okAndWait(page, "Edge Blend (3)");
  const blended = Number.parseFloat(await volume.innerText());
  check(blended < 57216 && blended > 57000, `two blends of radius 3 and 2 should remove a little material, the volume reads ${blended}`);

  // Chamfer, Asymmetric: two distances and Reverse Direction.
  await button(page, "Chamfer").click();
  await expectCue(page, "Select edges to chamfer");
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:ymax\)/, 8);
  await dialog.getByLabel("Cross Section").selectOption("asymmetric");
  await field(page, "Distance 1", "1");
  await field(page, "Distance 2", "3");
  await page.waitForTimeout(500);
  await shot("chamfer-asymmetric");
  await okAndWait(page, "Chamfer (4)");

  // A second body, to draft and to offset: Draft with the XY datum plane stationary.
  await more(page, "Block");
  await typePoint(page, "Specify Point", ["120", null, null], dialog);
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "40");
  await field(page, "Height (ZC)", "20");
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Block (5)");
  await button(page, "Fit").click();
  await settled(page);
  const before = Number.parseFloat(await volume.innerText());

  await button(page, "Draft").click();
  await expectCue(page, "Select stationary face");
  // The tall Draft dialog hides most of the datum planes: it goes over the Part Navigator first.
  const draftTitle = await dialog.boundingBox();
  await page.mouse.move(draftTitle.x + 60, draftTitle.y + 10);
  await page.mouse.down();
  await page.mouse.move(60, 200, { steps: 5 });
  await page.mouse.up();
  await pick(page, /^datum:XY/, 12);
  await expectCue(page, "Select faces to draft");
  await pick(page, /^face:box:5:xmax/);
  await pick(page, /^face:box:5:ymin/);
  await dialog.getByText("Select Face (2)").waitFor();
  await field(page, "Angle 1", "10");
  await page.waitForTimeout(600);
  await shot("draft-preview");
  await okAndWait(page, "Draft (6)");
  const drafted = Number.parseFloat(await volume.innerText());
  check(drafted < before, `a positive draft narrows the body above the stationary plane, the volume went from ${before} to ${drafted}`);

  await more(page, "Offset Face");
  await expectCue(page, "Select faces to offset");
  await pick(page, /^face:box:5:zmax/);
  await field(page, "Offset", "5");
  await okAndWait(page, "Offset Face (7)");
  check(Number.parseFloat(await volume.innerText()) > drafted, "offsetting the top face outward should add material");
  await shot("drafted-and-offset");

  // Edit with Rollback: the part as it was before the blend, with the edges of its sets still selected.
  await navigator.getByText("Edge Blend (3)", { exact: true }).click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit with Rollback" }).click();
  await page.getByRole("dialog", { name: "Edge Blend" }).waitFor();
  await dialog.getByText("Select Edge (1)").waitFor();
  await settled(page);
  await page.waitForTimeout(600);
  await shot("edge-blend-edited-with-rollback");
  // The chamfer is not there yet: its edge can be given to the first set of the blend instead.
  const edge = await hoverUntil(page, /^edge:edge\(box:1:xmax\|box:1:ymax\)/, 8);
  await clickAt(page, edge.x, edge.y);
  await dialog.getByText("Select Edge (2)").waitFor();
  await field(page, "Radius 1", "2.5");
  await page.waitForTimeout(500);
  await button(page, "OK").click();
  await expectStatus(page, "Edge Blend (3) updated");
  await settled(page);
  // The chamfer lost its edge to the blend: it says so, in the user's words.
  await navigator.locator('li[data-state="failed"]').getByText("Chamfer (4)").waitFor();
  await navigator.getByRole("alert").getByText(/Chamfer \(4\)/).waitFor();
  await shot("chamfer-lost-its-edge");
}
