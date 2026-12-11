// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, frames, more, okAndWait, settled, tab, typePoint } from "./helpers.js";

/**
 * The scene of Studio, Render tab: a block of glossy red plastic (clearcoat) beside a cylinder of
 * clear glass (transmission), lit by the environment over a ground shadow; then the environment
 * as background, a brighter environment, no shadow. Back in Shaded with Edges nothing of the scene
 * remains and its commands are greyed.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function studioscene(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "40");
  await field(page, "Height", "60");
  const create = page.getByRole("dialog");
  await typePoint(page, "Specify Point", ["130", "30", null], create);
  await create.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Cylinder (2)");
  await button(page, "Fit").click();
  await settled(page);

  const attribute = async (/** @type {string} */ name, /** @type {string} */ expected) => {
    await page.waitForFunction(([key, want]) => document.querySelector('[data-testid="viewport"]')?.getAttribute(key) === want, [name, expected], { timeout: 10000 }).catch(() => {});
    const read = await viewport.getAttribute(name);
    check(read === expected, `${name} should be ${expected}, not ${read}`);
  };

  await tab(page, "Render");
  check(await button(page, "Ground Shadow").isDisabled(), "Ground Shadow should be greyed outside Studio");
  await button(page, "Visual Material").click();
  const dialog = page.getByRole("dialog", { name: "Visual Material" });
  const swatches = dialog.getByRole("listbox", { name: "Visual Materials" });
  await swatches.getByRole("option", { name: "Brushed Steel" }).waitFor();
  await navigator.getByText("Block (1)").click();
  await dialog.getByText("Select Body (1)").waitFor();
  await dialog.getByLabel("Category").selectOption("Plastics");
  await swatches.getByRole("option", { name: "Glossy Plastic Red" }).click();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await attribute("data-aspects", "Glossy Plastic Red+0|+0");
  await navigator.getByText("Cylinder (2)").click();
  await dialog.getByText("Select Body (1)").waitFor();
  await dialog.getByLabel("Category").selectOption("Glass");
  await swatches.getByRole("option", { name: "Clear Glass" }).click();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await attribute("data-aspects", "Glossy Plastic Red+0|Clear Glass+0");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });
  // The plain styles keep the standard material: glass as opacity, no clearcoat.
  await attribute("data-physical-materials", "0");

  /**
   * Reads two screenshots in the page: how many pixels of `a` are darker than in `b`, and the mean
   * brightness of `a` in a square around a point.
   * @param {Buffer} a
   * @param {Buffer} b
   * @param {{ x: number; y: number }} at
   */
  const compare = (a, b, at) =>
    page.evaluate(
      async ({ images, at }) => {
        const [first, second] = await Promise.all(
          images.map(async (data) => {
            const image = document.createElement("img");
            image.src = `data:image/png;base64,${data}`;
            await image.decode();
            const canvas = document.createElement("canvas");
            [canvas.width, canvas.height] = [image.width, image.height];
            const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, image.width, image.height);
          }),
        );
        if (!first || !second) return { darker: 0, mean: 0 };
        const sum = (/** @type {ImageData} */ image, /** @type {number} */ k) => image.data[k] + image.data[k + 1] + image.data[k + 2];
        let darker = 0;
        for (let k = 0; k < first.data.length; k += 4) if (sum(first, k) < sum(second, k) - 24) darker++;
        let total = 0;
        let count = 0;
        for (let y = at.y - 8; y <= at.y + 8; y++) for (let x = at.x - 8; x <= at.x + 8; x++, count++) total += sum(first, (y * first.width + x) * 4) / 3;
        return { darker, mean: total / count };
      },
      { images: [a.toString("base64"), b.toString("base64")], at },
    );
  const box = await viewport.boundingBox();
  if (!box) throw new Error("the graphics window is not shown");
  const capture = () => page.screenshot({ clip: box });
  // Inside the window: a corner, and the middle of the glass cylinder (to the right of the block, as Fit frames them).
  const corner = { x: 12, y: 12 };
  const glass = { x: Math.round(box.width * 0.64), y: Math.round(box.height * 0.6) };

  await button(page, "Studio").click();
  await settled(page);
  await attribute("data-render-style", "studio");
  await attribute("data-physical-materials", "2");
  await attribute("data-ground-shadow", "true");
  await attribute("data-studio-scene", "1|shadow|window|room|xy:under");
  check(!(await button(page, "Ground Shadow").isDisabled()), "Ground Shadow should be offered in Studio");
  await shot("studio-shadow");
  await shot("clearcoat-varnish");
  const shadowed = await capture();

  await button(page, "Ground Shadow").click();
  await settled(page);
  await attribute("data-ground-shadow", "false");
  await shot("no-shadow");
  const unshadowed = await capture();
  const shadow = await compare(shadowed, unshadowed, glass);
  check(shadow.darker > 400, `the ground shadow should darken the ground around the part: ${shadow.darker} pixels darker`);
  const back = await compare(unshadowed, shadowed, corner);
  check(back.darker < 50, `turning the shadow off should darken nothing: ${back.darker} pixels darker`);
  await button(page, "Ground Shadow").click();
  await settled(page);

  await button(page, "Environment Background").click();
  await page.getByLabel("Environment Intensity").selectOption("1.5");
  await settled(page);
  await attribute("data-studio-scene", "1.5|shadow|environment|room|xy:under");
  await shot("environment-background");
  const environment = await capture();
  const plain = await compare(shadowed, environment, corner);
  const room = await compare(environment, shadowed, corner);
  check(Math.abs(plain.mean - room.mean) > 20, `the environment should replace the window background: corner brightness ${plain.mean.toFixed(0)} and ${room.mean.toFixed(0)}`);

  // Glass shows what lies behind it, the dark window background, rather than a pale opaque cylinder.
  check(shadow.mean < 170, `the glass cylinder should let the background through: brightness ${shadow.mean.toFixed(0)}`);

  await button(page, "Ground Shadow").click();
  await settled(page);
  await attribute("data-studio-scene", "1.5|none|environment|room|xy:under");

  // The scene is a preference: it survives leaving Studio and coming back.
  await button(page, "Ground Shadow").click();
  await button(page, "Environment Background").click();
  await page.getByLabel("Environment Intensity").selectOption("1");
  await tab(page, "View");
  await button(page, "Shaded with Edges").click();
  await settled(page);
  await attribute("data-physical-materials", "0");
  await tab(page, "Render");
  check(await button(page, "Environment Background").isDisabled(), "Environment Background should be greyed outside Studio");
  await button(page, "Studio").click();
  await settled(page);
  await attribute("data-ground-shadow", "true");
  await attribute("data-studio-scene", "1|shadow|window|room|xy:under");
  await shot("studio-again");

  // A user light kept with the part: a spot over the part, seen as it is edited.
  await button(page, "Lights").click();
  const lights = page.getByRole("dialog", { name: "Lights" });
  await lights.getByLabel("New Light Type").selectOption("spot");
  await lights.getByRole("button", { name: "New", exact: true }).click();
  await lights.getByLabel("Intensity", { exact: true }).fill("1");
  await lights.getByLabel("Cone Angle").fill("30");
  await attribute("data-scene-lights", "spot:observer");
  await shot("lights-dialog");
  await lights.getByRole("button", { name: "OK" }).click();
  await lights.waitFor({ state: "detached" });
  await settled(page);
  await attribute("data-scene-lights", "spot:observer");
  await shot("studio-spot-light");
  await button(page, "Lights").click();
  // The options of the New Light Type list are options too: only those of the list of lights are counted.
  const kept = lights.getByRole("listbox", { name: "Lights" });
  await kept.waitFor();
  check((await kept.getByRole("option").count()) === 1, "the light is kept with the part");
  await lights.getByRole("button", { name: "Delete", exact: true }).click();
  await attribute("data-scene-lights", "");
  await lights.getByRole("button", { name: "Cancel", exact: true }).click();
  await lights.waitFor({ state: "detached" });
  await attribute("data-scene-lights", "spot:observer");
  await button(page, "Lights").click();
  await lights.getByRole("button", { name: "Delete", exact: true }).click();
  await lights.getByRole("button", { name: "OK" }).click();
  await lights.waitFor({ state: "detached" });
  await attribute("data-scene-lights", "");

  // The scene palette: a scene replaces environment, background, intensity and shadow; one changed by hand reads Custom.
  const palette = page.getByRole("combobox", { name: "Scene", exact: true });
  check((await palette.inputValue()) === "Grey Studio", `the default scene is Grey Studio, not ${await palette.inputValue()}`);
  await palette.selectOption("Daylight");
  await settled(page);
  await attribute("data-studio-scene", "1|shadow|environment|sky|xy:under");
  await shot("scene-daylight");
  await palette.selectOption("Softbox");
  await settled(page);
  await attribute("data-studio-scene", "1|shadow|environment|softbox|xy:under");
  await shot("scene-softbox");
  await button(page, "Ground Shadow").click();
  check((await palette.inputValue()) === "", "a scene changed by hand reads Custom");
  await palette.selectOption("Grey Studio");
  await settled(page);
  await attribute("data-studio-scene", "1|shadow|window|room|xy:under");
  await tab(page, "View");
  await button(page, "Shaded with Edges").click();
  await frames(page);
}
