// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, expectVolume, field, more, okAndWait, pick, settled, tab } from "./helpers.js";

/**
 * Journal: a block and an edge blend recorded, both undone, the journal run to build them again as
 * one step of Undo; a journal typed with completion, statements of the console, a journal stepped
 * to a breakpoint, into an async function and out, into a plain function on shared memory; then a
 * journal that reaches for the network, one that probes every way out of its worker, one that hides
 * an import, one that breaks out of its function and one that loops are refused, and the page's
 * policy refuses a remote request; then a Python journal, its console, a Python journal stepped,
 * one that imports numpy, and Python journals that look for a way out.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function journal(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const blended = 192000 - (1 - Math.PI / 4) * 100 * 40;
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "Tools");
  await button(page, "Record").click();
  await expectStatus(page, "Recording journal");
  await tab(page, "Home");
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await button(page, "Edge Blend").click();
  await page.getByLabel("Curve Rule").selectOption("single");
  await pick(page, /^edge:edge\(box:1:(xmax\|box:1:ymin|ymin\|box:1:xmax)\)/, 8);
  await field(page, "Radius 1", "10");
  await okAndWait(page, "Edge Blend (2)");
  await expectVolume(page, blended, 0.05);

  await tab(page, "Tools");
  await button(page, "Stop Recording").click();
  const editor = page.getByRole("dialog", { name: "Journal Editor" });
  const source = editor.getByLabel("Journal", { exact: true });
  await editor.waitFor();
  const recorded = await source.inputValue();
  check(recorded.split("\n").filter(Boolean).length === 2, `the journal has ${recorded.split("\n").filter(Boolean).length} lines, not one per command`);
  check(recorded.startsWith('await part.addFeature("block", ') && recorded.includes('await part.addFeature("edgeBlend", '), "the journal does not hold the block and the blend");
  await shot("recorded");

  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await navigator.getByText("The part is empty").waitFor();
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await expectStatus(page, "Journal ran");
  await navigator.getByText("Edge Blend (2)", { exact: true }).waitFor();
  await expectVolume(page, blended, 0.05);
  await settled(page);
  await shot("replayed");
  await button(page, "Undo").click();
  await navigator.getByText("The part is empty").waitFor();

  // Completion from the API's declarations: a method, a feature type, the keys of its parameters.
  const completions = editor.getByRole("listbox", { name: "Completions" });
  await source.fill("");
  await source.pressSequentially("await part.add");
  const addFeature = completions.getByRole("option", { name: "addFeature", exact: true });
  await addFeature.waitFor();
  for (let step = 0; step < 20 && (await addFeature.getAttribute("aria-selected")) !== "true"; step++) await source.press("ArrowDown");
  check((await addFeature.getAttribute("aria-selected")) === "true", "ArrowDown should reach addFeature");
  await source.press("Enter");
  await source.pressSequentially('("blo');
  await completions.getByRole("option", { name: "block", exact: true }).waitFor();
  await source.press("Enter");
  await source.pressSequentially('", { d');
  await completions.getByRole("option", { name: "dz", exact: true }).waitFor();
  await shot("completion");
  await source.press("Enter");
  await editor.getByRole("tooltip", { name: "Signature" }).waitFor();
  await source.pressSequentially('"80", dy: "60", dz: "40" });');
  const typed = await source.inputValue();
  check(typed === 'await part.addFeature("block", { dx: "80", dy: "60", dz: "40" });', `the completed journal is ${typed}`);
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await expectStatus(page, "Journal ran");
  await expectVolume(page, 192000, 0.05);
  await button(page, "Undo").click();
  await navigator.getByText("The part is empty").waitFor();

  // The console: each statement one step of Undo, its variables kept for the next, its value printed.
  const prompt = editor.getByLabel("Console");
  await prompt.fill('const id = await part.addFeature("block", { dx: "80", dy: "60", dz: "40" })');
  await prompt.press("Enter");
  await navigator.getByText(/^Block \(\d+\)$/).waitFor();
  const asked = "(await part.features()).find((each) => each.id === id).type";
  await prompt.fill(asked);
  await prompt.press("Enter");
  await editor.getByLabel("Output").getByText(/\sblock$/).waitFor();
  await shot("console");
  await button(page, "Undo").click();
  await navigator.getByText("The part is empty").waitFor();
  await prompt.press("ArrowUp");
  check((await prompt.inputValue()) === asked, "the console does not recall its last statement");
  await prompt.fill("");

  // Step by step: the line paused at highlighted, the variables shown, a breakpoint from the gutter.
  await source.fill("let a = 1;\nlet b = a + 1;\nprint(b);");
  const colours = editor.locator("[data-colours]");
  check((await colours.locator('[data-kind="keyword"]').allInnerTexts()).join(" ") === "let let", "the journal's keywords are not coloured");
  check((await colours.locator('[data-kind="number"]').allInnerTexts()).join(" ") === "1 1", "the journal's numbers are not coloured");
  await editor.getByRole("button", { name: "Step Into", exact: true }).click();
  await expectStatus(page, "Journal paused at line 1");
  await editor.getByRole("button", { name: "Step Into", exact: true }).click();
  await expectStatus(page, "Journal paused at line 2");
  await editor.getByRole("button", { name: "Line 3", exact: true }).click();
  await editor.getByRole("button", { name: "Continue", exact: true }).click();
  await expectStatus(page, "Journal paused at line 3");
  await editor.getByLabel("Variables").getByText("b", { exact: true }).waitFor();
  await editor.getByLabel("Current Line").waitFor();
  await shot("stepping");
  await editor.getByRole("button", { name: "Continue", exact: true }).click();
  await expectStatus(page, "Journal ran");
  check((await editor.getByLabel("Output").innerText()).trim() === "2", "the stepped journal did not print 2");
  await editor.getByRole("button", { name: "Line 3", exact: true }).click();

  // Into an async function and out of it again.
  await source.fill("async function twice(n) {\n  const m = n * 2;\n  return m;\n}\nconst a = await twice(2);\nprint(a);");
  await editor.getByRole("button", { name: "Step Into", exact: true }).click();
  await expectStatus(page, "Journal paused at line 5");
  await editor.getByRole("button", { name: "Step Into", exact: true }).click();
  await expectStatus(page, "Journal paused at line 2");
  await editor.getByLabel("Variables").getByText("n", { exact: true }).waitFor();
  await shot("step-into");
  await editor.getByRole("button", { name: "Step Out", exact: true }).click();
  await expectStatus(page, "Journal paused at line 6");
  await editor.getByRole("button", { name: "Continue", exact: true }).click();
  await expectStatus(page, "Journal ran");
  check((await editor.getByLabel("Output").innerText()).trim() === "4", "the journal stepped into its function did not print 4");

  // Into a function that is not async: the step holds the worker's thread on shared memory, which the
  // page has only when served cross-origin isolated.
  check(await page.evaluate(() => globalThis.crossOriginIsolated === true), "the page is not cross-origin isolated");
  await source.fill("// plain\nfunction add(a, b) {\n  const s = a + b;\n  return s;\n}\nconst r = add(1, 2);\nprint(r, 'sum');");
  check((await colours.locator('[data-kind="comment"]').allInnerTexts()).join(" ") === "// plain" && (await colours.locator('[data-kind="string"]').allInnerTexts()).join(" ") === "'sum'", "the journal's comments and strings are not coloured");
  await editor.getByRole("button", { name: "Step Into", exact: true }).click();
  await expectStatus(page, "Journal paused at line 6");
  await editor.getByRole("button", { name: "Step Into", exact: true }).click();
  await expectStatus(page, "Journal paused at line 3");
  await editor.getByLabel("Variables").getByText("b", { exact: true }).waitFor();
  await shot("step-into-plain");
  await editor.getByRole("button", { name: "Step Out", exact: true }).click();
  await expectStatus(page, "Journal paused at line 7");
  await editor.getByRole("button", { name: "Continue", exact: true }).click();
  await expectStatus(page, "Journal ran");
  check((await editor.getByLabel("Output").innerText()).trim() === "3 sum", "the journal stepped into its plain function did not print 3");

  await source.fill("print('start');\nawait fetch('/engine');");
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await expectStatus(page, /^Journal failed at line 2: (TypeError: fetch is not a function|ReferenceError: fetch is not defined)$/);
  await editor.getByLabel("Output").getByText("start").waitFor();
  await shot("refused");

  // In the browser's own worker: every way out is closed, and a dynamic import behind an HTML-like comment is refused.
  const ways = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches", "Worker", "SharedWorker", "BroadcastChannel", "navigator", "location", "postMessage", "eval", "Function", "Request", "FontFace", "fonts", "Notification", "WebTransport"];
  await source.fill(`const ways = ${JSON.stringify(ways)};
const open = ways.filter((name) => typeof self[name] !== "undefined");
for (const made of [() => {}, async () => {}, function* () {}, async function* () {}]) if (made.constructor !== undefined) open.push("constructor");
if (self.constructor.prototype.postMessage !== undefined) open.push("prototype postMessage");
try { setTimeout("1", 0); open.push("string timer"); } catch {}
print(open.length === 0 ? "closed" : "open: " + open.join(" "));`);
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await expectStatus(page, "Journal ran");
  const probed = (await editor.getByLabel("Output").innerText()).trim();
  check(probed === "closed", `the sandbox is ${probed}`);
  await source.fill("print(1);\nawait import <!-- x\n('/x.js');");
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await expectStatus(page, "Journal failed at line 2: import is not available in a journal");
  await source.fill("print(1);\n};\nprint(2);\nif (0) {");
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await expectStatus(page, /^Journal failed at line 2: SyntaxError: /);
  check((await editor.getByLabel("Output").innerText()).trim().startsWith("Journal failed"), "a journal that breaks out of its function ran");
  await shot("breakout");

  // The page's own policy refuses remote code and requests, a second wall behind the worker's. A
  // request actually refused would log a console error, which fails the bench.
  const policy = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? null);
  check(typeof policy === "string" && /(^|; )connect-src 'self'(;|$)/.test(policy) && /(^|; )script-src 'self'[^;]*(;|$)/.test(policy) && !/https?:|\*/.test(policy), `the page's policy is ${policy}`);

  await source.fill("for (;;) {}");
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await editor.getByRole("button", { name: "Stop", exact: true }).click();
  await expectStatus(page, "Journal stopped");

  // Python: the same API in the same closed worker, its interpreter loaded from the page on the first run.
  await editor.getByLabel("Language").selectOption("python");
  check(await editor.getByRole("button", { name: "Step Into" }).isVisible(), "a Python journal offers no stepping");
  await source.fill('n = await part.addFeature("block", {"dx": "80", "dy": "60", "dz": "40"})\nprint(len(await part.features()), round((await part.measureBody())["volume"]))');
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByLabel("Status", { exact: true }).getByText("Journal ran").waitFor({ timeout: 120000 });
  await navigator.getByText(/^Block \(\d+\)$/).waitFor();
  await expectVolume(page, 192000);
  check((await editor.getByLabel("Output").innerText()).trim() === "1 192000", "the Python journal did not print its feature and volume");
  await prompt.fill("x = 6 * 7");
  await prompt.press("Enter");
  await prompt.fill("x");
  await prompt.press("Enter");
  await editor.getByLabel("Output").getByText(/^42$/m).waitFor();
  await shot("python");
  await button(page, "Undo").click();
  await navigator.getByText("The part is empty").waitFor();

  await source.fill("async def twice(n):\n    m = n * 2\n    return m\n\nx = await twice(3)\nprint(x)  # six");
  check((await colours.locator('[data-kind="keyword"]').allInnerTexts()).join(" ") === "async def return await" && (await colours.locator('[data-kind="comment"]').allInnerTexts()).join(" ") === "# six", "the Python journal is not coloured");
  await editor.getByRole("button", { name: "Step Into", exact: true }).click();
  await page.getByLabel("Status", { exact: true }).getByText("Journal paused at line 1").waitFor({ timeout: 120000 });
  await editor.getByRole("button", { name: "Line 6", exact: true }).click();
  await editor.getByRole("button", { name: "Step Into", exact: true }).click();
  await expectStatus(page, "Journal paused at line 5");
  await editor.getByRole("button", { name: "Step Into", exact: true }).click();
  await expectStatus(page, "Journal paused at line 2");
  await editor.getByLabel("Variables").getByText("n", { exact: true }).waitFor();
  await shot("python-stepping");
  await editor.getByRole("button", { name: "Continue", exact: true }).click();
  await expectStatus(page, "Journal paused at line 6");
  await editor.getByLabel("Variables").getByText("x", { exact: true }).waitFor();
  await editor.getByRole("button", { name: "Continue", exact: true }).click();
  await expectStatus(page, "Journal ran");
  check((await editor.getByLabel("Output").innerText()).trim() === "6", "the stepped Python journal did not print 6");
  await editor.getByRole("button", { name: "Line 6", exact: true }).click();

  // numpy, shipped beside the interpreter and sent to the worker on its import.
  await source.fill("import numpy as np\nprint(int(np.arange(5).sum()), np.linalg.det(np.eye(3)))");
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByLabel("Status", { exact: true }).getByText("Journal ran").waitFor({ timeout: 120000 });
  check((await editor.getByLabel("Output").innerText()).trim() === "10 1.0", "numpy did not compute in a Python journal");
  await shot("python-numpy");
  await source.fill(`import js\nprint([hasattr(js, name) for name in ("fetch", "eval", "postMessage", "importScripts", "location")])\nfrom pyodide.http import pyfetch\nawait pyfetch("/engine")`);
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await expectStatus(page, /^Journal failed at line 4: NameError: /);
  check((await editor.getByLabel("Output").innerText()).includes("[False, False, False, False, False]"), "a Python journal sees the worker's scope");
  await source.fill("import pyodide.code\npyodide.code.run_js('1')");
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await expectStatus(page, /^Journal failed at line 2: ImportError: /);
  await shot("python-refused");
  await source.fill("while True:\n    pass");
  await editor.getByRole("button", { name: "Run", exact: true }).click();
  await editor.getByRole("button", { name: "Stop", exact: true }).click();
  await expectStatus(page, "Journal stopped");
}
