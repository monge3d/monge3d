// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// What the page loads as it starts, told as it happens: to the desktop shell, which shows it in its
// splash window, or to a startup screen over the page in a browser.
import { REVISION } from "three";

import { build, version } from "../build";
import { desktop } from "../desktop";
import type { EngineClient, EngineInfo } from "../engine/client";
import { COMMANDS } from "../panels/commandIndex";
import { HUMAN, moduleLines, Sequencer, versionLine, type SplashEvent, type SplashLine } from "./sequence";
import { createSplashView, type SplashView } from "./view";

const said: SplashLine[] = [];
/** What the screen waits for before Ready, so that a line is never told after it. */
const pending: Promise<unknown>[] = [];
let tell: (event: SplashEvent) => void = () => {};
let overlay: { view: SplashView; sequence: Sequencer } | null = null;

function mountOverlay(hold: boolean, quote?: number): { view: SplashView; sequence: Sequencer } {
  overlay?.view.dispose();
  overlay?.view.element.remove();
  const view = createSplashView(versionLine(version, build), quote);
  document.body.append(view.element);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sequence = new Sequencer(
    (line, progress, ready) => view.show(line, progress, ready),
    () => {
      if (hold) return;
      view.element.classList.add("m3d-splash-gone");
      const remove = () => {
        view.dispose();
        view.element.remove();
      };
      if (reduced) remove();
      else setTimeout(remove, 400);
    },
    HUMAN,
  );
  return { view, sequence };
}

function line(name: string, what: string): void {
  lines([{ name, what }]);
}

function lines(given: SplashLine[]): void {
  said.push(...given);
  tell({ lines: given });
}

const FONTS: [string, string][] = [
  ['400 16px "IBM Plex Sans"', "IBM Plex Sans"],
  ['600 16px "IBM Plex Sans"', "IBM Plex Sans SemiBold"],
  ['400 16px "IBM Plex Mono"', "IBM Plex Mono"],
  ['16px "osifont"', "osifont"],
];

/** Before the page is drawn: the screen appears, and what the page already holds is told. */
export function beginStartup(): void {
  if (desktop?.startup) {
    const shell = desktop;
    tell = (event) => shell.startup?.(event);
  } else if (!navigator.webdriver) {
    // A driven browser is not shown the screen, which would lie over the page it drives; `__monge3dSplash` replays it.
    overlay = mountOverlay(false);
    const sequence = overlay.sequence;
    tell = (event) => ("lines" in event ? sequence.add(event.lines) : sequence.ready());
  }
  line("Monge3D", "interface");
  line(`three.js r${REVISION}`, "3D display");
  line("Command index", `${COMMANDS.length} commands`);
  for (const [face, name] of FONTS) {
    pending.push(
      document.fonts
        .load(face)
        .then((found) => {
          if (found.length > 0) line(name, name === "osifont" ? "drawing font" : "font");
        })
        .catch(() => {}),
    );
  }
  if (import.meta.env.DEV) {
    Object.assign(window, {
      __monge3dSplash: {
        lines: () => said.slice(),
        /** Plays again what was told at startup, the screen kept after Ready when `hold`; with `until`, up to the first line of that kind, kept there; with `quote`, that quote of `QUOTES` rather than a random one. */
        replay: (hold: boolean, until?: string, quote?: number) => {
          overlay = mountOverlay(hold, quote);
          const end = until === undefined ? -1 : said.findIndex((given) => given.what === until);
          overlay.sequence.add(end < 0 ? said : said.slice(0, end + 1));
          if (end < 0) overlay.sequence.ready();
        },
      },
    });
  }
}

/** The engine answered: it is told, then every library it loaded. */
export function engineAnswered(info: EngineInfo, engine: EngineClient): void {
  line("monge3d-engine", `engine ${info.engineVersion}, ${info.geometryLibrary}`);
  pending.push(
    engine
      .modules()
      .then((files) => lines(moduleLines(files)))
      .catch(() => {}),
  );
}

/** The first part is shown, or the page gave up: Ready once what was asked for has answered, or a moment later. */
export function startupDone(): void {
  void Promise.race([Promise.allSettled(pending), new Promise((resolve) => setTimeout(resolve, 1500))]).then(() => tell({ ready: true }));
}
