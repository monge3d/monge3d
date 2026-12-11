// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

const COPIED = "data-monge3d-copied";

/** The page's style sheets copied into the document of a window it opened, which starts blank. */
export function copyStyles(to: Document): void {
  to.head.querySelectorAll(`[${COPIED}]`).forEach((node) => node.remove());
  for (const node of document.head.querySelectorAll<HTMLElement>('style, link[rel="stylesheet"]')) {
    const copy = node instanceof HTMLLinkElement ? Object.assign(to.createElement("link"), { rel: "stylesheet", href: node.href }) : to.createElement("style");
    if (!(node instanceof HTMLLinkElement)) copy.textContent = node.textContent;
    copy.setAttribute(COPIED, "");
    to.head.appendChild(copy);
  }
}

/** The theme lives in attributes of the page's root element: the other window's root follows them. */
export function copyRootAttributes(to: Document): void {
  for (const { name, value } of Array.from(document.documentElement.attributes)) to.documentElement.setAttribute(name, value);
}

/** Keeps the styles and theme of `to` those of the page until the returned function is called. */
export function followPageStyles(to: Document): () => void {
  copyStyles(to);
  copyRootAttributes(to);
  const styles = new MutationObserver(() => copyStyles(to));
  styles.observe(document.head, { childList: true });
  const theme = new MutationObserver(() => copyRootAttributes(to));
  theme.observe(document.documentElement, { attributes: true });
  return () => {
    styles.disconnect();
    theme.disconnect();
  };
}

const dialogWindows = new Set<Window>();

/** A window holding a dialog moved out of the main one, while it does. */
export function registerDialogWindow(child: Window, holds: boolean): void {
  if (holds) dialogWindows.add(child);
  else dialogWindows.delete(child);
}

/** The page's document, then those of the windows holding a dialog. */
export const dialogDocuments = (): Document[] => [document, ...[...dialogWindows].filter((child) => !child.closed).map((child) => child.document)];

let shortcuts: ((event: KeyboardEvent) => boolean) | null = null;

/** The page's keyboard shortcuts, which keys pressed in a dialog's own window also reach. */
export function setDialogShortcuts(handler: (event: KeyboardEvent) => boolean): void {
  shortcuts = handler;
}

export function forwardShortcuts(child: Window): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (shortcuts?.(event)) event.preventDefault();
  };
  child.addEventListener("keydown", onKey);
  return () => child.removeEventListener("keydown", onKey);
}
