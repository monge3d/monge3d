// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The only bridge between the page and the desktop shell; its shape is `DesktopShell` in
// `ui/src/desktop.ts`. A sandboxed preload, hence CommonJS and no Node module but `electron`.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

const dropped = new Set();

contextBridge.exposeInMainWorld("monge3dDesktop", {
  platform: process.platform,
  openFile: (options) => ipcRenderer.invoke("monge3d:open-file", options),
  saveFile: (options) => ipcRenderer.invoke("monge3d:save-file", options),
  folders: () => ipcRenderer.invoke("monge3d:folders"),
  chooseWorkFolder: () => ipcRenderer.invoke("monge3d:choose-work-folder"),
  addSearchFolder: () => ipcRenderer.invoke("monge3d:add-search-folder"),
  removeSearchFolder: (folder) => ipcRenderer.invoke("monge3d:remove-search-folder", folder),
  setSearchSubfolders: (folder, below) => ipcRenderer.invoke("monge3d:set-search-subfolders", folder, below),
  chooseLibraryFolder: () => ipcRenderer.invoke("monge3d:choose-library-folder"),
  readPart: (path) => ipcRenderer.invoke("monge3d:read-part", path),
  modelInfo: (path) => ipcRenderer.invoke("monge3d:model-info", path),
  readModel: (path) => ipcRenderer.invoke("monge3d:read-model", path),
  findParts: (wanted, options) => ipcRenderer.invoke("monge3d:find-parts", wanted, options),
  pickPart: (title) => ipcRenderer.invoke("monge3d:pick-part", title),
  openPart: (title) => ipcRenderer.invoke("monge3d:open-part", title),
  pathOfFile: (file) => {
    const path = webUtils.getPathForFile(file);
    if (path) dropped.add(path);
    return path;
  },
  // Only a path a real dropped file or the shell gave: the page cannot name any file of the disk.
  openPath: (path) => (dropped.has(path) ? ipcRenderer.invoke("monge3d:open-path", path) : Promise.resolve(null)),
  // A file of the recent list is a path the shell itself named.
  readRecent: () => ipcRenderer.invoke("monge3d:recent-read"),
  writeRecent: (text) => ipcRenderer.invoke("monge3d:recent-write", text),
  recentInfo: async (paths) => {
    const info = await ipcRenderer.invoke("monge3d:recent-info", paths);
    for (const each of info) if (!each.missing) dropped.add(each.path);
    return info;
  },
  // The shell keeps what it was asked to open until the page listens.
  onOpenFiles: (callback) => {
    ipcRenderer.on("monge3d:open-files", (_event, files) => {
      if (!Array.isArray(files)) return;
      const paths = files.filter((file) => typeof file === "string");
      for (const file of paths) dropped.add(file);
      callback(paths);
    });
    ipcRenderer.send("monge3d:open-files-ready");
  },
  adoptOpenedFolder: () => ipcRenderer.invoke("monge3d:adopt-opened-folder"),
  writeParts: (files) => ipcRenderer.invoke("monge3d:write-parts", files),
  exportParts: (files) => ipcRenderer.invoke("monge3d:export-parts", files),
  removeParts: (files) => ipcRenderer.invoke("monge3d:remove-parts", files),
  listJournals: () => ipcRenderer.invoke("monge3d:list-journals"),
  readJournal: (name) => ipcRenderer.invoke("monge3d:read-journal", name),
  writeJournal: (name, content) => ipcRenderer.invoke("monge3d:write-journal", name, content),
  readMacroButtons: () => ipcRenderer.invoke("monge3d:read-macro-buttons"),
  writeMacroButtons: (text) => ipcRenderer.invoke("monge3d:write-macro-buttons", text),
  startup: (event) => ipcRenderer.send("monge3d:startup", event),
  setHighPerformanceGpu: (on) => ipcRenderer.invoke("monge3d:set-high-performance-gpu", Boolean(on)),
  restart: (files) => ipcRenderer.invoke("monge3d:restart", Array.isArray(files) ? files.filter((file) => typeof file === "string") : []),
  graphicsCards: () => ipcRenderer.invoke("monge3d:graphics-cards"),
  screens: () => ipcRenderer.invoke("monge3d:screens"),
  placeDialog: (name, bounds) => ipcRenderer.send("monge3d:place-dialog", String(name), bounds),
  // Windows only: the other systems have one graphics interface for Chromium to use.
  ...(process.platform === "win32"
    ? {
        graphicsInterface: () => ipcRenderer.invoke("monge3d:graphics-interface"),
        setGraphicsInterface: (chosen) => ipcRenderer.invoke("monge3d:set-graphics-interface", chosen),
      }
    : {}),
  onWindowShown: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("monge3d:window-shown", listener);
    return () => ipcRenderer.removeListener("monge3d:window-shown", listener);
  },
  // From the first listener on, a close of the main window or a quit waits for the page, which quits by `quit`.
  onCloseRequested: (callback) => {
    ipcRenderer.on("monge3d:close-requested", () => callback());
    ipcRenderer.send("monge3d:close-listening");
  },
  quit: () => ipcRenderer.invoke("monge3d:quit"),
  log: (line) => ipcRenderer.send("monge3d:log", String(line).slice(0, 2000)),
  probeResult: (result) => ipcRenderer.send("monge3d:probe-result", JSON.parse(JSON.stringify(result ?? null))),
  launch: () => ipcRenderer.invoke("monge3d:launch"),
  // The language model endpoint: the shell holds the address and the key, and makes the requests.
  llm: {
    settings: () => ipcRenderer.invoke("monge3d:llm-settings"),
    setSettings: (patch) => ipcRenderer.invoke("monge3d:llm-set-settings", JSON.parse(JSON.stringify(patch ?? {}))),
    setProfile: (id, patch) => ipcRenderer.invoke("monge3d:llm-set-profile", id === null ? null : String(id), JSON.parse(JSON.stringify(patch ?? {}))),
    deleteProfile: (id) => ipcRenderer.invoke("monge3d:llm-delete-profile", String(id)),
    test: (id) => ipcRenderer.invoke("monge3d:llm-test", String(id ?? "")),
    listModels: (id) => ipcRenderer.invoke("monge3d:llm-models", String(id ?? "")),
    complete: (id, body) => ipcRenderer.invoke("monge3d:llm-complete", String(id), JSON.parse(JSON.stringify(body ?? null))),
    cancel: (id) => ipcRenderer.invoke("monge3d:llm-cancel", String(id)),
  },
  // The tools a `--mcp --attach` client reaches through the shell.
  mcp: {
    ready: (definitions, instructions) => ipcRenderer.send("monge3d-mcp:ready", JSON.parse(JSON.stringify(definitions)), String(instructions ?? "")),
    onCall: (callback) => ipcRenderer.on("monge3d-mcp:call", (_event, id, name, args) => callback(id, name, args)),
    result: (id, result) => ipcRenderer.send("monge3d-mcp:result", id, JSON.parse(JSON.stringify(result))),
  },
});
