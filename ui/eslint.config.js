// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "node_modules"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    // Development tooling runs in Node, not in the browser.
    files: ["dev/**/*.js"],
    languageOptions: { globals: { process: "readonly", Buffer: "readonly", TextDecoder: "readonly", console: "readonly", fetch: "readonly", URL: "readonly" } },
  },
  {
    // Scenario callbacks passed to the page are evaluated in the browser.
    files: ["dev/scenarios/**/*.js"],
    languageOptions: { globals: { requestAnimationFrame: "readonly", document: "readonly", window: "readonly", performance: "readonly", DataTransfer: "readonly", atob: "readonly", File: "readonly", DragEvent: "readonly" } },
  },
);
