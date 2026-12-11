// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BodyClipboard } from "../engine/client";
import type { Target } from "./store";

/** What Copy took last, which Paste puts back: bodies and components each keep their own clipboard. */
let latest: "bodies" | "components" | null = null;
let bodies: { clipboard: BodyClipboard; from: string } | null = null;

export const noteComponentsCopied = (): void => void (latest = "components");
export function holdBodies(clipboard: BodyClipboard, from: string): void {
  bodies = { clipboard, from };
  latest = "bodies";
}
export const heldBodies = (): { clipboard: BodyClipboard; from: string } | null => bodies;
export const pastesBodies = (componentsHeld: boolean): boolean => bodies !== null && (latest === "bodies" || !componentsHeld);

/** The bodies of the displayed part a feature made or changed, `bodies` being the part's named bodies in order. */
export function featureBodyNames(found: { id: number; info: { bodies?: readonly string[]; target?: unknown; body?: unknown } }, bodies: readonly { name: string; feature: number }[]): string[] {
  const own = new Set(found.info.bodies ?? []);
  return bodies.filter((body) => body.feature === found.id || own.has(body.name) || found.info.target === body.name || found.info.body === body.name).map((body) => body.name);
}

/** What Copy in the context menu of a feature takes: the body under the cursor when the feature made it, else all it made; none offers no Copy. */
export const featureMenuCopies = (made: readonly string[], under?: string): readonly string[] => (under !== undefined && made.includes(under) ? [under] : made);

/** What Copy takes of the selection: the displayed part's own bodies picked, and those of the features picked, once each in the order selected. */
export function copiedBodyNames(selection: readonly Target[], nameOf: (index: number) => string | undefined, ofFeature: (id: number) => readonly string[]): string[] {
  const names = selection.flatMap((target) => (target.kind === "body" ? [nameOf(target.id)] : target.kind === "feature" ? [...ofFeature(target.id)] : [])).filter((name): name is string => name !== undefined);
  return [...new Set(names)];
}

const label = (count: number) => (count === 1 ? "Body" : `${count} bodies`);

export const copiedBodiesStatus = (count: number): string => `${label(count)} copied: Paste (Ctrl+V) puts a copy into the work part`;

export function pastedBodiesStatus(count: number, from: string, into: string): string {
  return from === into ? `${label(count)} pasted where ${count === 1 ? "it stands" : "they stand"}` : `${label(count)} of ${from} pasted into ${into}`;
}

/** Why bodies cannot be pasted into the displayed part; null when they can. */
export const bodyPasteRefusal = (drawing: boolean): string | null => (drawing ? "Paste puts bodies into a part: a drawing takes its parts by Base View" : null);
