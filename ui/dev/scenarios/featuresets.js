// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectCue, field, more, okAndWait, pick, settled } from "./helpers.js";

/**
 * Features that hold sets with their own values, each one feature in the history: a Shell with two
 * alternate thicknesses, an Edge Blend with two radii, a Chamfer with two distances, then the
 * chamfer reopened with its List, the recent values of its Distance offered, and the distance of its
 * second set changed.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function featuresets(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const volume = navigator.getByTestId("volume");
  const dialog = page.getByRole("dialog");
  const list = dialog.getByRole("list", { name: "List" });
  const expectVolume = async (wanted, what) => {
    await settled(page);
    const read = Number.parseFloat(await volume.innerText());
    check(Math.abs(read - wanted) < 0.05, `${what}: the volume should read ${wanted.toFixed(2)}, it reads ${read}`);
  };
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");

  // Shell open at the top, walls 4 thick, the front wall 8 and the wall at +X 6.
  await button(page, "Shell").click();
  await expectCue(page, "Select faces to remove");
  await pick(page, /^face:box:1:zmax/);
  await dialog.getByText("Select Face (1)").waitFor();
  await field(page, "Thickness", "4");
  await dialog.getByRole("button", { name: "Alternate Thickness", exact: true }).click();
  await dialog.getByRole("button", { name: /Select Face \(0\)/ }).click();
  await expectCue(page, "Select faces for a wall of another thickness");
  await pick(page, /^face:box:1:ymin/);
  await field(page, "Thickness 1", "8");
  await dialog.getByRole("button", { name: "Add New Set" }).click();
  await pick(page, /^face:box:1:xmax/);
  await field(page, "Thickness 2", "6");
  await list.getByText("Thickness 1 = 8  (1 faces)").waitFor();
  await page.waitForTimeout(600);
  await shot("shell-alternate-thickness");
  await okAndWait(page, "Shell (2)");
  // 80 x 60 x 40 less the void from x = 4 to 74, y = 8 to 56, z = 4 to 40.
  await expectVolume(192000 - 70 * 48 * 36, "the shell with two alternate thicknesses");

  // Edge Blend: radius 3 on one outer corner, 2 on the other.
  await button(page, "Edge Blend").click();
  await expectCue(page, "Select edges for new set");
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:ymin\)/, 8);
  await field(page, "Radius 1", "3");
  await dialog.getByRole("button", { name: "Add New Set" }).click();
  await pick(page, /^edge:edge\(box:1:xmin\|box:1:ymin\)/, 8);
  await field(page, "Radius 2", "2");
  await list.getByText(/^Radius 2 = 2/).waitFor();
  await page.waitForTimeout(600);
  await shot("edge-blend-two-radii");
  await okAndWait(page, "Edge Blend (3)");
  const shelled = 192000 - 70 * 48 * 36;
  const blended = shelled - (9 + 4) * (1 - Math.PI / 4) * 40;
  await expectVolume(blended, "two blends of radius 3 and 2");

  // Chamfer: 2 on the outer back corner at +X, 3 on the inner back corner at -X, which adds material.
  await button(page, "Chamfer").click();
  await expectCue(page, "Select edges to chamfer");
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:ymax\)/, 8);
  await field(page, "Distance", "2");
  await dialog.getByRole("button", { name: "Add New Set" }).click();
  await pick(page, /^edge:edge\(shell:2:offset:box:1:xmin\|shell:2:offset:box:1:ymax\)/, 8);
  await field(page, "Distance", "3");
  await list.getByText("Set 1: Distance = 2  (1 edges)").waitFor();
  await page.waitForTimeout(600);
  await shot("chamfer-two-distances");
  await okAndWait(page, "Chamfer (4)");
  await expectVolume(blended - (4 / 2) * 40 + (9 / 2) * 36, "two chamfers of 2 and 3");
  check((await navigator.getByText(/^Chamfer \(\d+\)$/).count()) === 1, "the chamfer of two sets should be one feature in the history");

  // Reopened, the chamfer shows its List; the second set takes 4.
  await navigator.getByText("Chamfer (4)", { exact: true }).dblclick();
  await page.getByRole("dialog", { name: "Chamfer" }).waitFor();
  await list.getByText("Set 2: Distance = 3  (1 edges)").click();
  await dialog.getByText("Select Edge (1)").waitFor();
  // The arrow of a value field offers the values that field took when the dialog was last confirmed.
  await dialog.getByRole("button", { name: "Formula options" }).click();
  const recent = page.getByRole("menu", { name: "Formula options" });
  await recent.getByRole("menuitem", { name: "Recent value 2" }).waitFor();
  await recent.getByRole("menuitem", { name: "Recent value 3" }).waitFor();
  await shot("chamfer-recent-values");
  await recent.getByRole("menuitem", { name: "Recent value 2" }).click();
  await list.getByText("Set 2: Distance = 2  (1 edges)").waitFor();
  await field(page, "Distance", "4");
  await list.getByText("Set 2: Distance = 4  (1 edges)").waitFor();
  await page.waitForTimeout(600);
  // OK is not taken while the preview of the new value is being computed.
  await page.getByText("Working…").waitFor({ state: "hidden" });
  await shot("chamfer-edited");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "hidden" });
  await settled(page);
  await expectVolume(blended - (4 / 2) * 40 + (16 / 2) * 36, "the chamfer edited to 2 and 4");
  await shot("after-edit");
}
