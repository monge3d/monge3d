// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import * as app from "../app/controller";
import { followPageStyles } from "../app/childDocument";
import { floatsInPage, registerFloatRoot } from "../app/floating";
import { dockToMain, noteFloatBounds } from "../app/partWindows";
import { store } from "../app/store";
import type { FloatFrame } from "../app/windows";

/** The operating system window of each floating frame, while it is drawn. */
const owners = new Map<number, Window>();

function prepare(child: Window): HTMLElement {
  const doc = child.document;
  const found = doc.getElementById("float-root");
  if (found) return found;
  Object.assign(doc.body.style, { margin: "0", height: "100vh", overflow: "hidden", background: "var(--chrome)" });
  doc.body.className = document.body.className;
  const root = doc.createElement("div");
  root.id = "float-root";
  root.className = "relative flex h-full select-none flex-col bg-[var(--chrome)] text-[var(--text)]";
  root.addEventListener("contextmenu", (event) => event.preventDefault());
  doc.body.appendChild(root);
  return root;
}

/**
 * A floating frame: on the desktop an operating system window opened from the page on its own
 * origin, framed by the system (title bar, move to another screen, maximize, snap), the groups
 * rendered into it by a portal so that one application state and one React tree serve every frame.
 * Closing it docks its windows. The development hook draws it as a box inside the page instead.
 */
export function FloatHost({ frame, title, children }: { frame: FloatFrame; title: string; children: ReactNode }) {
  const inPage = floatsInPage();
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const child = useRef<Window | null>(null);
  // Where it opens is read once: the frame then lives where the user moves it.
  const opening = useRef(frame.bounds);

  useEffect(() => {
    if (inPage) return;
    const at = opening.current ?? { x: window.screenX + 48, y: window.screenY + 48, width: 960, height: 680 };
    const opened = window.open("", `monge3d-float-${frame.id}`, `popup,left=${at.x},top=${at.y},width=${at.width},height=${at.height}`);
    if (!opened) {
      store.set({ status: "No window could be opened: the windows stay in the main window" });
      dockToMain(frame.id);
      return;
    }
    child.current = opened;
    owners.set(frame.id, opened);
    let leaving = false;
    const made = prepare(opened);
    registerFloatRoot(frame.id, made);
    setRoot(made);
    // Closed by the user: its windows come back rather than closing parts without a question.
    const gone = () => {
      if (leaving) return;
      leaving = true;
      dockToMain(frame.id);
    };
    const onKey = (event: KeyboardEvent) => {
      if (app.key(event)) event.preventDefault();
    };
    opened.addEventListener("keydown", onKey);
    opened.addEventListener("pagehide", gone);
    // No event tells that a window moved: its place is read every second.
    const watch = window.setInterval(() => {
      if (opened.closed) return gone();
      noteFloatBounds(frame.id, { x: opened.screenX, y: opened.screenY, width: opened.outerWidth, height: opened.outerHeight });
    }, 1000);
    const unfollow = followPageStyles(opened.document);
    const closeWithPage = () => opened.close();
    window.addEventListener("pagehide", closeWithPage);
    return () => {
      leaving = true;
      window.clearInterval(watch);
      unfollow();
      window.removeEventListener("pagehide", closeWithPage);
      opened.removeEventListener("keydown", onKey);
      opened.removeEventListener("pagehide", gone);
      registerFloatRoot(frame.id, null);
      setRoot(null);
      owners.delete(frame.id);
      // Closed once the scenes inside have let go of it, and not when the same frame opens again at once.
      window.setTimeout(() => owners.get(frame.id) !== opened && opened.close());
    };
  }, [frame.id, inPage]);

  useEffect(() => {
    if (child.current && !child.current.closed) child.current.document.title = `${title} - Monge3D`;
  }, [title, root]);

  if (!inPage) return root ? createPortal(children, root) : null;
  const left = Math.max(16, window.innerWidth - 520 - 32 * (frame.id - 1));
  const top = 140 + 32 * (frame.id - 1);
  return createPortal(
    <section aria-label={`Floating window ${frame.id}`} data-float={frame.id} style={{ left, top, width: 480, height: 360 }} className="fixed z-[60] flex flex-col overflow-hidden rounded-[var(--radius-button)] border border-[var(--dialog-border)] bg-[var(--chrome)] text-[var(--text)] shadow-[var(--dialog-shadow)]">
      <header className="flex h-6 shrink-0 items-center justify-between bg-[var(--dialog-footer)] px-2 text-[12px]">
        <span className="truncate">{title}</span>
        <button type="button" aria-label="Close floating window" onClick={() => dockToMain(frame.id)} className="rounded-[var(--radius-button)] px-1 leading-none text-[var(--dim)] hover:bg-[var(--chip)] hover:text-[var(--text)]">
          ×
        </button>
      </header>
      <div
        ref={(element) => {
          registerFloatRoot(frame.id, element);
        }}
        className="relative flex min-h-0 flex-1 flex-col"
      >
        {children}
      </div>
    </section>,
    document.body,
  );
}
