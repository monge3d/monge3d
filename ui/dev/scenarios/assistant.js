// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, settled, tab } from "./helpers.js";

/**
 * The Assistant panel in the installed program, whose shell is stood in for by one that keeps the
 * endpoints in memory and answers completions from a script in the OpenAI format: describe the part,
 * run a journal that adds a block, draw it in iso with its faces labelled, then a reply. Opened
 * from the View tab with no address, the panel offers Settings only; the address of this computer
 * badges the endpoint Local, Test shows its latency and the models listed. A message sent runs the
 * script: the journal's change unfolds, the block is in the Part Navigator, Undo Turn and Edit
 * Block (1) are offered, the turn says which endpoint and model answered, and the view the model
 * received is shown over the window. A second endpoint elsewhere, named Cloud, joins the header's
 * model list; choosing one of its models badges the panel External and keeps the conversation.
 * Undo Turn then removes the block. A third endpoint with a very long name lists models by file
 * path: they are shown by their last segment, the full path is in the tooltip, and neither the
 * header nor the settings are widened or covered by them.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assistant(page, shot) {
  await page.addInitScript(() => {
    const LONG_MODEL = "/usr/share/llama.cpp/models/ornith-ai_Ornith-1.5-35B-A3B-GGUF/Ornith-1.5-35B-Q4_K_M.gguf";
    const folders = { work: "/work", search: [], subfolders: [] };
    /** @type {{ profiles: { id: string, name: string, format: string, address: string, model: string, keySet: boolean }[], active: string, model: string, maxToolCalls: number }} */
    const state = { profiles: [], active: "", model: "", maxToolCalls: 20 };
    const shown = () => ({ ...state, profiles: state.profiles.map((each) => ({ ...each })), model: state.model || (state.profiles.find((each) => each.id === state.active)?.model ?? "") });
    const addressOf = (/** @type {string} */ id) => state.profiles.find((each) => each.id === (id || state.active))?.address ?? "";
    /** @param {string} name @param {Record<string, unknown>} args */
    const toolCall = (name, args) => ({ choices: [{ finish_reason: "tool_calls", message: { content: "", tool_calls: [{ id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });
    const script = [
      toolCall("describe_part", {}),
      toolCall("run_journal", { code: 'await part.addFeature("block", { dx: 40, dy: 30, dz: 20 });' }),
      toolCall("render_view", { view: "iso", labels: true }),
      { choices: [{ finish_reason: "stop", message: { content: "Block 40 x 30 x 20 added at the origin." } }] },
    ];
    const saveAs = [
      toolCall("run_journal", { code: 'print(JSON.stringify(await part.saveAs("bracket-v2")));' }),
      { choices: [{ finish_reason: "stop", message: { content: "Not saved: you said no." } }] },
    ];
    const BUILD = [
      "const assembly = await part.currentPart();",
      'await part.newPart("plate");',
      "await part.addFeature(\"block\", { dx: 60, dy: 40, dz: 10 });",
      'await part.newPart("post");',
      "await part.addFeature(\"cylinder\", { diameter: 12, height: 40 });",
      "await part.usePart(assembly);",
      'await part.addComponent("plate", "base");',
      'await part.addComponent("post", "post", { origin: [30, 20, 10] });',
    ].join("\n");
    const assemble = [toolCall("run_journal", { code: BUILD }), { choices: [{ finish_reason: "stop", message: { content: "Assembly built: base and post." } }] }];
    const look = [toolCall("render_view", { view: "iso", labels: true }), { choices: [{ finish_reason: "stop", message: { content: "The post stands on the base." } }] }];
    Object.assign(window, {
      monge3dDesktop: {
        platform: "linux",
        openFile: async () => null,
        saveFile: async () => null,
        folders: async () => folders,
        chooseWorkFolder: async () => folders,
        addSearchFolder: async () => folders,
        removeSearchFolder: async () => folders,
        readPart: async () => null,
        findParts: async () => ({}),
        pickPart: async () => null,
        openPart: async () => null,
        adoptOpenedFolder: async () => folders,
        writeParts: async (/** @type {{ path: string }[]} */ files) => ({ written: files.map((each) => each.path) }),
        llm: {
          settings: async () => shown(),
          setSettings: async (/** @type {Record<string, unknown>} */ patch) => {
            if (patch.active !== undefined && patch.active !== state.active) state.model = "";
            Object.assign(state, patch);
            return shown();
          },
          setProfile: async (/** @type {string | null} */ id, /** @type {Record<string, unknown>} */ patch) => {
            const { key, ...rest } = patch;
            let profile = state.profiles.find((each) => each.id === id);
            if (!profile) {
              profile = { id: `p${state.profiles.length + 1}`, name: "", format: "openai", address: "", model: "", keySet: false };
              state.profiles.push(profile);
              state.active ||= profile.id;
            }
            if (typeof rest.address === "string") rest.address = rest.address.replace(/\/+$/, "").replace(/\/v1$/, "");
            Object.assign(profile, rest);
            if (typeof key === "string") profile.keySet = key !== "";
            if (profile.id === state.active && rest.model !== undefined) state.model = "";
            return shown();
          },
          deleteProfile: async (/** @type {string} */ id) => {
            state.profiles = state.profiles.filter((each) => each.id !== id);
            if (state.active === id) [state.active, state.model] = [state.profiles[0]?.id ?? "", ""];
            return shown();
          },
          test: async (/** @type {string} */ id) => (addressOf(id) ? { ok: true, latency: 412 } : { ok: false, error: "no address" }),
          listModels: async (/** @type {string} */ id) => {
            const address = addressOf(id);
            if (!address) return { ok: false, error: "no address" };
            if (address.includes("192.168.7.20")) return { ok: true, models: [LONG_MODEL, "/usr/share/llama.cpp/models/small/Tiny-1B-Q8_0.gguf"] };
            return { ok: true, models: address.includes("127.0.0.1") ? ["qwen3-coder", "llama3.3"] : ["claude-sonnet", "claude-haiku"] };
          },
          complete: async (/** @type {string} */ _id, /** @type {{ messages: { role: string, content?: unknown }[] }} */ body) => {
            for (const each of body.messages)
              for (const part of Array.isArray(each.content) ? each.content : []) if (part?.type === "image_url") Object.assign(window, { __renderedView: part.image_url.url });
            const user = body.messages.map((each) => each.role === "user" && typeof each.content === "string").lastIndexOf(true);
            const answered = body.messages.slice(user + 1).filter((each) => each.role === "assistant").length;
            const asked = JSON.stringify(body.messages[user]?.content ?? "");
            const turn = asked.includes("Save as bracket-v2") ? saveAs : asked.includes("Build the assembly") ? assemble : asked.includes("Show the assembly") ? look : script;
            return { ok: true, body: turn[Math.min(answered, turn.length - 1)] };
          },
          cancel: async () => {},
        },
      },
    });
  });
  await page.reload();
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "View");
  await button(page, "Assistant").click();
  const panel = page.getByRole("complementary", { name: "Assistant" });
  await panel.getByRole("button", { name: "Settings", exact: true }).waitFor();
  check((await panel.getByLabel("Message").count()) === 0, "the panel without an address should offer Settings only");
  await shot("empty-panel");

  await panel.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Assistant Settings" });
  await dialog.getByRole("button", { name: "New Endpoint" }).click();
  await dialog.getByRole("option").first().waitFor();
  await dialog.getByLabel("Address").fill("http://127.0.0.1:11434/v1");
  await dialog.locator('[data-endpoint="local"]').waitFor();
  check((await dialog.getByText("Run Without Preview").count()) === 0, "Run Without Preview was removed");
  check((await dialog.getByText("Send Views as Images").count()) === 1, "Send Views as Images should be offered with render_view");
  await button(dialog, "Test").click();
  await dialog.getByLabel("Test Result").getByText("412 ms").waitFor();
  await dialog.locator("select[aria-label='Model']").selectOption("qwen3-coder");
  await shot("settings");
  await button(dialog, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await panel.locator('[data-endpoint="local"]').getByText("qwen3-coder").waitFor();

  const message = panel.getByLabel("Message");
  await message.fill("Add a block of 40 by 30 by 20");
  await message.press("Shift+Enter");
  check((await message.inputValue()).endsWith("\n"), "Shift+Enter should break the line");
  await message.press("Enter");
  await panel.getByRole("button", { name: "Undo Turn" }).waitFor();
  await navigator.getByText("Block (1)", { exact: true }).waitFor();
  check((await panel.locator('[data-call][data-mark="done"]').count()) === 3, "the three tool calls should be marked done");
  await panel.getByRole("button", { name: /^run_journal/ }).click();
  await panel.getByLabel("Change").getByText(/^\+ feature: 1 block/).waitFor();
  await panel.getByRole("button", { name: "Edit Block (1)" }).waitFor();
  await panel.getByText("Block 40 x 30 x 20 added at the origin.").waitFor();
  await settled(page);
  await shot("turn");

  const view = await page.evaluate(() => /** @type {{ __renderedView?: string }} */ (/** @type {unknown} */ (window)).__renderedView ?? "");
  check(view.startsWith("data:image/png;base64,"), "render_view should have sent a PNG to the model");
  await page.evaluate((url) => {
    const picture = document.createElement("img");
    picture.src = url;
    picture.id = "rendered-view";
    picture.style.cssText = "position:fixed;left:8px;top:8px;z-index:99999;border:1px solid #888;background:#fff";
    document.body.append(picture);
  }, view);
  await page.locator("#rendered-view").waitFor();
  await shot("render-view");
  await page.evaluate(() => document.getElementById("rendered-view")?.remove());

  check((await panel.getByLabel("Answered By").first().textContent()) === "127.0.0.1 · qwen3-coder", "the turn should say which endpoint and model answered it");

  await panel.getByRole("button", { name: "Assistant Settings" }).click();
  await dialog.getByRole("button", { name: "New Endpoint" }).click();
  await dialog.getByRole("option").nth(1).waitFor();
  await dialog.getByLabel("Name").fill("Cloud");
  await dialog.getByLabel("Address").fill("https://api.example.com/v1");
  await dialog.locator('[data-endpoint="external"]').waitFor();
  await dialog.getByRole("option", { name: "Cloud" }).waitFor();
  await button(dialog, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await panel.locator('[data-endpoint="local"]').getByText("qwen3-coder").waitFor();

  await panel.getByRole("button", { name: "Model", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Models" });
  await menu.getByRole("group", { name: "Cloud" }).getByRole("menuitemradio", { name: "claude-sonnet" }).waitFor();
  await menu.getByRole("group", { name: "127.0.0.1" }).getByRole("menuitemradio", { name: "llama3.3" }).waitFor();
  check((await menu.getByRole("menuitemradio", { name: "qwen3-coder", checked: true }).count()) === 1, "the model in use should be checked");
  await shot("model-switch");
  await menu.getByRole("menuitemradio", { name: "claude-sonnet" }).click();
  await menu.waitFor({ state: "detached" });
  await panel.locator('[data-endpoint="external"]').getByText("claude-sonnet").waitFor();
  check((await panel.getByLabel("Conversation").locator("[data-turn]").count()) === 1, "switching the model should keep the conversation");
  await shot("external-badge");

  const LONG_MODEL = "/usr/share/llama.cpp/models/ornith-ai_Ornith-1.5-35B-A3B-GGUF/Ornith-1.5-35B-Q4_K_M.gguf";
  await panel.getByRole("button", { name: "Assistant Settings" }).click();
  await dialog.getByRole("button", { name: "New Endpoint" }).click();
  await dialog.getByRole("option").nth(2).waitFor();
  await dialog.getByLabel("Name").fill("Workshop server with a remarkably long profile name for the llama.cpp gateway");
  await dialog.getByLabel("Address").fill("http://192.168.7.20:8080/v1/with/a/very/long/path/that/goes/on/and/on/forever");
  const field = dialog.locator("[aria-label='Model']");
  check((await field.evaluate((element) => element.tagName)) === "INPUT", "a profile whose models are not listed yet should offer a text field for its model");
  await button(dialog, "Test").click();
  await dialog.locator("select[aria-label='Model']").waitFor();
  await dialog.locator("select[aria-label='Model']").selectOption(LONG_MODEL);
  /** @param {import("playwright").Locator} where @param {string} what */
  const reachable = async (where, what) => {
    const box = await where.boundingBox();
    const inside = await panel.boundingBox();
    check(box !== null && inside !== null && box.x >= inside.x - 0.5 && box.x + box.width <= inside.x + inside.width + 0.5, `${what} should be inside the panel`);
    if (box) {
      const top = await where.evaluate((element, at) => {
        const found = document.elementFromPoint(at.x, at.y);
        return found === element || element.contains(found);
      }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
      check(top, `${what} should not be covered`);
    }
  };
  const panelBox = await panel.boundingBox();
  const dialogBox = await dialog.boundingBox();
  check(panelBox !== null && dialogBox !== null && (await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)), "the settings should not overflow sideways");
  const select = dialog.locator("select[aria-label='Model']");
  const selectBox = await select.boundingBox();
  check(selectBox !== null && dialogBox !== null && selectBox.x + selectBox.width <= dialogBox.x + dialogBox.width, "the model field should stay inside the settings");
  check((await select.getAttribute("title")) === LONG_MODEL, "the model field should carry the full id in its tooltip");
  check((await select.locator("option:checked").textContent()) === "Ornith-1.5-35B-Q4_K_M", "the model should be shown by its last segment");
  await dialog.getByRole("option").nth(2).hover();
  for (const name of ["New Endpoint", "Delete Endpoint", "Test"]) {
    const where = dialog.getByRole("button", { name, exact: true });
    const box = await where.boundingBox();
    check(box !== null && dialogBox !== null && box.x + box.width <= dialogBox.x + dialogBox.width, `${name} should be inside the settings`);
    check(await where.evaluate((element) => { const r = element.getBoundingClientRect(); const found = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return found === element || element.contains(found); }), `${name} should not be covered`);
  }
  await shot("settings-long-model");
  await button(dialog, "OK").click();
  await dialog.waitFor({ state: "detached" });

  await panel.getByRole("button", { name: "Model", exact: true }).click();
  await menu.getByRole("group").nth(2).getByRole("menuitemradio", { name: "Ornith-1.5-35B-Q4_K_M" }).click();
  await menu.waitFor({ state: "detached" });
  await panel.locator('[data-endpoint="local"], [data-endpoint="external"]').getByText(/Ornith-1\.5-35B-Q4_K_M$/).waitFor();
  await panel.getByRole("button", { name: "Model", exact: true }).click();
  await menu.waitFor();
  await reachable(panel.getByRole("button", { name: "Model", exact: true }), "the model button");
  await reachable(panel.getByRole("button", { name: "Assistant Settings" }), "the settings button");
  await reachable(panel.getByRole("button", { name: "New Conversation" }), "the new conversation button");
  await reachable(panel.getByRole("button", { name: "Close Assistant" }), "the close button");
  const open = await menu.boundingBox();
  const side = await panel.boundingBox();
  check(open !== null && side !== null && open.x >= 0 && open.x + open.width <= side.x + side.width + 0.5, "the model menu should stay on screen");
  check((await menu.getByRole("menuitemradio", { name: "Ornith-1.5-35B-Q4_K_M" }).getAttribute("title")) === LONG_MODEL, "a menu entry should carry the full id in its tooltip");
  await shot("model-switch-long");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  check((await panel.getByLabel("Answered By").first().textContent()) === "127.0.0.1 · qwen3-coder", "the turn keeps its own answer");

  await panel.getByRole("button", { name: "Undo Turn" }).click();
  await navigator.getByText("The part is empty").waitFor();
  check((await panel.getByRole("button", { name: "Undo Turn" }).count()) === 0, "a turn undone is not offered again");

  // Save As asked by the model waits for the user's answer; No goes back to the model in words.
  await message.fill("Save as bracket-v2");
  await message.press("Enter");
  const confirm = page.getByRole("alertdialog", { name: "Save As" });
  await confirm.getByText("Save as bracket-v2.mprt (Monge3D part)?").waitFor();
  await settled(page);
  await shot("file-confirm");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await panel.getByText("Not saved: you said no.").waitFor();
  await confirm.waitFor({ state: "detached" });
  await settled(page);
  await shot("file-declined");

  // An assembly built by a journal, its two components coloured, then drawn for the model whole, its components labelled.
  await message.fill("Build the assembly");
  await message.press("Enter");
  await panel.getByText("Assembly built: base and post.").waitFor();
  const components = page.getByRole("tree", { name: "Components" }).locator("li[data-component-id]");
  if (!(await components.first().isVisible())) await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 2);
  const display = page.getByRole("dialog", { name: "Edit Object Display" });
  for (const [row, colour] of [[0, "#2f6fd6"], [1, "#d62020"]]) {
    await components.nth(/** @type {number} */ (row)).click();
    await page.keyboard.press("Control+j");
    await display.getByText("Select Objects (1)").waitFor();
    await display.getByLabel("Color Hex").fill(/** @type {string} */ (colour));
    await display.getByLabel("Color Hex").press("Enter");
    await settled(page);
    await display.getByRole("button", { name: "Close", exact: true }).last().click();
    await display.waitFor({ state: "detached" });
  }
  await message.fill("Show the assembly");
  await message.press("Enter");
  await panel.getByText("The post stands on the base.").waitFor();
  const drawn = await page.evaluate(() => /** @type {{ __renderedView?: string }} */ (/** @type {unknown} */ (window)).__renderedView ?? "");
  check(drawn.startsWith("data:image/png;base64,") && drawn !== view, "render_view should have sent a new PNG of the assembly");
  await page.evaluate((url) => {
    const picture = document.createElement("img");
    picture.src = url;
    picture.id = "rendered-assembly";
    picture.style.cssText = "position:fixed;left:8px;top:8px;z-index:99999;border:1px solid #888;background:#fff";
    document.body.append(picture);
  }, drawn);
  await page.locator("#rendered-assembly").waitFor();
  await shot("render-assembly");
  await page.evaluate(() => document.getElementById("rendered-assembly")?.remove());
}
