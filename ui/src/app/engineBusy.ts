// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MeshSurface } from "../engine/types";

/** A stage the engine reports while it opens, imports, meshes or saves parts: see the protocol's "Progress". */
export interface EngineProgress {
  stage: string;
  done: number;
  /** 0 when the stage is not counted. */
  total: number;
  /** The bodies whose mesher runs, while a study is meshed. */
  meshing?: string[];
  /** The part being written, while a save runs. */
  part?: string;
  /** The residual over the load, at each iteration of the iterative solver. */
  residual?: number;
}

/** A body of a study done while it is meshed, as the bridge numbers them: `seq` grows across requests. */
export interface MeshBodyEvent {
  seq: number;
  body: string;
  /** Taken from a mesh kept from an earlier call, not meshed again. */
  kept: boolean;
  error: string | null;
  surface: MeshSurface | null;
}

/** A request answered sooner is never shown as busy: the state would flicker on every quick change. */
export const BUSY_DELAY_MS = 300;
/** The engine sends a report at most this often within a stage. */
export const PROGRESS_POLL_MS = 250;

interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const browserTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Shows the busy state once the work asked for has lasted `delay`, and hides it as soon as the work ends. */
export class BusyTracker {
  private timer: unknown = null;
  private shown = false;

  constructor(
    private readonly show: (shown: boolean) => void,
    private readonly delay = BUSY_DELAY_MS,
    private readonly timers: Timers = browserTimers,
  ) {}

  /** Told whether work asked for by the user is under way; telling the same twice changes nothing. */
  update(busy: boolean): void {
    if (busy) {
      if (this.shown || this.timer !== null) return;
      this.timer = this.timers.set(() => {
        this.timer = null;
        this.shown = true;
        this.show(true);
      }, this.delay);
      return;
    }
    if (this.timer !== null) {
      this.timers.clear(this.timer);
      this.timer = null;
    }
    if (this.shown) {
      this.shown = false;
      this.show(false);
    }
  }
}

/**
 * What became of a Stop asked while the engine worked, told once the work ends. `interruptedAfterChanges`: the work
 * had already changed the model by earlier requests, which the interruption of a later one leaves done.
 */
export type StopOutcome = "interrupted" | "interruptedAfterChanges" | "finished";

/** Calls that change nothing, as the engine counts them; any other call may have changed the model. */
const READING_CALLS = new Set(["hello", "doc.state", "assembly.state", "doc.names", "doc.looks", "doc.vertices", "doc.bodies", "session.save", "material.library", "visualMaterial.library", "sketch.solve", "sketch.project", "doc.plane", "doc.wireframe", "wcs.get", "doc.steps", "sketch.regions", "doc.facets", "select.query", "select.related", "doc.save", "feature.preview", "feature.dependents", "feature.direction"]);

/** Whether an exchange, named as the client names it (a call by its method), may have changed the model. */
export function mayChange(operation: string): boolean {
  if (!operation.includes(".")) return false;
  return !READING_CALLS.has(operation) && !operation.startsWith("measure.") && !operation.startsWith("evaluate.");
}

/**
 * Stop, on the busy panel or by Escape: asks the engine once to stop the work shown, and says afterwards whether it
 * stopped. Only some work can stop (see the protocol's "Interrupting a request"); the rest finishes as asked. The
 * engine leaves the request it stops undone, not the requests of the same work it answered before.
 */
export class StopRequest {
  private asked = false;
  private interrupted = false;
  private changes = 0;
  private changesBeforeStop = 0;

  constructor(private readonly post: () => Promise<unknown>) {}

  /** Work for the user starts: the changes it makes are counted from here. */
  begin(): void {
    this.changes = 0;
  }

  /** Asks the engine to stop; false when nothing is shown at work or it was asked already. */
  ask(busyShown: boolean): boolean {
    if (!busyShown || this.asked) return false;
    this.asked = true;
    void this.post().catch(() => undefined);
    return true;
  }

  get pending(): boolean {
    return this.asked;
  }

  /** A response came back: `interrupted` when the engine stopped it, otherwise done, by `operation`. */
  exchanged(operation: string, interrupted: boolean): void {
    if (interrupted) {
      if (this.asked && !this.interrupted) {
        this.interrupted = true;
        this.changesBeforeStop = this.changes;
      }
    } else if (mayChange(operation)) {
      this.changes++;
    }
  }

