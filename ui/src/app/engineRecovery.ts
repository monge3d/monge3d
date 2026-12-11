// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** What the bridge answers when the engine process ended while it held the request (`EngineProcess`). */
export function engineLostText(text: string): boolean {
  return text.startsWith("the engine stopped") || text.startsWith("the engine was restarted");
}

/** How the documents came back into a new engine. */
export type Reload =
  /** Every document under its id: the windows and tabs that showed them show them again. */
  | { kind: "session"; documents: number; history: boolean }
  /** The displayed part alone, in the new document `doc`, without its undo history. */
  | { kind: "part"; doc: number }
  /** There was nothing to give back: `doc` is a new empty part. */
  | { kind: "empty"; doc: number }
  /** The engine was lost again while they were being reloaded: they are not tried a second time. */
  | { kind: "lostAgain" }
  /** A reload of the same documents was already given up. */
  | { kind: "givenUp" };

export interface ReloadSteps<S, P> {
  /** Gives the session back; false when the engine refused it or the displayed document is not in it. */
  restore(session: S): Promise<{ restored: boolean; documents: number; history: boolean }>;
  /** Loads the part into a new document and gives its id. */
  reopen(part: P): Promise<number>;
  fresh(): Promise<number>;
  /** The failure says the engine process was lost, not that it refused. */
  lost(error: unknown): boolean;
}

/**
 * Remembers the saved forms whose reload made the engine die, so that each is tried once: a
 * document that ends the engine on reload would otherwise end every engine started after it.
 */
export class ReloadGuard {
  private readonly gaveUp = new WeakSet<object>();

  mayTry(saved: object): boolean {
    return !this.gaveUp.has(saved);
  }

  giveUp(...saved: (object | null)[]): void {
    for (const each of saved) if (each) this.gaveUp.add(each);
  }
}

/**
 * Gives the documents back to a new engine: the whole session with its undo history first, the
 * displayed part alone when the engine refuses the session. One attempt per saved form.
 */
export async function reloadDocuments<S extends object, P extends object>(session: S | null, part: P | null, guard: ReloadGuard, steps: ReloadSteps<S, P>): Promise<Reload> {
  if ((session && !guard.mayTry(session)) || (part && !guard.mayTry(part))) return { kind: "givenUp" };
  if (session) {
    try {
      const { restored, documents, history } = await steps.restore(session);
      if (restored) return { kind: "session", documents, history };
    } catch (error) {
      if (steps.lost(error)) {
        guard.giveUp(session, part);
        return { kind: "lostAgain" };
      }
    }
  }
  if (!part) {
    return { kind: "empty", doc: await steps.fresh() };
  }
  try {
    return { kind: "part", doc: await steps.reopen(part) };
  } catch (error) {
    if (!steps.lost(error)) throw error;
    guard.giveUp(session, part);
    return { kind: "lostAgain" };
  }
}

/** Why the engine was started again: it stopped under a request, or it was restarted at an idle moment after a fault it survived. */
export type RestartCause = "lost" | "tainted";

/** The one message that tells the user, or null when nothing needs saying. After an idle restart it fits the status bar. */
export function reloadMessage(reload: Reload, cause: RestartCause): string | null {
  if (reload.kind === "empty") return null;
  if (reload.kind === "givenUp") return cause === "lost" ? "The modelling engine stopped again. The documents, whose reload had already ended it once, were not reloaded: reload the page." : null;
  if (cause === "tainted") {
    if (reload.kind === "lostAgain") return "The geometry engine was restarted after a failure, failed again reloading the documents and was left: reload the page";
    if (reload.kind === "part") return "The geometry engine was restarted after a failure; the part was reloaded without undo history, other documents are lost";
    const what = reload.documents === 1 ? "the part was" : `the ${reload.documents} documents were`;
    const possessive = reload.documents === 1 ? "its" : "their";
    return `The geometry engine was restarted after a failure; ${what} reloaded ${reload.history ? `with ${possessive}` : "without"} undo history`;
  }
  const opening = "The modelling engine was restarted after a failure of the geometry engine.";
  const unfinished = " What was in progress was not carried out: do it again.";
  if (reload.kind === "lostAgain") return `${opening} It stopped again while the documents were being reloaded, so they were not reloaded a second time. Reload the page to try again.`;
  if (reload.kind === "part") return `${opening} The part was reloaded as it was after the last completed action; its undo history and the other open documents are lost.${unfinished}`;
  const one = reload.documents === 1;
  const what = one ? "The part was reloaded as it was" : `The ${reload.documents} open documents were reloaded as they were`;
  const history = reload.history ? `, with ${one ? "its" : "their"} undo history` : `; ${one ? "its" : "their"} undo history is lost`;
  return `${opening} ${what} after the last completed action${history}.${unfinished}`;
}

