// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { highlight } from "./highlight";

const kinds = (text: string, language: "javascript" | "python") => highlight(text, language).filter((each) => each.kind !== "plain").map((each) => [each.kind, each.text]);

describe("the journal's colouring", () => {
  it("joins back into the text, whatever it is", () => {
    for (const text of ["const a = 'x", "/* open", "s = '''a\nb", "a.if = 1e3n", "", "\\\\'\n`${a}`"]) {
      for (const language of ["javascript", "python"] as const) expect(highlight(text, language).map((each) => each.text).join("")).toBe(text);
    }
  });

  it("finds JavaScript's keywords, strings, comments and numbers", () => {
    expect(kinds('const n = await part.addFeature("block", { dx: 1.5e2 }); // made\n/* a\nb */ `t\n` if', "javascript")).toEqual([
      ["keyword", "const"], ["keyword", "await"], ["string", '"block"'], ["number", "1.5e2"], ["comment", "// made"], ["comment", "/* a\nb */"], ["string", "`t\n`"], ["keyword", "if"],
    ]);
    expect(kinds("x.return = 'a\\'b'; y2 = 3", "javascript")).toEqual([["string", "'a\\'b'"], ["number", "3"]]);
  });

  it("finds Python's keywords, prefixed and triple-quoted strings and comments", () => {
    expect(kinds('def f(x):\n    return None  # none\ns = rb"\\x" + """a\n"b"\n""" + f\'{x}\'\nn = 0x1F if True else 2j', "python")).toEqual([
      ["keyword", "def"], ["keyword", "return"], ["keyword", "None"], ["comment", "# none"], ["string", 'rb"\\x"'], ["string", '"""a\n"b"\n"""'], ["string", "f'{x}'"],
      ["number", "0x1F"], ["keyword", "if"], ["keyword", "True"], ["keyword", "else"], ["number", "2j"],
    ]);
    expect(kinds("const = 1 // 2", "python")).toEqual([["number", "1"], ["number", "2"]]);
  });
});
