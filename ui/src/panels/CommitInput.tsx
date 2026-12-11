// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { type InputHTMLAttributes, useEffect, useLayoutEffect, useRef, useState } from "react";

import { CommitGesture } from "./commitGesture";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "onInput"> & {
  type: "range" | "color";
  value: string;
  /** Each position passed through, `null` when the gesture ends with nothing committed. Nothing here may reach the engine. */
  onPreview?: (value: string | null) => void;
  /** The value let go, once per gesture. The draft stays shown until what it returns settles. */
  onCommit: (value: string) => unknown;
};

/** A slider or a colour picker that previews while it moves and commits when it is let go. */
export function CommitInput({ type, value, onPreview, onCommit, ...rest }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const latest = useRef({ value, onPreview, onCommit });
  useLayoutEffect(() => {
    latest.current = { value, onPreview, onCommit };
  });
  const made = useRef<CommitGesture<string> | null>(null);
  // Called from events only: the callbacks it reaches are those of the latest render.
  const gesture = () =>
    (made.current ??= new CommitGesture<string>({
      preview: (shown) => {
        if (shown === null) setDraft(null);
        latest.current.onPreview?.(shown);
      },
      commit: (chosen) => void Promise.resolve(latest.current.onCommit(chosen)).finally(() => setDraft(null)),
      current: () => latest.current.value,
    }));
  const element = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = element.current;
    if (!input) return;
    // React's `onChange` is the native `input`; the native `change` comes when the pointer lets go.
    const changed = () => gesture().change();
    input.addEventListener("change", changed);
    return () => input.removeEventListener("change", changed);
  }, []);
  return (
    <input
      {...rest}
      ref={element}
      type={type}
      value={draft ?? value}
      onChange={(event) => {
        if (event.nativeEvent.type === "change") return;
        setDraft(event.target.value);
        gesture().input(event.target.value);
      }}
      onKeyDown={(event) => {
        gesture().keyDown();
        rest.onKeyDown?.(event);
      }}
      onKeyUp={() => gesture().keyUp()}
      onPointerDown={(event) => {
        gesture().pointerDown();
        // Let go anywhere: the pointer may come up outside the input.
        const up = () => {
          window.removeEventListener("pointerup", up, true);
          window.removeEventListener("pointercancel", up, true);
          gesture().release();
        };
        window.addEventListener("pointerup", up, true);
        window.addEventListener("pointercancel", up, true);
        rest.onPointerDown?.(event);
      }}
      onBlur={(event) => {
        gesture().blur();
        rest.onBlur?.(event);
      }}
    />
  );
}
