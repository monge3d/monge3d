// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { holdQuit } from "../../packaging/desktop/quit.mjs";

/** An emitter of the events the shell listens to. */
function emitter() {
  /** @type {Map<string, ((event: any) => unknown)[]>} */
  const listeners = new Map();
  return {
    on(/** @type {string} */ name, /** @type {(event: any) => unknown} */ listener) {
      listeners.set(name, [...(listeners.get(name) ?? []), listener]);
    },
    handle(/** @type {string} */ name, /** @type {(event: any) => unknown} */ listener) {
      listeners.set(name, [listener]);
    },
    emit(/** @type {string} */ name, /** @type {any} */ event = {}) {
      return (listeners.get(name) ?? []).map((listener) => listener(event));
    },
  };
}

function shell() {
  const app = emitter();
  const ipcMain = emitter();
  const sent = /** @type {string[]} */ ([]);
  const window = Object.assign(emitter(), {
    closed: 0,
    destroyed: false,
    webContents: { send: (/** @type {string} */ channel) => void sent.push(channel) },
    isDestroyed: () => window.destroyed,
    isMinimized: () => false,
    restore: () => undefined,
    focus: () => undefined,
    close: () => {
      window.closed += 1;
      const event = held();
      window.emit("close", event);
      if (!event.held) window.destroyed = true;
    },
  });
  const page = { sender: "page" };
  const owner = (/** @type {any} */ event) => {
    if (event !== page) throw new Error("refused");
    return window;
  };
  const quit = holdQuit(app, ipcMain, owner);
  quit.watch(window);
  return { app, ipcMain, window, page, sent, quit };
}

const held = () => {
  const event = { held: false, preventDefault: () => void (event.held = true) };
  return event;
};

describe("quitting the desktop shell", () => {
  it("closes at once while the page does not listen", () => {
    const { window, sent } = shell();
    const event = held();
    window.emit("close", event);
    expect(event.held).toBe(false);
    expect(sent).toEqual([]);
  });

  it("holds a close of the window and a quit of the program, and asks the page each time", () => {
    const { app, ipcMain, window, page, sent } = shell();
    ipcMain.emit("monge3d:close-listening", page);
    const close = held();
    window.emit("close", close);
    const quit = held();
    app.emit("before-quit", quit);
    window.emit("close", held());
    expect(close.held && quit.held).toBe(true);
    expect(sent).toEqual(["monge3d:close-requested", "monge3d:close-requested", "monge3d:close-requested"]);
  });

  it("closes the window when the page quits, and lets the quit that follows through", () => {
    const { app, ipcMain, window, page } = shell();
    ipcMain.emit("monge3d:close-listening", page);
    ipcMain.emit("monge3d:quit", page);
    expect(window.closed).toBe(1);
    expect(window.destroyed).toBe(true);
    const after = held();
    app.emit("before-quit", after);
    expect(after.held).toBe(false);
  });

  it("hears only the main window's page", () => {
    const { ipcMain, window } = shell();
    ipcMain.emit("monge3d:close-listening", { sender: "other" });
    const close = held();
    window.emit("close", close);
    expect(close.held).toBe(false);
    expect(() => ipcMain.emit("monge3d:quit", { sender: "other" })).toThrow("refused");
  });

  it("lets a close through while the page is hung or once it stopped", () => {
    const { ipcMain, window, page, quit } = shell();
    ipcMain.emit("monge3d:close-listening", page);
    window.emit("unresponsive");
    const hung = held();
    window.emit("close", hung);
    expect(hung.held).toBe(false);
    window.emit("responsive");
    const back = held();
    window.emit("close", back);
    expect(back.held).toBe(true);
    quit.release();
    const stopped = held();
    window.emit("close", stopped);
    expect(stopped.held).toBe(false);
  });
});
