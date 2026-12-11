// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The page of the splash window of the desktop shell (`packaging/desktop/splashPreload.cjs`): it plays
// what the shell and the main window report, and tells the shell when the main window may be shown.
import { build, version } from "../build";
import { Sequencer, versionLine, type SplashEvent } from "./sequence";
import { createSplashView } from "./view";

interface SplashBridge {
  /** Every event reported before this page listened. */
  backlog(): Promise<SplashEvent[]>;
  onEvent(listener: (event: SplashEvent) => void): void;
  done(): void;
}

const bridge = (globalThis as { monge3dSplash?: SplashBridge }).monge3dSplash;
const view = createSplashView(versionLine(version, build));
document.body.append(view.element);
const sequence = new Sequencer((line, progress, ready) => view.show(line, progress, ready), () => bridge?.done());

function play(event: SplashEvent): void {
  if ("lines" in event) sequence.add(event.lines);
  else sequence.ready();
}

if (bridge) {
  void bridge.backlog().then((events) => {
    for (const event of events) play(event);
    bridge.onEvent(play);
  });
}
