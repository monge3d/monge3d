// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The bridge of the page of `--mcp` (`ui/src/mcp/main.ts`): it names no file, the shell reads the
// parts of its own command line and writes a part back to its own file only.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("monge3dMcp", {
  parts: () => ipcRenderer.invoke("monge3d-mcp:parts"),
  save: (index, content) => ipcRenderer.invoke("monge3d-mcp:save", index, content),
  fail: (message) => ipcRenderer.send("monge3d-mcp:fail", String(message)),
  ready: (definitions, instructions) => ipcRenderer.send("monge3d-mcp:ready", JSON.parse(JSON.stringify(definitions)), String(instructions ?? "")),
  onCall: (callback) => ipcRenderer.on("monge3d-mcp:call", (_event, id, name, args) => callback(id, name, args)),
  result: (id, result) => ipcRenderer.send("monge3d-mcp:result", id, JSON.parse(JSON.stringify(result))),
});
