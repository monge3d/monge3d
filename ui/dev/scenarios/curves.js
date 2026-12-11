// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, frames, persistentRelations, settled, sketchOn, viewportBox } from "./helpers.js";

/**
 * Every curve command of the sketch with each of its methods, then the commands that edit
 * curves. The count of constraints the sketch still needs tells, after each command, that it
 * created what it should with the constraints it should.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function curves(page, shot) {
  await sketchOn(page, /^datum:XY/);
  await persistentRelations(page);
  const { cx, cy } = await viewportBox(page);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, cx + x, cy - y);
  const move = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await page.mouse.move(cx + x, cy - y);
    await frames(page);
  };
  let expected = 0;
  /** Checks that the last command changed the count of missing constraints by `delta`. */
  const needs = async (/** @type {number} */ delta, /** @type {string} */ what) => {
    expected += delta;
    await frames(page);
    await page.waitForTimeout(300);
    // The status line may say what an edit removed: the navigator keeps the count.
    const text = await page.getByRole("region", { name: "Sketch Navigator" }).innerText();
    const found = /Sketch needs (\d+) constraint/.exec(text);
    check(found !== null && Number(found[1]) === expected, `${what}: expected the sketch to need ${expected} constraints, the navigator says "${text.slice(0, 120)}"`);
  };
  const method = (/** @type {string} */ name) => page.getByRole("button", { name, exact: true }).click();

  // Line: horizontal is inferred.
  await button(page, "Line").click();
  await click(-300, 200);
  await click(-200, 201);
  await needs(3, "Line");

  // Arc by 3 Points: start, end, then a point on the arc.
  await page.keyboard.press("a");
  await expectCue(page, "Select the start point of the arc");
  await click(-150, 230);
  await click(-50, 230);
  await move(-100, 180);
  await shot("arc-by-three-points");
  await click(-100, 180);
  await needs(5, "Arc by 3 Points");

  // Arc by Center and Endpoints, swept through more than half a turn: the rubber band is the arc itself.
  await method("Arc by Center and Endpoints");
  await expectCue(page, "Select the center point of the arc");
  await click(60, 220);
  await click(100, 220);
  for (const [x, y] of [[90, 250], [60, 260], [30, 250], [20, 220], [30, 190], [60, 180]]) await move(x, y);
  await page.getByRole("textbox", { name: "Sweep Angle" }).waitFor();
  const sweep = Number((await page.getByRole("textbox", { name: "Sweep Angle" }).innerText()).replace(",", "."));
  check(sweep > 260 && sweep < 280, `the arc should have swept about 270 degrees, the box reads ${sweep}`);
  await shot("arc-past-half-a-turn");
  await click(60, 180);
  await needs(5, "Arc by Center and Endpoints");
  await method("Arc by 3 Points");

  // Circle by Center and Diameter: a typed diameter is kept as a dimension and used for the next circles.
  await page.keyboard.press("o");
  await click(250, 220);
  await page.keyboard.type("8");
  await page.keyboard.press("Enter");
  await needs(2, "Circle with a typed diameter");
  await click(330, 220);
  await needs(2, "Second circle of the same diameter");
  check((await page.getByRole("button", { name: "Dimension 8", exact: true }).count()) === 2, "each circle of a typed diameter should carry its dimension");
  await method("Circle by 3 Points");
  await click(-330, 90);
  await click(-290, 130);
  await click(-250, 90);
  await needs(3, "Circle by 3 Points");
  await method("Circle by Center and Diameter");

  // Rectangle by 2 Points, by 3 Points, From Center.
  await page.keyboard.press("r");
  await click(-180, 130);
  await click(-80, 70);
  await needs(4, "Rectangle by 2 Points");
  await method("By 3 Points");
  await click(-20, 60);
  await click(60, 90);
  await move(40, 130);
  await shot("rectangle-by-three-points");
  await click(40, 130);
  await needs(5, "Rectangle by 3 Points");
  await method("From Center");
  await click(250, 90);
  await click(300, 91);
  await click(300, 120);
  await needs(4, "Rectangle From Center");
  await method("By 2 Points");

  await button(page, "Point").click();
  await click(-330, -30);
  await needs(2, "Point");

  await page.keyboard.press("p");
  await page.getByRole("dialog", { name: "Polygon" }).getByLabel("Number of Sides").selectOption("6");
  await click(-200, -60);
  await click(-160, -60);
  await needs(4, "Polygon");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await shot("every-curve");

  // Quick Trim: the portion picked goes, back to the crossing, and its new end stays on the other curve.
  await button(page, "Line").click();
  await click(20, -60);
  await click(200, -60);
  await click(100, -30);
  await click(100, -160);
  await needs(6, "Two crossing lines");
  await page.keyboard.press("t");
  await move(150, -60);
  await shot("quick-trim-preview");
  await click(150, -60);
  await needs(-1, "Quick Trim");

  // Quick Extend: to the next curve, here the X axis; an end that meets nothing says so.
  await page.keyboard.press("e");
  await click(95, -60);
  await expectStatus(page, "This end meets no curve to extend to");
  await click(100, -35);
  await needs(-1, "Quick Extend");

  // Make Corner, then Fillet with a typed radius on that corner.
  await button(page, "Line").click();
  await click(230, -40);
  await click(310, -40);
  await click(350, -70);
  await click(350, -150);
  // Both lines are 80 long, as is a side of the rectangle by 3 points: each takes that length and stores an Equal Length.
  await needs(4, "Two lines that do not meet");
  await button(page, "Make Corner").click();
  await click(270, -40);
  await click(350, -110);
  // The corner frees the lengths of both lines, the stored Equal Lengths included, and takes the 2 freedoms of the coincidence.
  await needs(0, "Make Corner");
  await page.keyboard.press("f");
  await page.keyboard.type("5");
  await click(350, -40);
  await page.getByRole("button", { name: "Dimension 5", exact: true }).waitFor();
  // The arc brings 5 freedoms, its tangencies and coincidences take 6, its radius 1, and the corner that held 2 is gone.
  await needs(0, "Fillet");
  await shot("corner-filleted");

  // Chamfer on a corner of the first rectangle, its size given by the cursor.
  await button(page, "Chamfer").click();
  await click(-180, 130);
  await move(-160, 105);
  await shot("chamfer-preview");
  await click(-160, 105);
  await needs(2, "Chamfer");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Offset Curve of the first line, associative: the copy is held entirely by its offset relation.
  await click(-250, 200);
  await button(page, "Offset Curve").click();
  const offset = page.getByRole("dialog", { name: "Offset Curve" });
  await offset.getByText("Select Curve (1)").waitFor();
  await offset.getByLabel("Distance").fill("4");
  await frames(page);
  await shot("offset-preview");
  await offset.getByRole("button", { name: "OK", exact: true }).click();
  await needs(0, "Offset Curve");

  // Mirror Curve: the circle by three points, about the Y axis. MB2 goes to the next step.
  await button(page, "Mirror Curve").click();
  const mirror = page.getByRole("dialog", { name: "Mirror Curve" });
  await click(-290, 130);
  await mirror.getByText("Select Curve (1)").waitFor();
  await clickAt(page, cx + 400, cy + 250, { button: "middle" });
  await expectCue(page, "Select the Centerline");
  await click(0, 35);
  await mirror.getByText("Select Centerline (1)").waitFor();
  await shot("mirror-preview");
  await mirror.getByRole("button", { name: "OK", exact: true }).click();
  await needs(0, "Mirror Curve");

  // Pattern Curve: three of the first circle along X.
  await click(272, 220);
  await button(page, "Pattern Curve").click();
  const pattern = page.getByRole("dialog", { name: "Pattern Curve" });
  await pattern.getByText("Select Curve (1)").waitFor();
  await pattern.getByLabel("Count").fill("3");
  await pattern.getByLabel("Pitch").fill("6");
  await frames(page);
  await shot("pattern-preview");
  await pattern.getByRole("button", { name: "Apply", exact: true }).click();
  await needs(0, "Pattern Curve");
  await pattern.getByRole("button", { name: "Cancel", exact: true }).click();
  await button(page, "Fit").click();
  await settled(page);
  await shot("every-edit");
}
