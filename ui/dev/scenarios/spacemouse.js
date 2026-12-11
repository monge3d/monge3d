// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, field, file, more, okAndWait, settled } from "./helpers.js";

/**
 * The SpaceMouse read through WebHID. There is no device on the bench: reports are injected as the
 * device sends them, through the hook the page exposes in development, and the view is read back.
 * What is checked is what the view does with them, the Preferences block and the two buttons.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function spacemouse(page, shot) {
  /** @returns {Promise<{ orientation: number[], centre: number[], half: number }>} */
  const view = () => page.evaluate(() => /** @type {any} */ (window).__monge3dSpaceMouse.view());
  /** Sends one report, holds it for a while, then sends the cap back at rest. */
  const hold = async (/** @type {number} */ reportId, /** @type {number[]} */ values, /** @type {number} */ ms) => {
    await page.evaluate(([id, data]) => /** @type {any} */ (window).__monge3dSpaceMouse.report(id, data), /** @type {const} */ ([reportId, values]));
    await page.waitForTimeout(ms);
    await page.evaluate(([id, length]) => /** @type {any} */ (window).__monge3dSpaceMouse.report(id, new Array(length).fill(0)), /** @type {const} */ ([reportId, values.length]));
  };
  const press = async (/** @type {number} */ mask) => {
    await page.evaluate((m) => /** @type {any} */ (window).__monge3dSpaceMouse.buttons(m), mask);
    await page.evaluate(() => /** @type {any} */ (window).__monge3dSpaceMouse.buttons(0));
    await settled(page);
  };
  // From the vector part of conj(a) b rather than the acos of the dot product: a quaternion a little off
  // unit length gives acos a few 1e-8 rad between a view and itself.
  const angle = (/** @type {number[]} */ a, /** @type {number[]} */ b) => {
    const [ax, ay, az, aw] = a;
    const [bx, by, bz, bw] = b;
    const v = [aw * bx - bw * ax - (ay * bz - az * by), aw * by - bw * ay - (az * bx - ax * bz), aw * bz - bw * az - (ax * by - ay * bx)];
    return 2 * Math.atan2(Math.hypot(...v), Math.abs(a.reduce((sum, value, i) => sum + value * b[i], 0)));
  };
  const distance = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.hypot(...a.map((value, i) => value - b[i]));
  /** `v` turned by the unit quaternion `q`, given as [x, y, z, w]. */
  const turn = (/** @type {number[]} */ q, /** @type {number[]} */ v) => {
    const [x, y, z, w] = q;
    const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
    return [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]];
  };
  /** Where a direction of the model, given in the view before, is seen in the view after. */
  const seen = (/** @type {number[]} */ before, /** @type {number[]} */ after, /** @type {number[]} */ v) => {
    const [x, y, z, w] = after;
    return turn([-x, -y, -z, w], turn(before, v));
  };
  // The engine starts with the scenario: a command clicked before the part is open does nothing.
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await shot("start");

  // The Preferences carry the device and its settings where the browser has WebHID, nothing elsewhere.
  const supported = await page.evaluate(() => "hid" in window.navigator);
  await file(page, "Preferences");
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  const connect = preferences.getByRole("button", { name: "Connect SpaceMouse…" });
  if (supported) {
    await connect.waitFor();
    check((await preferences.getByLabel("SpaceMouse Device").innerText()) === "None connected", "no device should be shown as connected on the bench");
    // Laid out as the device's own settings: navigation, zoom direction, then per axis Enabled, Speed and Reversed.
    const label = (/** @type {string} */ name) => preferences.getByLabel(name, { exact: true });
    const forwardBack = preferences.getByRole("radio", { name: "Forward/Back", exact: true });
    check(await preferences.getByRole("radio", { name: "Up/Down", exact: true }).isChecked(), "the zoom should follow the lift of the cap by default");
    // Each action on its own axis in the order X, Y, Z, none Reversed: the defaults are the settings found right on a device.
    const names = ["Pan Right/Left", "Pan Up/Down", "Zoom", "Tilt", "Spin", "Roll"];
    const channels = await Promise.all(names.map((name) => label(`${name} Device Axis`).inputValue()));
    check(channels.join(",") === "0,1,2,3,4,5", `the rows should read X, Y, Z translation then X, Y, Z rotation, read ${channels}`);
    for (const name of names) check(!(await label(`${name} Reversed`).isChecked()), `${name} should not be Reversed by default`);
    const rows = await preferences.getByRole("table", { name: "SpaceMouse Axes" }).getByRole("rowheader").allInnerTexts();
    check(rows.join(",") === "Pan Right/Left,Zoom,Pan Up/Down,Tilt,Roll,Spin", `the axes should be listed as the device settings list them, read ${rows.join(",")}`);
    const zoomIcon = () => preferences.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Zoom", exact: true }) }).locator("svg").getAttribute("data-movement");
    check((await zoomIcon()) === "lift", "the zoom row should show the cap lifted");
    await preferences.getByLabel("SpaceMouse Sensitivity").selectOption("2");
    await forwardBack.check();
    check((await zoomIcon()) === "push", "with the forward/back zoom direction the zoom row should show the cap pushed and pulled");
    await label("Tilt Reversed").check();
    await label("Tilt Speed").fill("6");
    await label("Spin Enabled").uncheck();
    check(await label("Spin Reversed").isDisabled(), "a disabled axis should grey its speed and reversal");
    await label("Dominant").check();
    await label("Pan/Zoom").uncheck();
    check((await label("Zoom Enabled").isDisabled()) && (await forwardBack.isDisabled()), "without Pan/Zoom its axes and the zoom direction should be greyed");
    const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem("monge3d.spacemouse") ?? "{}"));
    const fine = stored.sensitivity === 2 && stored.zoomDirection === "forwardBack" && stored.panZoom === false && stored.dominant === true && stored.axes?.tilt?.reversed === true && stored.axes?.tilt?.speed === 2 && stored.axes?.spin?.enabled === false;
    check(fine, `the SpaceMouse settings should be stored, read ${JSON.stringify(stored)}`);
    await preferences.getByRole("table", { name: "SpaceMouse Axes" }).scrollIntoViewIfNeeded();
    await shot("preferences");
    // Each row reads a raw channel of the device: choosing one in use swaps the two rows, Reset Axes restores the defaults.
    const deviceOf = (/** @type {string} */ row) => label(`${row} Device Axis`).inputValue();
    check((await deviceOf("Tilt")) === "3" && (await deviceOf("Spin")) === "4" && (await deviceOf("Roll")) === "5", "the rotation rows should read X, Y and Z rotation by default");
    await label("Tilt Device Axis").selectOption("5");
    check((await deviceOf("Tilt")) === "5" && (await deviceOf("Roll")) === "3", "choosing the channel of another row should swap the two rows");
    await shot("preferences-axes");
    await preferences.getByRole("button", { name: "Reset Axes" }).click();
    check((await deviceOf("Tilt")) === "3" && (await deviceOf("Roll")) === "5", "Reset Axes should restore the default channels");
    await label("Pan/Zoom").check();
    await label("Dominant").uncheck();
    await label("Spin Enabled").check();
    await label("Tilt Speed").fill("4");
    await label("Tilt Reversed").uncheck();
    await preferences.getByRole("radio", { name: "Up/Down", exact: true }).check();
    await preferences.getByLabel("SpaceMouse Sensitivity").selectOption("1");
  } else check((await connect.count()) === 0, "Connect SpaceMouse should be absent without WebHID");
  // No section of the dialog needs a horizontal scrollbar.
  const wide = await preferences.evaluate((dialog) => [dialog, ...dialog.querySelectorAll("div")].some((element) => element.scrollWidth > element.clientWidth + 1 && element.ownerDocument.defaultView?.getComputedStyle(element).overflowX !== "visible"));
  check(!wide, "the Preferences dialog should not scroll horizontally");
  await preferences.locator("div.overflow-y-auto").first().evaluate((body) => (body.scrollTop = 0));
  await shot("preferences-top");
  await preferences.getByRole("button", { name: "Close" }).last().click();

  // Twisting the cap spins the model about the vertical of the screen, about a point inside the block.
  const before = await view();
  await hold(2, [0, -300, 0], 500);
  const spun = await view();
  const marker = page.locator('[data-testid="space-rotation-center"]');
  const drawn = JSON.parse((await page.locator('[data-testid="viewport"]').getAttribute("data-space-marker")) ?? "null");
  check(drawn !== null && (await marker.isVisible()), "the rotation centre should be drawn while the cap moves");
  await shot("rotation-center");
  check(angle(before.orientation, spun.orientation) > 0.3, `twisting the cap should turn the view, it turned ${angle(before.orientation, spun.orientation).toFixed(3)} rad`);
  check(Math.abs(before.half - spun.half) < 1e-6, "twisting the cap should not zoom");
  // A negative raw twist (rotation about y) is counter-clockwise seen from above: the front of the model goes right.
  const front = seen(before.orientation, spun.orientation, [0, 0, 1]);
  check(front[0] > 0.2 && Math.abs(front[1]) < 1e-6, `twisting the cap counter-clockwise should take the front of the model to the right, it is seen at ${front.map((v) => v.toFixed(3))}`);
  const pivot = JSON.parse((await page.locator('[data-testid="viewport"]').getAttribute("data-space-pivot")) ?? "null");
  check(pivot !== null && Math.hypot(pivot[0] - 40, pivot[1] - 30, pivot[2] - 20) <= Math.hypot(40, 30, 20) + 1e-6, `the model should turn about a point inside the block, it turned about ${pivot}`);
  // The view eases out over a few frames once the cap is at rest.
  let stopped = await view();
  let atRest = false;
  for (const deadline = Date.now() + 15000; Date.now() < deadline && !atRest; ) {
    await page.waitForTimeout(250);
    const now = await view();
    atRest = angle(stopped.orientation, now.orientation) < 1e-9;
    stopped = now;
  }
  check(atRest, "the view should stop once the cap is at rest");
  await page.waitForTimeout(700);
  check(!(await marker.isVisible()), "the rotation centre should go out shortly after the cap is at rest");
  await shot("spun");

  // A twist that also pushes the cap a little, as a hand does: the view turns but does not zoom.
  await hold(1, [0, 0, 30, 0, 300, 0], 300);
  const twisted = await view();
  check(angle(stopped.orientation, twisted.orientation) > 0.2, "twisting the cap with a slight push should turn the view");
  check(Math.abs(twisted.half - stopped.half) < 1e-6, `the slight push of a twist should not zoom, the half-height went from ${stopped.half.toFixed(3)} to ${twisted.half.toFixed(3)}`);

  // Pulling the cap towards oneself zooms in; the 12-byte report of recent models carries both vectors.
  await page.waitForTimeout(600);
  await hold(1, [0, 0, -300, 0, 0, 0], 400);
  const zoomed = await view();
  check(zoomed.half < spun.half * 0.8, `pulling the cap should zoom in, the half-height went from ${spun.half.toFixed(1)} to ${zoomed.half.toFixed(1)}`);
  await shot("zoomed-in");
  await page.waitForTimeout(600);
  const still = await view();
  await hold(1, [300, -300, 0, 0, 0, 0], 300);
  const panned = await view();
  check(distance(zoomed.centre, panned.centre) > zoomed.half * 0.1, "pushing the cap sideways and lifting it should pan the view");
  check(angle(still.orientation, panned.orientation) < 1e-9, "panning should not turn the view");
  await shot("panned");

  // Inside the dead zone nothing moves.
  await page.waitForTimeout(600);
  const rested = await view();
  await hold(1, [6, -5, 4, 3, -6, 0], 200);
  check(distance(rested.centre, (await view()).centre) < 1e-9, "a cap barely off centre should not move the view");

  // Rolling the cap right rolls the top of the model right, and tilting its top away tips the top of the model away.
  await page.waitForTimeout(600);
  const level = await view();
  await hold(1, [0, 0, 0, 0, 0, 300], 300);
  await page.waitForTimeout(600);
  const rolled = await view();
  const up = seen(level.orientation, rolled.orientation, [0, 1, 0]);
  check(up[0] > 0.1 && Math.abs(up[2]) < 1e-6, `rolling the cap right should take the top of the model to the right, it is seen at ${up.map((v) => v.toFixed(3))}`);
  await hold(1, [0, 0, 0, -300, 0, 0], 300);
  await page.waitForTimeout(600);
  const tipped = seen(rolled.orientation, (await view()).orientation, [0, 1, 0]);
  check(tipped[2] < -0.1, `tilting the cap away should take the top of the model away, it is seen at ${tipped.map((v) => v.toFixed(3))}`);
  await shot("rolled-tilted");

  // Twisted while pushed sideways, the view carries the rotation centre out of the graphics window:
  // it is then hidden rather than drawn over the menus.
  await page.waitForTimeout(600);
  const viewportEl = page.locator('[data-testid="viewport"]');
  await page.evaluate(() => /** @type {any} */ (window).__monge3dSpaceMouse.report(1, [340, 0, 0, 0, 340, 0]));
  let outside = null;
  for (const deadline = Date.now() + 8000; Date.now() < deadline && !outside; ) {
    await page.waitForTimeout(100);
    const at = JSON.parse((await viewportEl.getAttribute("data-space-marker")) ?? "null");
    if (at && !at.inside) outside = at;
    else if (at) check(await marker.isVisible(), "the rotation centre inside the graphics window should be drawn");
  }
  check(outside !== null, "turning while panning should carry the rotation centre out of the graphics window");
  check(!(await marker.isVisible()), `the rotation centre out of the graphics window, at ${outside?.screen}, should not be drawn`);
  await shot("rotation-center-outside");
  await page.evaluate(() => /** @type {any} */ (window).__monge3dSpaceMouse.report(1, [0, 0, 0, 0, 0, 0]));
  await page.waitForTimeout(600);

  // The right button fits, the left one gives the top view.
  await press(2);
  const fitted = await view();
  check(fitted.half > panned.half * 1.2, `the right button should fit the view, the half-height went from ${panned.half.toFixed(1)} to ${fitted.half.toFixed(1)}`);
  await shot("fitted");
  await press(1);
  const top = await view();
  check(angle(top.orientation, [0, 0, 0, 1]) < 1e-3, `the left button should give the top view, ${angle(top.orientation, [0, 0, 0, 1]).toFixed(3)} rad away`);
  await shot("top");
}
