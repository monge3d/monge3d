// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { fitRibbon, OVERFLOW_BUTTON, ribbonRoom, shownGroups, visibleWidth } from "./ribbonFit";

const widths = [200, 150, 300, 100];

describe("shownGroups", () => {
  it("shows every group, without the overflow button, when they all fit", () => {
    expect(shownGroups(widths, 750)).toBe(4);
    expect(shownGroups(widths, 2000)).toBe(4);
    expect(shownGroups([], 0)).toBe(0);
  });

  it("keeps room for the overflow button once a group does not fit", () => {
    // 750 would hold the first three groups alone, but not with the button.
    expect(shownGroups(widths, 749)).toBe(3);
    expect(shownGroups(widths, 650 + OVERFLOW_BUTTON)).toBe(3);
    expect(shownGroups(widths, 650 + OVERFLOW_BUTTON - 1)).toBe(2);
  });

  it("hides the groups from the right, never one in the middle", () => {
    // The fourth group would fit after the second, but the third has already left.
    expect(shownGroups(widths, 350 + OVERFLOW_BUTTON + 120)).toBe(2);
  });

  it("can hide every group", () => {
    expect(shownGroups(widths, 100)).toBe(0);
    expect(shownGroups(widths, 0)).toBe(0);
  });

  it("takes the width of the button given", () => {
    expect(shownGroups(widths, 700, 50)).toBe(3);
    expect(shownGroups(widths, 700, 51)).toBe(2);
  });
});

describe("fitRibbon", () => {
  // Large, folded (no narrower here: no long small label), small, icons, collapsed.
  const a = [300, 300, 200, 120, 70];
  const b = [200, 200, 150, 90, 70];
  const c = [100, 100, 80, 50, 70];
  const ribbon = [a, b, c];

  it("leaves every group large when the row fits", () => {
    expect(fitRibbon(ribbon, 600)).toEqual({ stages: [0, 0, 0], shown: 3 });
    expect(fitRibbon([], 0)).toEqual({ stages: [], shown: 0 });
  });

  it("folds long small labels in every group before any large button turns small", () => {
    const left = [300, 280, 200, 120, 70];
    const right = [200, 190, 150, 90, 70];
    expect(fitRibbon([left, right], 499)).toEqual({ stages: [0, 1], shown: 2 });
    expect(fitRibbon([left, right], 480)).toEqual({ stages: [1, 1], shown: 2 });
    expect(fitRibbon([left, right], 469)).toEqual({ stages: [1, 2], shown: 2 });
  });

  it("shrinks one group at a time from the right, a stage a round", () => {
    expect(fitRibbon(ribbon, 599)).toEqual({ stages: [0, 0, 2], shown: 3 });
    expect(fitRibbon(ribbon, 580)).toEqual({ stages: [0, 0, 2], shown: 3 });
    expect(fitRibbon(ribbon, 579)).toEqual({ stages: [0, 2, 2], shown: 3 });
    expect(fitRibbon(ribbon, 430)).toEqual({ stages: [2, 2, 2], shown: 3 });
    // Every group has small buttons before the rightmost loses its labels.
    expect(fitRibbon(ribbon, 429)).toEqual({ stages: [2, 2, 3], shown: 3 });
    expect(fitRibbon(ribbon, 340)).toEqual({ stages: [2, 3, 3], shown: 3 });
    expect(fitRibbon(ribbon, 260)).toEqual({ stages: [3, 3, 3], shown: 3 });
  });

  it("collapses the groups from the right, passing over a stage that is not narrower", () => {
    // The third group's collapsed button is wider than its icons: it stays as icons.
    expect(fitRibbon(ribbon, 259)).toEqual({ stages: [3, 4, 3], shown: 3 });
    expect(fitRibbon(ribbon, 190)).toEqual({ stages: [4, 4, 3], shown: 3 });
  });

  it("sends groups to the overflow menu only once none can shrink further", () => {
    expect(fitRibbon(ribbon, 189)).toEqual({ stages: [4, 4, 3], shown: 2 });
    expect(fitRibbon(ribbon, 140 + OVERFLOW_BUTTON - 1)).toEqual({ stages: [4, 4, 3], shown: 1 });
    expect(fitRibbon(ribbon, 10)).toEqual({ stages: [4, 4, 3], shown: 0 });
  });

  it("keeps a group whose stages gain nothing as it is", () => {
    const fixed = [100, 100, 100, 100, 100];
    expect(fitRibbon([fixed, b], 260)).toEqual({ stages: [0, 2], shown: 2 });
    expect(fitRibbon([fixed, b], 170)).toEqual({ stages: [0, 4], shown: 2 });
    expect(fitRibbon([fixed, b], 169)).toEqual({ stages: [0, 4], shown: 1 });
  });
});

describe("the overflow button is never lost", () => {
  // A tab of ten groups, each with its widths large, small, icons, collapsed.
  const tab = [310, 260, 220, 180, 240, 150, 200, 170, 130, 190].map((large) => [large, large * 0.9, large * 0.75, large * 0.5, 72]);

  it("shows the button, inside the row, whenever a group is hidden, at every window width and scale", () => {
    for (const scale of [1, 1.25, 1.5]) {
      for (let window = 1920; window >= 100; window -= 7) {
        const room = ribbonRoom(window / scale);
        const { stages, shown } = fitRibbon(tab, room);
        const used = tab.slice(0, shown).reduce((sum, each, group) => sum + (each[stages[group] ?? 0] ?? 0), 0);
        const hidden = tab.length - shown;
        expect(used + (hidden > 0 ? OVERFLOW_BUTTON : 0)).toBeLessThanOrEqual(Math.max(room, hidden > 0 ? OVERFLOW_BUTTON : 0));
      }
    }
  });

  it("hides groups at a narrow window, and none at a wide one", () => {
    expect(fitRibbon(tab, ribbonRoom(800 / 1.25)).shown).toBeLessThan(tab.length);
    expect(fitRibbon(tab, ribbonRoom(1920)).shown).toBe(tab.length);
  });
});

describe("ribbonRoom", () => {
  it("takes the fractions of a scaled screen and what else stands in the row off the width", () => {
    expect(ribbonRoom(1024)).toBe(1023);
    expect(ribbonRoom(819.2)).toBe(818);
    expect(ribbonRoom(1000, [40, 20])).toBe(939);
    expect(ribbonRoom(30, [100])).toBe(0);
  });
});

describe("visibleWidth", () => {
  it("counts only what lies inside the window", () => {
    expect(visibleWidth(0, 500, 320)).toBe(320);
    expect(visibleWidth(0, 300, 320)).toBe(300);
    expect(visibleWidth(-20, 100, 320)).toBe(80);
    expect(visibleWidth(400, 100, 320)).toBe(0);
  });
});
