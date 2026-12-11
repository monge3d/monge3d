// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { EngineClient } from "../engine/client";
import type { SavedSession } from "../engine/types";
import type { AutosaveStore } from "./autosaveStore";

/**
 * The imported files live in the autosave's store once it holds them: the engine client keeps their
 * keys and reads them back to send them. A write that names a text the store lost makes the client
 * ask the engine for its texts, and `saveAgain` is called at once; a second loss in a row is left to
 * the next change, so that a store that keeps losing texts cannot loop.
 */
export function keepTextsIn(engine: EngineClient, store: AutosaveStore, saveAgain: () => void): void {
  engine.useTextStore(store);
  let retried = false;
  store.onStored = (keys) => {
    retried = false;
    engine.textsStored(keys);
  };
  store.onMissing = () => {
    engine.forgetStoredTexts();
    if (retried) return;
    retried = true;
    saveAgain();
  };
}

/**
 * The session to give a new engine, with history. When a text it names can no longer be read back
 * (another tab's store lost it), the engine still running is asked for its texts again.
 */
export async function sessionToGiveBack(engine: EngineClient, own: <T>(call: () => Promise<T>) => Promise<T>): Promise<SavedSession> {
  const session = await own(() => engine.saveSession(true));
  if (await engine.canGiveBack(session)) return session;
  engine.forgetStoredTexts();
  return own(() => engine.saveSession(true));
}
