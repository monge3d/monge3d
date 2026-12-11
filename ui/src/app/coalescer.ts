// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Runs a task one at a time. Asked while it runs, it runs once more when that run ends, however
 * many times it was asked: the task reads what to do when it starts, so the latest request wins
 * and none waits in a queue behind the engine.
 */
export class Coalescer {
  private running = false;
  private again = false;

  constructor(private readonly task: () => Promise<void>) {}

  get busy(): boolean {
    return this.running;
  }

  request(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    void this.loop();
  }

  /** Forgets a request made during the current run. */
  cancel(): void {
    this.again = false;
  }

  private async loop(): Promise<void> {
    this.running = true;
    try {
      do {
        this.again = false;
        try {
          await this.task();
        } catch {
          // The task reports its own failures; the next request still runs.
        }
      } while (this.again);
    } finally {
      this.running = false;
    }
  }
}