  /** The work shown ended: what became of the Stop, null when none was asked. Ready for the next work. */
  ended(): StopOutcome | null {
    const outcome: StopOutcome | null = !this.asked ? null : !this.interrupted ? "finished" : this.changesBeforeStop > 0 ? "interruptedAfterChanges" : "interrupted";
    this.asked = false;
    this.interrupted = false;
    this.changes = 0;
    this.changesBeforeStop = 0;
    return outcome;
  }
}

/** The Status line once work the user stopped has ended, `label` saying what the work was. */
export function stopStatus(outcome: StopOutcome, label: string): string {
  const what = label || "The work";
  if (outcome === "interrupted") return `${what}: interrupted, nothing was changed`;
  if (outcome === "interruptedAfterChanges") return `${what}: the last step was interrupted; what was done before it stays`;
  return `${what}: finished before it could be stopped`;
}

/** Reads the engine's report every `interval` while it runs; a report equal to the last one, or none, is not passed on. */
export class ProgressPoller {
  private timer: unknown = null;
  private last: EngineProgress | null = null;
  private running = false;

  constructor(
    private readonly read: () => Promise<EngineProgress | null>,
    private readonly report: (progress: EngineProgress | null) => void,
    private readonly interval = PROGRESS_POLL_MS,
    private readonly timers: Timers = browserTimers,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.tick();
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
    if (this.last !== null) {
      this.last = null;
      this.report(null);
    }
  }

  private tick(): void {
    void this.read()
      .catch(() => null)
      .then((progress) => {
        // A reply that comes after `stop` belongs to work that is over.
        if (!this.running) return;
        // Between two requests of one piece of work the engine reports nothing: the last stage stays shown.
        if (progress !== null && !sameProgress(progress, this.last)) {
          this.last = progress;
          this.report(progress);
        }
        this.timer = this.timers.set(() => this.tick(), this.interval);
      });
  }
}

function sameProgress(a: EngineProgress | null, b: EngineProgress | null): boolean {
  return a === b || (a !== null && b !== null && a.stage === b.stage && a.done === b.done && a.total === b.total && a.residual === b.residual && a.part === b.part && (a.meshing ?? []).join("\n") === (b.meshing ?? []).join("\n"));
}

/** The text and share done of a report: `percent` is null for a stage that is not counted. */
export function progressText(progress: EngineProgress, label: (body: string) => string = (body) => body): { stage: string; percent: number | null } {
  const counted = progress.total > 0;
  const percent = counted ? Math.max(0, Math.min(100, Math.round((100 * progress.done) / progress.total))) : null;
  switch (progress.stage) {
    case "reading":
      return { stage: "Reading the file", percent };
    case "transferring":
      return { stage: "Reading the shapes", percent };
    case "building":
      return { stage: counted && progress.total > 1 ? `Building part ${Math.min(progress.done + 1, progress.total)} of ${progress.total}` : "Building the part", percent };
    // A solve counts the elements it assembles; the placing of components is not counted.
    case "assembling":
      return { stage: counted ? "Assembling the stiffness" : "Placing the components", percent };
    case "checking":
      return { stage: "Checking the model", percent };
    case "solving":
      return counted ? { stage: `Solving: iteration ${progress.done}${progress.residual === undefined ? "" : `, residual ${progress.residual.toExponential(1)}`}`, percent: null } : { stage: "Solving the equations", percent };
    case "factoring":
      return { stage: "Solving the equations", percent: null };
    case "contact":
      return { stage: `Contact iteration ${progress.done}`, percent: null };
    case "recovering":
      return { stage: "Working out stresses and reactions", percent };
    case "measuring":
      return { stage: "Measuring the bodies", percent };
    case "meshing": {
      if (!counted) return { stage: "Meshing for display", percent };
      const under = progress.meshing?.length ? `: ${progress.meshing.map(label).join(", ")}` : "";
      return { stage: `Meshing body ${Math.min(progress.done + 1, progress.total)} of ${progress.total}${under}`, percent };
    }
    case "facets":
      return { stage: "Making the facets", percent: null };
    case "saving": {
      const name = progress.part ? `: ${progress.part}` : "";
      if (!counted || progress.total < 2) return { stage: `Saving${name}`, percent };
      return { stage: `Saving part ${Math.min(progress.done + 1, progress.total)} of ${progress.total}${name}`, percent };
    }
    case "thumbnail":
      return { stage: "Taking the picture", percent: null };
    case "writing":
      return { stage: "Writing the files", percent: null };
    case "details":
      return { stage: counted ? `Reading parts: ${Math.min(progress.done, progress.total)} of ${progress.total}` : "Reading the parts", percent };
    case "drawing":
      return { stage: counted ? `Drawing parts: ${Math.min(progress.done, progress.total)} of ${progress.total}` : "Drawing the parts", percent };
    default:
      return { stage: "Working", percent };
  }
}

