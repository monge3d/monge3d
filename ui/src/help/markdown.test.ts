// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { anchorOf, blocksText, frontMatter, imagesOf, inline, parseMarkdown, resolveLink } from "./markdown";

describe("help Markdown", () => {
  it("reads the front matter, a list or a single id", () => {
    const { meta, body } = frontMatter("---\ntitle: Sketch\ncommand: [sketch, create-sketch, finish-sketch]\nrelated: [extrude]\n---\n\n# Sketch\n");
    expect(meta).toEqual({ title: "Sketch", commands: ["sketch", "create-sketch", "finish-sketch"], related: ["extrude"] });
    expect(body.trim()).toBe("# Sketch");
    expect(frontMatter("---\ncommand: hole\n---\nx").meta.commands).toEqual(["hole"]);
    expect(frontMatter("# No front matter").meta).toEqual({ commands: [], related: [] });
  });

  it("names a heading's anchor as a dialog group is named", () => {
    expect(anchorOf("Limits")).toBe("limits");
    expect(anchorOf("Sketch Plane")).toBe("sketch-plane");
    expect(anchorOf("Part to Place")).toBe("part-to-place");
    expect(anchorOf("  Results Filter (List) ")).toBe("results-filter-list");
  });

  it("parses inline bold, italic, code, links and images, and keeps an unclosed mark as text", () => {
    expect(inline("Press **OK** or *Apply*, see `Ctrl+Q` and [Revolve](revolve.md#axis) ![The dialog](shots/a/b.png)")).toEqual([
      { t: "text", v: "Press " },
      { t: "strong", c: [{ t: "text", v: "OK" }] },
      { t: "text", v: " or " },
      { t: "em", c: [{ t: "text", v: "Apply" }] },
      { t: "text", v: ", see " },
      { t: "code", v: "Ctrl+Q" },
      { t: "text", v: " and " },
      { t: "link", href: "revolve.md#axis", c: [{ t: "text", v: "Revolve" }] },
      { t: "text", v: " " },
      { t: "image", src: "shots/a/b.png", alt: "The dialog" },
    ]);
    expect(inline("2 * 3 and **open")).toEqual([{ t: "text", v: "2 * 3 and **open" }]);
  });

  it("parses headings, paragraphs joined across lines, flat lists and tables", () => {
    const blocks = parseMarkdown("# Extrude\n\nSweeps a section\nalong a vector.\n\n## Limits\n\n- Value\n- Until Next\n  wrapped\n\n1. First\n2. Second\n\n| Type | Means |\n| --- | :---: |\n| Value | a distance |\n");
    expect(blocks.map((block) => block.t)).toEqual(["heading", "para", "heading", "list", "list", "table"]);
    expect(blocks[0]).toEqual({ t: "heading", level: 1, anchor: "extrude", c: [{ t: "text", v: "Extrude" }] });
    expect(blocks[1]).toEqual({ t: "para", c: [{ t: "text", v: "Sweeps a section along a vector." }] });
    expect(blocks[2]).toMatchObject({ t: "heading", level: 2, anchor: "limits" });
    expect(blocks[3]).toEqual({ t: "list", ordered: false, items: [[{ t: "text", v: "Value" }], [{ t: "text", v: "Until Next wrapped" }]] });
    expect(blocks[4]).toMatchObject({ t: "list", ordered: true });
    expect(blocks[5]).toEqual({ t: "table", head: [[{ t: "text", v: "Type" }], [{ t: "text", v: "Means" }]], rows: [[[{ t: "text", v: "Value" }], [{ t: "text", v: "a distance" }]]] });
    expect(blocksText(blocks).split("\n")).toContain("Value. Until Next wrapped");
  });

  it("lists the images a page names", () => {
    expect(imagesOf(parseMarkdown("![a](shots/x/one.png)\n\n- see ![b](shots/y/two.png)\n"))).toEqual(["shots/x/one.png", "shots/y/two.png"]);
  });

  it("resolves links from the page they are on", () => {
    expect(resolveLink("commands/extrude", "edge-blend.md#limits")).toEqual({ page: "commands/edge-blend", anchor: "limits" });
    expect(resolveLink("getting-started/first-part", "../commands/hole.md")).toEqual({ page: "commands/hole" });
    expect(resolveLink("index", "commands/sketch.md")).toEqual({ page: "commands/sketch" });
    expect(resolveLink("commands/hole", "#settings")).toEqual({ page: "commands/hole", anchor: "settings" });
    expect(resolveLink("index", "https://example.org")).toBeNull();
  });

  it("reads a fenced block of code as it is written, with its language", () => {
    expect(parseMarkdown("Before\n\n```python\nx = 1\n\n# *not* emphasis\n```\nAfter")).toEqual([
      { t: "para", c: [{ t: "text", v: "Before" }] },
      { t: "pre", lang: "python", text: "x = 1\n\n# *not* emphasis" },
      { t: "para", c: [{ t: "text", v: "After" }] },
    ]);
    expect(blocksText(parseMarkdown("```\nawait part.save();\n```"))).toBe("await part.save();");
  });
});
