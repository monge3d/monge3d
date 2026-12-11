// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, frames, sketchOn, viewportBox } from "./helpers.js";

/**
 * Selection inside the sketch's commands: a click on a step's row makes it the active step, a
 * rectangle takes curves in Mirror Curve, Connected Curves takes a closed profile in one pick, and
 * the Type Filter lists the sketch's types, narrowed to what the active step takes.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchcurverules(page, shot) {
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const filter = page.getByLabel("Type Filter");
  const offered = async () => (await filter.locator("option").allTextContents()).join(", ");

  check((await offered()) === "No Selection Filter, Curve, Point, Constraint and Dimension", `the Type Filter of a sketch should list its types, it lists ${await offered()}`);

  // A rectangle left of the Y axis and a vertical line right of it, the centerline to be.
  await button(page, "Rectangle").click();
  await clickAt(page, ...at(-260, -60));
  await clickAt(page, ...at(-120, 80));
  await page.keyboard.press("Escape");
  await button(page, "Line").click();
  await clickAt(page, ...at(60, -110));
  await clickAt(page, ...at(60, 130));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await frames(page);

  // Mirror Curve: one curve, then a click on the row of the second step makes it active.
  await button(page, "Mirror Curve").click();
  const mirror = page.getByRole("dialog", { name: "Mirror Curve" });
  await clickAt(page, ...at(-190, 80));
  await mirror.getByText("Select Curve (1)").waitFor();
  const centerline = mirror.getByRole("button", { name: /^Select Centerline/ });
  await centerline.click();
  await expectCue(page, "Select the Centerline");
  check((await centerline.getAttribute("aria-current")) === "step", "a click on the Centerline step should make it the active step");
  check((await offered()) === "Curve", `the centerline step takes curves only, the Type Filter lists ${await offered()}`);
  await shot("mirror-step-two-clicked");
  await clickAt(page, ...at(60, 0));
  await mirror.getByText("Select Centerline (1)").waitFor();

  // Back to the first step by its row, and a rectangle around the whole profile.
  await mirror.getByRole("button", { name: /^Select Curve/ }).click();
  check((await mirror.getByRole("button", { name: /^Select Curve/ }).getAttribute("aria-current")) === "step", "a click on the Curve step should make it active again");
  // From below the rectangle: the dialog covers the space above and left of it.
  await page.mouse.move(...at(-290, -110));
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(...at(-290 + step * 21, -110 + step * 23));
  await frames(page);
  await shot("mirror-rectangle-dragged");
  await page.mouse.up();
  await mirror.getByText("Select Curve (4)").waitFor();
  await frames(page);
  await shot("mirror-rectangle-curves");
  await mirror.getByRole("button", { name: "Cancel", exact: true }).click();
  check((await filter.inputValue()) === "none", `leaving the command should give back No Selection Filter, the Type Filter is on ${await filter.inputValue()}`);

  // Connected Curves: one pick on an edge takes the closed profile.
  await button(page, "Mirror Curve").click();
  const rule = page.getByLabel("Curve Rule");
  await rule.selectOption("connected");
  await clickAt(page, ...at(-260, 10));
  await mirror.getByText("Select Curve (4)").waitFor();
  await frames(page);
  await shot("connected-curves-one-pick");
  await rule.selectOption("infer");
  await mirror.getByRole("button", { name: "Cancel", exact: true }).click();

  // Type Filter set to Point: a click on the middle of an edge takes nothing, a corner its point.
  await filter.selectOption("point");
  await clickAt(page, ...at(-190, 80));
  await clickAt(page, ...at(-120, -60));
  await frames(page);
  await shot("type-filter-point");
  await filter.selectOption("none");
  await page.keyboard.press("Escape");
}
