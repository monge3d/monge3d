// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { ContextLosses, FIRST_PASS_PIXELS, LOSS_WINDOW_MS, MAX_GRID, MAX_LOSSES, MIN_PASS_PIXELS, PASS_TARGET_MS, PassBudget, tilesLeft } from "./tracePacing";

describe("the budget of a batch of traced tiles", () => {
  it("starts small enough that the first tiles of a full HD window are a small share of it", () => {
    const budget = new PassBudget();
    const grid = budget.grid(1920, 1080);
    expect(Math.ceil(1920 / grid) * Math.ceil(1080 / grid)).toBeLessThanOrEqual(FIRST_PASS_PIXELS);
    expect(budget.tilesPerBatch(1920, 1080, grid, grid * grid)).toBe(1);
  });

  it("shrinks below the proportional size after a long batch, and never under its floor", () => {
    const budget = new PassBudget();
    budget.observe(FIRST_PASS_PIXELS, PASS_TARGET_MS * 4);
    expect(budget.pixels).toBeLessThan(FIRST_PASS_PIXELS / 4);
    expect(budget.pixels).toBeGreaterThan(0);
    budget.observe(budget.pixels, 60_000);
    expect(budget.pixels).toBe(MIN_PASS_PIXELS);
  });

  it("grows only while batches that used it come back within half the target", () => {
    const budget = new PassBudget();
    budget.observe(FIRST_PASS_PIXELS, PASS_TARGET_MS / 2);
    const grown = budget.pixels;
    expect(grown).toBeGreaterThan(FIRST_PASS_PIXELS);
    // A short batch that used a tenth of the budget says nothing of what the whole would take.
    budget.observe(grown / 10, 1);
    expect(budget.pixels).toBe(grown);
    // Within the target but past half of it: kept.
    budget.observe(grown, PASS_TARGET_MS * 0.75);
    expect(budget.pixels).toBe(grown);
  });

  it("settles where a batch takes about the target on a card of constant cost per pixel", () => {
    const budget = new PassBudget();
    const msPerPixel = 0.0005;
    for (let i = 0; i < 40; i++) {
      const grid = budget.grid(1920, 1080);
      const tiles = budget.tilesPerBatch(1920, 1080, grid, grid * grid);
      const pixels = tiles * Math.ceil(1920 / grid) * Math.ceil(1080 / grid);
      budget.observe(pixels, pixels * msPerPixel);
    }
    expect(budget.pixels * msPerPixel).toBeLessThanOrEqual(PASS_TARGET_MS * 1.5);
    expect(budget.pixels * msPerPixel).toBeGreaterThan(PASS_TARGET_MS / 4);
  });

  it("puts several tiles in a batch on a fast card, never past the sample under way", () => {
    const budget = new PassBudget(1 << 20);
    const grid = budget.grid(960, 640);
    expect(grid).toBe(1);
    expect(budget.tilesPerBatch(960, 640, 4, 16)).toBe(16);
    expect(budget.tilesPerBatch(960, 640, 4, 3)).toBe(3);
  });

  it("bounds the grid", () => {
    expect(new PassBudget(MIN_PASS_PIXELS).grid(16384, 16384)).toBe(MAX_GRID);
    expect(new PassBudget().grid(10, 10)).toBe(1);
  });

  it("counts the tiles left of a sample begun", () => {
    expect(tilesLeft(3, 4)).toBe(16);
    expect(tilesLeft(3.25, 4)).toBe(12);
    expect(tilesLeft(0.9375, 4)).toBe(1);
  });
});

describe("a lost graphics context", () => {
  it("is waited for and resumed from a smaller budget each time, then stops past the bound", () => {
    const losses = new ContextLosses();
    const budgets: number[] = [];
    for (let i = 0; i < MAX_LOSSES; i++) {
      expect(losses.lost(i * 1000)).toBe("wait");
      budgets.push(losses.resumeBudget());
    }
    expect(budgets[0]).toBeLessThan(FIRST_PASS_PIXELS);
    expect(budgets[1]).toBeLessThan(budgets[0]!);
    expect(budgets.every((pixels) => pixels >= MIN_PASS_PIXELS)).toBe(true);
    expect(losses.lost(MAX_LOSSES * 1000)).toBe("stop");
  });

  it("forgets losses older than its window", () => {
    const losses = new ContextLosses();
    for (let i = 0; i < MAX_LOSSES; i++) losses.lost(i);
    expect(losses.lost(LOSS_WINDOW_MS + MAX_LOSSES)).toBe("wait");
    expect(losses.count).toBe(1);
  });
});
