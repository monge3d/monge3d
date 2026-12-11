// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

import { buildInfo, pageInputs, projectVersion } from "./dev/buildInfo.js";
import { engineBridge } from "./dev/engineBridge.js";
import { helpPages } from "./dev/helpPages.js";
import { journalTypes } from "./dev/journalTypes.js";
import { pagePolicy } from "./dev/pagePolicy.js";
import { pyodideFiles } from "./dev/pyodideFiles.js";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const info = buildInfo();
  return {
    define: {
      __MONGE3D_BUILD__: JSON.stringify(info),
      __MONGE3D_VERSION__: JSON.stringify(info?.version ?? projectVersion()),
    },
    build: { rollupOptions: { input: pageInputs() } },
    plugins: [pagePolicy(), react(), tailwindcss(), helpPages(), journalTypes(), pyodideFiles(), engineBridge(env.ENGINE_BIN ?? "/work/build/dev/engine/monge3d-engine")],
    server: {
      // The container publishes this port on the host loopback only (compose.yaml).
      host: "0.0.0.0",
      port: 5173,
      strictPort: true,
      allowedHosts: (env.UI_ALLOWED_HOSTS ?? "").split(",").filter(Boolean),
    },
    test: {
      include: ["src/**/*.test.ts", "dev/**/*.test.js"],
    },
  };
});