/** What a request needs to reach the engine: `EngineClient`'s transport. */
type Send = (request: ArrayBuffer) => Promise<ArrayBuffer>;

/**
 * The engine answers one request at a time, in order: each waits for the one before. A turn can be
 * held for several requests in a row (save, restart, reload): the requests of its own calls go to
 * the engine at once, every other waits until the turn ends.
 */
export function engineTurns(send: Send, asked: () => void = () => {}) {
  let turn: Promise<unknown> = Promise.resolve();
  let own = false;
  const transport: Send = (request) => {
    asked();
    if (own) {
      own = false;
      return send(request);
    }
    const reply = turn.then(() => send(request));
    turn = reply.catch(() => {});
    return reply;
  };
  /** Runs `call`, whose one request must reach the transport before its first await, inside the held turn. */
  const direct = <T>(call: () => Promise<T>): Promise<T> => {
    own = true;
    const result = call();
    if (!own) return result;
    // Its request would wait for the turn that waits for it.
    own = false;
    return Promise.reject(new Error("the request did not reach the engine at once"));
  };
  /** Runs `work` as one turn, after the requests already asked; `fetch` is called in the turn too. */
  const hold = <T>(work: (ownCall: typeof direct) => Promise<T>): Promise<T> => {
    const held = turn.then(() => work(direct));
    turn = held.catch(() => {});
    return held;
  };
  return { transport, hold };
}

/** How an attempt to restart a tainted engine ended. */
export type RestartOutcome =
  /** The engine was restarted and the documents reloaded. */
  | "restarted"
  /** The documents could not be saved first: the engine is left running. */
  | "unsaved"
  /** The saved documents already ended an engine on reload: they are not given to a new one until the user changes something. */
  | "givenUp"
  /** The bridge kept the engine running, or the attempt failed and said so itself. */
  | "refused";

export interface TaintedRestartSteps {
  /** Nothing is under way that a restart would cut. */
  idle(): boolean;
  /** The interface takes no action while the engine is restarted and the documents reloaded. */
  hold(on: boolean): void;
  /** Saves the documents, restarts the engine, reloads them and shows them; calls `restarted` the moment the engine is replaced. */
  restart(restarted: () => void): Promise<RestartOutcome>;
  say(status: string): void;
}

export const TAINTED_AGAIN = "The geometry engine was restarted and the documents reloaded, but it failed again while reloading them; it keeps running";
export const TAINTED_UNSAVED = "The geometry engine had a failure and should be restarted, but the documents could not be saved first; it keeps running. Save to a file and reload the page";
export const TAINTED_GIVEN_UP = "The geometry engine had a failure, but the documents already failed to reload once; it keeps running. Save to a file and reload the page";

/**
 * Restarts an engine that survived a fault of the geometry library, once nothing has been under way
 * for a while. Never in a loop: a reload that taints the new engine again leaves it running until
 * the user changes something, and documents that cannot be saved leave it running for good.
 */
export class TaintedRestart {
  private tainted = false;
  private reloading = false;
  private taintedAgain = false;
  private held: "untilChange" | "forGood" | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly steps: TaintedRestartSteps,
    private readonly idleMs = 1500,
  ) {}

  /** A response of the engine carried the tainted flag. */
  taint(): void {
    if (this.reloading) {
      this.taintedAgain = true;
      return;
    }
    if (this.tainted) return;
    this.tainted = true;
    if (this.held === null) this.schedule();
  }

  /** The engine was replaced, by this restart or because it died: the new one is sound. */
  replaced(): void {
    this.tainted = false;
    this.taintedAgain = false;
    clearTimeout(this.timer);
  }

  /** The user changed something: an engine held until then is restarted at the next idle moment. */
  changed(): void {
    if (this.reloading || this.held !== "untilChange") return;
    this.held = null;
    if (this.tainted) this.schedule();
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.attempt(), this.idleMs);
  }

  private async attempt(): Promise<void> {
    if (!this.tainted || this.held !== null || this.reloading) return;
    if (!this.steps.idle()) return this.schedule();
    this.reloading = true;
    this.steps.hold(true);
    let outcome: RestartOutcome;
    try {
      outcome = await this.steps.restart(() => this.replaced());
    } catch {
      outcome = "refused";
    } finally {
      this.reloading = false;
      this.steps.hold(false);
    }
    if (outcome === "restarted") {
      if (!this.taintedAgain) return;
      this.tainted = true;
      this.held = "untilChange";
      this.steps.say(TAINTED_AGAIN);
    } else if (outcome === "givenUp") {
      this.held = "untilChange";
      this.steps.say(TAINTED_GIVEN_UP);
    } else {
      this.held = "forGood";
      if (outcome === "unsaved") this.steps.say(TAINTED_UNSAVED);
    }
  }
}
