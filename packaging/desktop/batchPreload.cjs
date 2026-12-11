// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The bridge of the batch page (`ui/src/batch/main.ts`, `BatchBridge`): it names no file, the shell
// hands out the parts of its own command line one after the other.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("monge3dBatch", {
  job: () => ipcRenderer.invoke("monge3d-batch:job"),
  next: () => ipcRenderer.invoke("monge3d-batch:next"),
  result: (result) => ipcRenderer.invoke("monge3d-batch:result", result),
  fail: (message) => ipcRenderer.send("monge3d-batch:fail", String(message)),
  done: () => ipcRenderer.send("monge3d-batch:done"),
});
