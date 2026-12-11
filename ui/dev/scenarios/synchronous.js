// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, expectVolume, field, more, okAndWait, pick, settled, typePoint } from "./helpers.js";

/**
 * The Synchronous Modeling group, as a user edits faces whatever made them: Move Face, a Pocket
 * taken away again by Delete Face on its Feature Faces, Resize Blend, Replace Face, Offset Region
 * and Delete Face down to a Cap Face, each checked by the volume of the part.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function synchronous(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  const blendLoss = (radius, height) => (1 - Math.PI / 4) * radius * radius * height;

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  // Move Face: the top face 5 up along ZC.
  await button(page, "Move Face").click();
  await pick(page, /^face:box:1:zmax/);
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await field(page, "Distance", "5");
  await page.waitForTimeout(400);
  await shot("move-face");
  await okAndWait(page, "Move Face (2)");
  await expectVolume(page, 250000);

  // The other motions of Move Face, on the top face: the distance between two points along ZC, a radial distance about XC, and the dialogs of the three that turn or place.
  await button(page, "Move Face").click();
  await pick(page, /^face:box:1:zmax/);
  const motion = dialog.getByLabel("Motion", { exact: true });
  await motion.selectOption("distanceBetweenPoints");
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await typePoint(page, "Specify Origin Point", [0, 0, 0], dialog);
  await typePoint(page, "Specify Measure Point", [3, 4, 0], dialog);
  await page.waitForTimeout(400);
  await shot("move-face-distance-between-points");
  await okAndWait(page, "Move Face (3)");
  await expectVolume(page, 300000);
  await page.keyboard.press("Control+z");
  await expectVolume(page, 250000);

  await button(page, "Move Face").click();
  await pick(page, /^face:box:1:zmax/);
  await motion.selectOption("radialDistance");
  await dialog.getByLabel("Specify Axis Type").selectOption("xc");
  await typePoint(page, "Specify Origin Point", [0, 0, 10], dialog);
  await typePoint(page, "Specify Measure Point", [0, 0, 13], dialog);
  await page.waitForTimeout(400);
  await shot("move-face-radial-distance");
  await okAndWait(page, "Move Face (3)");
  await expectVolume(page, 280000);
  await page.keyboard.press("Control+z");
  await expectVolume(page, 250000);

  await button(page, "Move Face").click();
  await pick(page, /^face:box:1:zmax/);
  for (const [name, label] of [["rotateByThreePoints", "Specify Start Point"], ["alignAxisToVector", "Specify To Vector Type"], ["csysToCsys", "Specify From CSYS"]]) {
    await motion.selectOption(name);
    await (name === "csysToCsys" ? dialog.getByText(label).first() : dialog.getByLabel(label).first()).waitFor();
    await shot(`move-face-${name}`);
  }
  await button(page, "Cancel").click();

  // A pocket, then Delete Face on its Feature Faces: the wound is healed.
  await more(page, "Pocket");
  await pick(page, /^face:box:1:zmax/);
  await okAndWait(page, "Pocket (3)");
  await expectVolume(page, 250000 - Math.PI * 100 * 10, 0.05);
  // An inferred vector on a cylindrical face is its axis, not a normal: moving a side face along the axis of the pocket is a slide.
  await button(page, "Move Face").click();
  await pick(page, /^face:box:1:(xmax|ymin)/, 12);
  await motion.selectOption("distance");
  await dialog.getByLabel("Specify Vector Type").selectOption("inferred");
  await dialog.getByText("Specify Vector", { exact: true }).click();
  await pick(page, /^face:pocket:3:wall/, 8);
  await field(page, "Distance", "6");
  // The vector is vertical, along the pocket: a side face slides in its own plane, which the dialog says.
  await dialog.getByText("slides each face in its own plane").waitFor();
  await shot("move-face-along-the-axis-of-a-pocket");
  await button(page, "Cancel").click();
  await expectVolume(page, 250000 - Math.PI * 100 * 10, 0.05);
  // The top moved down past the floor of the pocket: the pocket is swallowed, the block is 13 high.
  await button(page, "Move Face").click();
  await pick(page, /^face:box:1:zmax/);
  await motion.selectOption("distance");
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await field(page, "Distance", "-12");
  await okAndWait(page, "Move Face (4)");
  await expectVolume(page, 130000);
  await shot("move-face-past-the-floor-of-a-pocket");
  await page.keyboard.press("Control+z");
  await expectVolume(page, 250000 - Math.PI * 100 * 10, 0.05);
  await button(page, "Delete Face").click();
  await page.getByLabel("Face Rule").selectOption("featureFaces");
  await pick(page, /^face:pocket:3:/, 8);
  await dialog.getByText(/^Feature Faces \(2\) of Pocket \(3\)/).waitFor();
  await okAndWait(page, "Delete Face (4)");
  await expectVolume(page, 250000);

  // A blend resized from 5 to 10.
  await button(page, "Edge Blend").click();
  await pick(page, /^edge:edge\(box:1:(xmax\|box:1:ymin|ymin\|box:1:xmax)\)/, 8);
  await field(page, "Radius 1", "5");
  await okAndWait(page, "Edge Blend (5)");
  await expectVolume(page, 250000 - blendLoss(5, 25), 0.05);
  await button(page, "Resize Blend").click();
  await pick(page, /^face:fillet:5:/, 8);
  await field(page, "Radius", "10");
  await page.waitForTimeout(400);
  await shot("resize-blend");
  await okAndWait(page, "Resize Blend (6)");
  await expectVolume(page, 250000 - blendLoss(10, 25), 0.05);

  // Replace Face: the top face laid in a datum plane 5 above it; then Offset Region 2 more.
  await button(page, "Datum Plane").click();
  await pick(page, /^face:box:1:zmax/);
  await field(page, "Distance", "5");
  await okAndWait(page, "Datum Plane (7)");
  await button(page, "Replace Face").click();
  await pick(page, /^face:box:1:zmax/);
  await dialog.getByText("Select Face (1)").waitFor();
  await pick(page, /^datum:feature:7/, 8);
  await okAndWait(page, "Replace Face (8)");
  await expectVolume(page, 300000 - blendLoss(10, 30), 0.05);
  await button(page, "Offset Region").click();
  await pick(page, /^face:box:1:zmax/);
  await field(page, "Distance", "2");
  await okAndWait(page, "Offset Region (9)");
  await expectVolume(page, 320000 - blendLoss(10, 32), 0.05);
  await shot("offset-region");

  // Delete Face with a Cap Face: the top between a blend tangent to it and the sides goes down to the
  // datum plane 30 high, which trims the blend; a band of it from 27 to 30 stays.
  await button(page, "Edge Blend").click();
  await pick(page, /^edge:edge\(box:1:(xmin\|box:1:zmax|zmax\|box:1:xmin)\)/, 8);
  await field(page, "Radius 1", "5");
  await okAndWait(page, "Edge Blend (10)");
  await expectVolume(page, 320000 - blendLoss(10, 32) - blendLoss(5, 100), 0.05);
  await button(page, "Delete Face").click();
  await page.getByLabel("Face Rule").selectOption("single");
  await pick(page, /^face:box:1:zmax/);
  await dialog.getByText("Select Face (1)").waitFor();
  await dialog.getByText("Cap Face", { exact: true }).waitFor();
  // The datum plane lies inside the body now: it is picked in the Part Navigator.
  await dialog.getByRole("button", { name: /^Select Face/ }).nth(1).click();
  await navigator.getByText("Datum Plane (7)", { exact: true }).click();
  await dialog.getByText(/do not meet to close the part/).waitFor({ state: "detached" });
  await page.getByText(/trimmed or extended to the cap/).first().waitFor();
  await page.waitForTimeout(400);
  await shot("delete-face-cap");
  await okAndWait(page, "Delete Face (11)");
  const band = 100 * (15 - (6 + 12.5 * Math.asin(0.6)));
  await expectVolume(page, 300000 - blendLoss(10, 30) - band, 0.05);
  await shot("delete-face-capped");

  await button(page, "Pattern Face").click();
  await dialog.getByText("Pattern Face", { exact: true }).first().waitFor();
  await settled(page);
  await shot("pattern-face-dialog");
  await page.keyboard.press("Escape");
}
