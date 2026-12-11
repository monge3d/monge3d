// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REDRAW_LATER_MS, watchRedraw } from "./redraw";

function fakeView() {
  const target = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  const view = {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms) as unknown as number,
    clearTimeout: (id: number) => clearTimeout(id),
    document,
  };
  return view;
}

describe("redraw when the window comes back", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("redraws at once and again later on each signal of the window", () => {
    const view = fakeView();
    const redraw = vi.fn();
    watchRedraw(view, redraw);
    for (const name of ["resize", "focus", "pageshow"]) {
      redraw.mockClear();
      view.dispatchEvent(new Event(name));
      expect(redraw).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(Math.max(...REDRAW_LATER_MS));
      expect(redraw).toHaveBeenCalledTimes(1 + REDRAW_LATER_MS.length);
    }
  });

  it("redraws when the page becomes visible, not when it is hidden", () => {
    const view = fakeView();
    const redraw = vi.fn();
    watchRedraw(view, redraw);
    view.document.visibilityState = "hidden";
    view.document.dispatchEvent(new Event("visibilitychange"));
    expect(redraw).not.toHaveBeenCalled();
    view.document.visibilityState = "visible";
    view.document.dispatchEvent(new Event("visibilitychange"));
    expect(redraw).toHaveBeenCalledTimes(1);
  });

  it("redraws when the shell says the window is shown, and stops listening when asked", () => {
    const view = fakeView();
    const redraw = vi.fn();
    let shown: (() => void) | null = null;
    const stopShown = vi.fn();
    const stop = watchRedraw(view, redraw, (callback) => ((shown = callback), stopShown));
    shown!();
    expect(redraw).toHaveBeenCalledTimes(1);
    stop();
    expect(stopShown).toHaveBeenCalled();
    vi.advanceTimersByTime(Math.max(...REDRAW_LATER_MS));
    view.dispatchEvent(new Event("resize"));
    view.document.dispatchEvent(new Event("visibilitychange"));
    expect(redraw).toHaveBeenCalledTimes(1);
  });
});