/** The report the bridge gives at `GET /engine/progress`, or null when it has none or it is not one. */
export function parseProgress(body: unknown): EngineProgress | null {
  if (typeof body !== "object" || body === null) return null;
  const { stage, done, total, meshing, residual, part } = body as Record<string, unknown>;
  if (typeof stage !== "string" || typeof done !== "number" || typeof total !== "number") return null;
  return {
    stage,
    done,
    total,
    ...(Array.isArray(meshing) ? { meshing: meshing.filter((name): name is string => typeof name === "string") } : {}),
    ...(typeof residual === "number" ? { residual } : {}),
    ...(typeof part === "string" ? { part } : {}),
  };
}

/** The bodies done that a report of `GET /engine/progress?after=<n>` carries, in their order. */
export function parseBodyEvents(body: unknown): MeshBodyEvent[] {
  if (typeof body !== "object" || body === null) return [];
  const { events } = body as Record<string, unknown>;
  if (!Array.isArray(events)) return [];
  return events.flatMap((event: unknown) => {
    if (typeof event !== "object" || event === null) return [];
    const { seq, body: name, kept, error, surface } = event as Record<string, unknown>;
    if (typeof seq !== "number" || typeof name !== "string") return [];
    return [{ seq, body: name, kept: kept === true, error: typeof error === "string" ? error : null, surface: typeof surface === "object" && surface !== null ? (surface as MeshSurface) : null }];
  });
}

/** No answer for this long, with no sign of work from the engine meanwhile, and a request is given up. */
export const ENGINE_SILENCE_MS = 120_000;

/** A request under watch: `signal` aborts once the engine has been silent for the limit. */
export interface Watched {
  readonly signal: AbortSignal;
  /** Whether the request was given up for silence. */
  readonly silent: boolean;
  end(): void;
}

/**
 * Gives up a request only when the engine says nothing for `limit`: a long solve that reports its iterations
 * is never taken for an engine that does not answer.
 */
export class SilenceWatch {
  private readonly active = new Set<() => void>();

  constructor(
    private readonly limit = ENGINE_SILENCE_MS,
    private readonly timers: Timers = browserTimers,
  ) {}

  begin(): Watched {
    const controller = new AbortController();
    let timer: unknown = null;
    let silent = false;
    const arm = (): void => {
      if (timer !== null) this.timers.clear(timer);
      timer = this.timers.set(() => {
        silent = true;
        this.active.delete(arm);
        controller.abort();
      }, this.limit);
    };
    arm();
    this.active.add(arm);
    return {
      signal: controller.signal,
      get silent() {
        return silent;
      },
      end: () => {
        if (timer !== null) this.timers.clear(timer);
        this.active.delete(arm);
      },
    };
  }

  /** The engine showed it works: every request under watch is given the whole limit again. */
  alive(): void {
    for (const arm of this.active) arm();
  }
}

/** Keys that only move the view: they stay free while the engine works. */
export function viewKey(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean {
  const control = event.ctrlKey || event.metaKey;
  const letter = event.key.toLowerCase();
  if (control && event.altKey) return ["t", "f", "r", "l"].includes(letter);
  if (control) return letter === "f" && !event.shiftKey;
  return ["F6", "F7", "Home", "End"].includes(event.key) || (event.key === "F8" && !event.shiftKey);
}
