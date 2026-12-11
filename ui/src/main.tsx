// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// First: the storage of the working name is copied before any module reads it.
import "./app/formerStorage";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import { desktop } from "./desktop";
import "./index.css";
import { beginStartup } from "./splash/startup";

const report = desktop?.probeResult;
const probe = new URLSearchParams(location.search);
if (report && probe.get("probe") === "raytrace") {
  void import("./render/probe").then(({ probeRayTrace }) => probeRayTrace()).then(report, (error: unknown) => report({ error: String(error) }));
} else if (report && probe.get("probe") === "restore") {
  void import("./render/restoreProbe").then(({ probeRestore }) => probeRestore(probe.get("redraw") === "on"));
} else {
  beginStartup();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
