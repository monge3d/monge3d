// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Quitting asks the page first: a close of the main window or a quit of the application is held
// while the page listens, and the page answers `monge3d:quit` once its parts are saved or left.

/**
 * @typedef {{ webContents: { send(channel: string): void }, isDestroyed(): boolean, isMinimized(): boolean, restore(): void, focus(): void, close(): void, on(event: string, listener: (event: { preventDefault(): void }) => void): unknown }} QuitWindow
 */

/**
 * @param {{ on(event: string, listener: (event: { preventDefault(): void }) => void): unknown }} app
 * @param {{ on(channel: string, listener: (event: any) => void): unknown, handle(channel: string, listener: (event: any) => unknown): unknown }} ipcMain
 * @param {(event: any) => QuitWindow} owner throws unless the main window's page sent the event
 * @returns {{ watch(window: QuitWindow): void, release(): void }} `watch` for the main window once made; `release` when its page can no longer answer
 */
export function holdQuit(app, ipcMain, owner) {
  /** @type {QuitWindow | undefined} */
  let window;
  // Set by the page once it listens, cleared when its page stops; a hung page lets a close through too.
  let listening = false;
  let hung = false;
  let allowed = false;

  /** @param {{ preventDefault(): void }} event */
  const ask = (event) => {
    if (allowed || !listening || hung || !window || window.isDestroyed()) return;
    event.preventDefault();
    if (window.isMinimized()) window.restore();
    window.focus();
    window.webContents.send("monge3d:close-requested");
  };

  // Electron closes the other windows before the main one at a quit: held here, the floating frames stay after a Cancel.
  app.on("before-quit", ask);
  ipcMain.on("monge3d:close-listening", (event) => {
    try {
      owner(event);
    } catch {
      return;
    }
    listening = true;
  });
  ipcMain.handle("monge3d:quit", (event) => {
    const asking = owner(event);
    allowed = true;
    asking.close();
  });

  return {
    watch(main) {
      window = main;
      main.on("close", ask);
      main.on("unresponsive", () => (hung = true));
      main.on("responsive", () => (hung = false));
    },
    release() {
      listening = false;
    },
  };
}
