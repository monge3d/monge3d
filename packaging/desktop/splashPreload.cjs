// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The bridge of the splash window; its shape is `SplashBridge` in `ui/src/splash/window.ts`.
// The shell sends events only once `backlog` was asked, and they are held until the page listens.
const { contextBridge, ipcRenderer } = require("electron");

const held = [];
let listener = null;
ipcRenderer.on("monge3d:splash-event", (_event, value) => (listener ? listener(value) : held.push(value)));

contextBridge.exposeInMainWorld("monge3dSplash", {
  backlog: () => ipcRenderer.invoke("monge3d:splash-backlog"),
  onEvent: (given) => {
    listener = given;
    for (const value of held.splice(0)) given(value);
  },
  done: () => ipcRenderer.send("monge3d:splash-done"),
});
