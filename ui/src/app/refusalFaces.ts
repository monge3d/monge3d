// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Puts the faces an engine refusal names by persistent name in words the user can see: a face the
 * dialog picked is the selected face; any other is returned by id to be highlighted, and named by
 * `words` (which face of which feature) or, when that says nothing, as the highlighted face.
 * Names that are not faces of the part are left for the caller.
 */
export function refusalFaces(
  raw: string,
  faceNames: readonly string[],
  picked: ReadonlySet<string>,
  words: (feature: number, rest: string) => string | null,
): { text: string; faces: number[] } {
  const faces: number[] = [];
  // "the face " or "the blend " before a name is the engine's: the words given stand for both.
  const text = raw.replace(/\b(?:(?:the|a) (face|blend) )?([a-z]+:(\d+)([:#][^\s,]*[^\s,.)]))/gi, (whole: string, noun: string | undefined, name: string, id: string, rest: string) => {
    const index = faceNames.indexOf(name);
    if (index < 0) return whole;
    if (picked.has(name)) return `the selected ${noun ?? "face"}`;
    if (!faces.includes(index + 1)) faces.push(index + 1);
    return words(Number(id), rest) ?? `the highlighted ${noun ?? "face"}`;
  });
  return { text, faces };
}
