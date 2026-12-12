// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { readHelp } from "./helpPages.js";
import { imagesOf, resolveLink } from "../src/help/markdown.ts";
import { helpRoute } from "../src/help/route.ts";
import { localIndex, shownAnchor } from "../src/help/search.ts";
import { COMMANDS } from "../src/panels/commandIndex.ts";

const help = readHelp();
const ids = new Set(help.pages.map((page) => page.id));

/** @param {import("../src/help/markdown.ts").Inline[]} nodes @returns {string[]} */
const linksIn = (nodes) => nodes.flatMap((node) => (node.t === "link" ? [node.href, ...linksIn(node.c)] : node.t === "strong" || node.t === "em" ? linksIn(node.c) : []));

describe("the help pages of docs/help", () => {
  it("hold the index, the getting started pages and a page per command written", () => {
    for (const id of ["index", "getting-started/first-part", "getting-started/first-assembly", "commands/extrude", "commands/revolve", "commands/hole", "commands/edge-blend", "commands/chamfer", "commands/sketch", "commands/measure", "commands/add-component", "commands/assembly-constraints", "commands/base-view", "commands/shell", "commands/draft", "commands/pattern-feature", "commands/mirror-feature", "commands/unite", "commands/datum-plane", "commands/datum-axis", "commands/dcs", "commands/line", "commands/arc", "commands/circle", "commands/rectangle", "commands/polygon", "commands/ellipse", "commands/studio-spline", "commands/fillet", "commands/sketch-chamfer", "commands/quick-trim", "commands/offset-curve", "commands/mirror-curve", "commands/pattern-curve", "commands/quick-dimension", "commands/geometric-constraints", "commands/move-component", "commands/explode", "commands/assembly-clearance", "commands/projected-view", "commands/section-view", "commands/new-study", "commands/3d-tetrahedral-mesh", "commands/fixed-constraint", "commands/force", "commands/solve", "commands/results", "commands/thread", "commands/gear", "commands/insert-fastener", "commands/reuse-library", "commands/edit-reusable-component", "commands/temperature", "commands/vibration-modes", "commands/recover-session", "commands/measure-body", "commands/through-curves", "commands/ignore-relation", "commands/stl-export", "commands/lights", "commands/ribbon-groups", "commands/work-folders"]) expect(ids, id).toContain(id);
  });

  it("leave the writers' guide out of the pages", () => {
    expect(ids).not.toContain("STYLE");
  });

  it("name each command page after the command it explains", () => {
    for (const page of help.pages.filter((other) => other.id.startsWith("commands/"))) expect(page.commands, page.id).toContain(page.id.slice("commands/".length));
  });

  it("link only to pages and headings that exist", () => {
    for (const page of help.pages) {
      const blocks = page.blocks;
      const links = blocks.flatMap((block) => (block.t === "heading" || block.t === "para" ? linksIn(block.c) : block.t === "list" ? block.items.flatMap(linksIn) : block.t === "pre" ? [] : [...block.head, ...block.rows.flat()].flatMap(linksIn)));
      for (const href of links) {
        const target = resolveLink(page.id, href);
        if (!target) continue;
        expect(ids, `${page.id} links to ${href}`).toContain(target.page);
        if (target.anchor) expect(help.pages.find((other) => other.id === target.page)?.blocks.some((block) => block.t === "heading" && block.anchor === target.anchor), `${page.id} links to ${href}`).toBe(true);
      }
    }
  });

  it("translate only pages that exist, and link in a translation to the headings of the page shown in its language", () => {
    for (const [language, translated] of Object.entries(help.translations)) {
      const local = localIndex(help, language);
      const shown = new Map(local.pages.map((page) => [page.id, page]));
      for (const page of translated) {
        expect(ids, `${page.id}.${language}`).toContain(page.id);
        expect(page.commands, `${page.id}.${language} keeps the commands of its English page`).toEqual(help.pages.find((other) => other.id === page.id)?.commands);
        const links = page.blocks.flatMap((block) => (block.t === "heading" || block.t === "para" ? linksIn(block.c) : block.t === "list" ? block.items.flatMap(linksIn) : block.t === "pre" ? [] : [...block.head, ...block.rows.flat()].flatMap(linksIn)));
        for (const href of links) {
          const target = resolveLink(page.id, href);
          if (!target) continue;
          expect(ids, `${page.id}.${language} links to ${href}`).toContain(target.page);
          if (!target.anchor) continue;
          const anchor = shownAnchor(help, local, target.page, target.anchor);
          expect(shown.get(target.page)?.blocks.some((block) => block.t === "heading" && block.anchor === anchor), `${page.id}.${language} links to ${href}`).toBe(true);
        }
      }
    }
  });

  it("name their pictures under shots/, by scenario and shot", () => {
    for (const page of help.pages)
      for (const image of imagesOf(page.blocks)) {
        const [, scenario, name] = /^shots\/([a-z0-9-]+)\/([a-z0-9-]+)\.png$/.exec(image) ?? [];
        expect(scenario, `${page.id}: ${image}`).toBeDefined();
        const source = readFileSync(new URL(`./scenarios/${scenario}.js`, import.meta.url), "utf8");
        expect(source.includes(`shot("${name}")`), `${page.id}: scenario ${scenario} takes no shot ${name}`).toBe(true);
      }
  });

  it("give every command of the ribbon, the menus and the Command Finder a page that F1 opens", () => {
    const missing = [...new Set(COMMANDS.filter((entry) => !("page" in helpRoute({ hovered: entry.label, sketch: entry.place === "sketch" }, help.pages))).map((entry) => entry.label))].sort();
    expect(missing).toEqual([]);
  });

  // Pages whose picture waits for a cut by scripts/help-shots: Work Folders from the shot `search-subfolders` of the saveparts scenario,
  // Global Shaping from the shot `dialog` of the globalshaping scenario, Mirror Face from the shot `mirror-face-preview` of mirror-face,
  // Delete Body from the shot `delete-body-preview` of deletebody.
  const awaitingPicture = new Set(["commands/work-folders", "commands/global-shaping", "commands/mirror-face", "commands/delete-body"]);

  it("show at least one picture on every page, and every picture they name is in shots/", () => {
    const present = new Set(help.shots);
    for (const page of help.pages) {
      const images = imagesOf(page.blocks);
      if (!awaitingPicture.has(page.id)) expect(images.length, `${page.id} has no picture`).toBeGreaterThan(0);
      for (const image of images) expect(present, `${page.id}: ${image} is missing, run scripts/help-shots`).toContain(image);
    }
  });
});
