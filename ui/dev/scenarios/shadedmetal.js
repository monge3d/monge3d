// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, frames, more, okAndWait, orient, screenOf, settled, tab } from "./helpers.js";

/**
 * A metal's visual material read in the shaded styles, where no environment is reflected: Polished Steel
 * reads grey, Copper keeps its colour; Studio keeps their reflection.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function shadedmetal(page, shot) {
  await page.setViewportSize({ width: 1200, height: 800 });
  const viewport = page.locator('[data-testid="viewport"]');
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);

  const box = await viewport.boundingBox();
  if (!box) throw new Error("the graphics window is not shown");
  /** The mean colour of a square of 17 pixels around each point, in the window as drawn. */
  const colours = async (/** @type {{ x: number; y: number }[]} */ points) => {
    await frames(page);
    const image = await page.screenshot({ clip: box });
    return page.evaluate(
      async ({ data, points }) => {
        const picture = document.createElement("img");
        picture.src = `data:image/png;base64,${data}`;
        await picture.decode();
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [picture.width, picture.height];
        const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
        context.drawImage(picture, 0, 0);
        const pixels = context.getImageData(0, 0, picture.width, picture.height).data;
        return points.map(({ x, y }) => {
          const total = [0, 0, 0];
          let count = 0;
          for (let v = y - 8; v <= y + 8; v++)
            for (let u = x - 8; u <= x + 8; u++, count++) for (let c = 0; c < 3; c++) total[c] += pixels[(v * picture.width + u) * 4 + c];
          return total.map((sum) => sum / count);
        });
      },
      { data: image.toString("base64"), points },
    );
  };
  const inWindow = async (/** @type {[number, number, number]} */ at) => {
    const point = await screenOf(page, at);
    return { x: Math.round(point.x - box.x), y: Math.round(point.y - box.y) };
  };
  const faces = [await inWindow([40, 30, 40]), await inWindow([40, 0, 20]), await inWindow([80, 30, 20])];
  const plate = await screenOf(page, [40, 30, 40]);

  const give = async (/** @type {string} */ name) => {
    await tab(page, "Render");
    await button(page, "Visual Material").click();
    const dialog = page.getByRole("dialog", { name: "Visual Material" });
    await dialog.waitFor();
    await clickAt(page, plate.x, plate.y);
    await dialog.getByLabel("Category").selectOption("Metals");
    await dialog.getByRole("listbox", { name: "Visual Materials" }).getByRole("option", { name, exact: true }).click();
    await dialog.getByRole("button", { name: "OK", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await page.waitForFunction((want) => (document.querySelector('[data-testid="viewport"]')?.getAttribute("data-aspects") ?? "").startsWith(`${want}+`), name, { timeout: 30000 });
    await page.keyboard.press("Escape");
    await settled(page);
  };

  await give("Polished Steel");
  check((await viewport.getAttribute("data-render-style")) === "shadedEdges", "the part is read in Shaded with Edges");
  const steel = await colours(faces);
  await shot("polished-steel-shaded");
  console.log(`polished steel, shaded: ${JSON.stringify(steel.map((rgb) => rgb.map(Math.round)))}`);
  for (const [face, rgb] of steel.entries()) {
    const mean = (rgb[0] + rgb[1] + rgb[2]) / 3;
    check(mean > 80, `face ${face} of polished steel should read grey, not black: brightness ${mean.toFixed(0)}`);
    check(Math.max(...rgb) - Math.min(...rgb) < 25, `face ${face} of polished steel should read grey: ${rgb.map(Math.round).join(", ")}`);
  }
  const lit = steel.map((rgb) => (rgb[0] + rgb[1] + rgb[2]) / 3);
  check(Math.max(...lit) - Math.min(...lit) > 8, `the faces of the steel should be told apart by their light: ${lit.map(Math.round).join(", ")}`);

  await give("Copper");
  const copper = await colours(faces);
  await shot("copper-shaded");
  console.log(`copper, shaded: ${JSON.stringify(copper.map((rgb) => rgb.map(Math.round)))}`);
  for (const [face, rgb] of copper.entries()) check(rgb[0] > 80 && rgb[0] > rgb[2] + 25, `face ${face} of copper should keep its colour: ${rgb.map(Math.round).join(", ")}`);

  await button(page, "Studio").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-render-style") === "studio");
  await settled(page);
  await shot("copper-studio");
}
