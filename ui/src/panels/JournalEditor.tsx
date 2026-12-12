// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useRef, useState } from "react";
import types from "virtual:monge3d-journal-types";

import {
  closeEditor, continueJournal, editName, editSource, listJournals, openJournal, openJournalFile, runConsole, runJournal, runToLine, saveJournal, setLanguage, stepJournal, stepOutJournal, stepOverJournal,
  stopJournal, toggleBreakpoint, useJournal,
} from "../app/journal";
import { useApp } from "../app/store";
import { type Completion, complete, hoverAt, signatureAt } from "../macro/complete";
import { highlight, type TokenKind } from "../macro/highlight";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, Dialog, INPUT } from "./Dialog";
import { t } from "../i18n/i18n";

/** A French label stays on one line and the toolbar wraps, rather than the label spilling out of its button. */
const NOWRAP = "whitespace-nowrap";

const CODE = "[font-family:var(--font-mono)] text-[12px] leading-[18px]";
const LINE = 18;
const PAD = 4;
const AREA = 288;
const BOX = "absolute z-20 rounded-[var(--radius-field)] border border-[var(--dialog-border)] bg-[var(--dialog)] text-[12px] text-[var(--text)] shadow-[var(--dialog-shadow)]";

const COLOUR: Record<TokenKind, string> = {
  plain: "",
  keyword: "text-[var(--copper)]",
  string: "text-[var(--ok)]",
  comment: "text-[var(--dim)] italic",
  number: "text-[var(--required)]",
};

interface Popup {
  from: number;
  items: Completion[];
  index: number;
  x: number;
  y: number;
}

function Signature({ text, param }: { text: string; param: string | undefined }) {
  const at = param === undefined ? -1 : text.indexOf(`${param}`, text.indexOf("("));
  if (at < 0 || param === undefined) return <>{text}</>;
  return <>{text.slice(0, at)}<b className="text-[var(--copper)]">{param}</b>{text.slice(at + param.length)}</>;
}

export function JournalEditor() {
  const journal = useJournal();
  const doc = useApp("doc");
  const gutter = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const [charWidth, setCharWidth] = useState(7.2);
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; signature: string; doc: string } | null>(null);
  const [line, setLine] = useState("");
  const [recall, setRecall] = useState<number | null>(null);
  const measure = useCallback((node: HTMLSpanElement | null) => {
    const width = node?.getBoundingClientRect().width;
    if (width) setCharWidth(width / 10);
  }, []);
  if (!journal.open) return null;

  const lines = journal.source.split("\n");
  const point = (text: string, at: number) => {
    const before = text.slice(0, at);
    const row = before.split("\n").length - 1;
    return { x: (at - before.lastIndexOf("\n") - 1) * charWidth - scroll.left, y: PAD + row * LINE - scroll.top };
  };
  const suggest = (text: string, at: number, explicit: boolean) => {
    const found = complete(text, at, types, explicit, journal.language);
    setPopup(found && found.items.length > 0 ? { from: found.from, items: found.items, index: 0, ...point(text, found.from) } : null);
  };
  const accept = (item: Completion) => {
    const editor = area.current;
    if (!popup || !editor) return;
    const end = editor.selectionStart;
    const next = `${journal.source.slice(0, popup.from)}${item.insert}${journal.source.slice(end)}`;
    editSource(next);
    setPopup(null);
    const at = popup.from + item.insert.length;
    setCaret(at);
    requestAnimationFrame(() => {
      editor.focus();
      // Keys typed before this frame have moved the caret on; putting it back would scramble them.
      if (editor.value === next) editor.setSelectionRange(at, at);
    });
  };
  const signature = focused && !popup && !journal.running ? signatureAt(journal.source, caret, types, journal.language) : null;
  const caretAt = point(journal.source, caret);
  const caretLine = journal.source.slice(0, caret).split("\n").length;
  const canStart = !journal.running && doc !== null && journal.source.trim() !== "";
  const paused = journal.paused;
  const open = async () => {
    if (!(await listJournals())) chooser.current?.click();
  };
  const footer = (
    <div className="flex w-full flex-wrap items-center gap-1.5">
      <button type="button" className={`${BUTTON_PRIMARY} ${NOWRAP}`} disabled={!canStart} onClick={() => void runJournal()}>{t("Run")}</button>
      <button type="button" className={`${BUTTON_SECONDARY} ${NOWRAP}`} disabled={!canStart && !paused} onClick={stepJournal}>{t("Step Into")}</button>
      <button type="button" className={`${BUTTON_SECONDARY} ${NOWRAP}`} disabled={!paused} onClick={stepOverJournal}>{t("Step Over")}</button>
      <button type="button" className={`${BUTTON_SECONDARY} ${NOWRAP}`} disabled={!paused} onClick={stepOutJournal}>{t("Step Out")}</button>
      <button type="button" className={`${BUTTON_SECONDARY} ${NOWRAP}`} disabled={!canStart && !paused} onClick={() => runToLine(caretLine)}>{t("Run to Line")}</button>
      <button type="button" className={`${BUTTON_SECONDARY} ${NOWRAP}`} disabled={!paused} onClick={continueJournal}>{t("Continue")}</button>
      <button type="button" className={`${BUTTON_SECONDARY} ${NOWRAP}`} disabled={!journal.running} onClick={stopJournal}>{t("Stop")}</button>
      <span className="flex-1" />
      <button type="button" className={`${BUTTON_SECONDARY} ${NOWRAP}`} disabled={journal.running} onClick={() => void open()}>{t("Open")}</button>
      <button type="button" className={`${BUTTON_SECONDARY} ${NOWRAP}`} disabled={journal.source === ""} onClick={() => void saveJournal()}>{t("Save")}</button>
    </div>
  );
  return (
    <Dialog title="Journal Editor" icon="record" width={780} onClose={closeEditor} footer={footer}>
      <div className="flex flex-col gap-2">
        <label className="flex items-center gap-2 text-[13px]">
          <span className="text-[var(--muted)]">{t("Name")}</span>
          <input aria-label="Name" className={`${INPUT} flex-1`} value={journal.name} onChange={(event) => editName(event.target.value)} />
          <select aria-label="Language" className={INPUT} value={journal.language} disabled={journal.running} onChange={(event) => setLanguage(event.target.value === "python" ? "python" : "javascript")}>
            <option value="javascript">{t("JavaScript")}</option>
            <option value="python">{t("Python")}</option>
          </select>
        </label>
        {journal.files && (
          <select aria-label="Journals" className={INPUT} value="" onChange={(event) => void openJournal(event.target.value)}>
            <option value="" disabled>{journal.files.length === 0 ? t("No journals") : t("Open…")}</option>
            {journal.files.map((file) => <option key={file} value={file}>{file}</option>)}
          </select>
        )}
        <input ref={chooser} type="file" accept=".js,.py,text/javascript,text/x-python" className="hidden" onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void openJournalFile(file);
        }} />
        <div className="flex overflow-hidden rounded-[var(--radius-field)] bg-[var(--inset)]" style={{ height: AREA }}>
          <div ref={gutter} className={`${CODE} w-11 shrink-0 select-none overflow-hidden py-1 text-[var(--dim)]`}>
            {lines.map((_, index) => {
              const number = index + 1;
              const on = journal.breakpoints.includes(number);
              return (
                <button key={number} type="button" tabIndex={-1} aria-label={`Line ${number}`} aria-pressed={on} onClick={() => toggleBreakpoint(number)}
                  className={`flex h-[18px] w-full items-center justify-end gap-1 pr-1.5 ${paused?.line === number ? "text-[var(--text)]" : ""}`}>
                  <span className={`size-2 shrink-0 rounded-full ${on ? "bg-[var(--error)]" : ""}`} />
                  {number}
                </button>
              );
            })}
          </div>
          <div className="relative min-w-0 flex-1">
            <span ref={measure} aria-hidden className={`${CODE} invisible absolute whitespace-pre`}>0000000000</span>
            {paused && <div aria-label="Current Line" className="pointer-events-none absolute inset-x-0 bg-[var(--copper-soft)]" style={{ top: PAD + (paused.line - 1) * LINE - scroll.top, height: LINE }} />}
            <pre aria-hidden className={`${CODE} pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre py-1 pr-2 text-[var(--text)]`}>
              <code data-colours="" className="block" style={{ transform: `translate(${-scroll.left}px, ${-scroll.top}px)` }}>
                {highlight(journal.source, journal.language).map((token, index) => (token.kind === "plain" ? token.text : <span key={index} data-kind={token.kind} className={COLOUR[token.kind]}>{token.text}</span>))}
              </code>
            </pre>
            <textarea
              ref={area}
              aria-label="Journal"
              spellCheck={false}
              wrap="off"
              className={`${CODE} relative size-full resize-none bg-transparent py-1 pr-2 text-transparent outline-none [caret-color:var(--text)] selection:bg-[var(--copper-soft)]`}
              value={journal.source}
              readOnly={journal.running}
              onFocus={() => setFocused(true)}
              onBlur={() => (setFocused(false), setPopup(null))}
              onChange={(event) => {
                const { value, selectionStart } = event.target;
                const typed = value.length > journal.source.length ? (value[selectionStart - 1] ?? "") : "";
                editSource(value);
                setCaret(selectionStart);
                if (/[\w$."'`]/.test(typed)) suggest(value, selectionStart, false);
                else setPopup(null);
              }}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
              onMouseDown={() => setPopup(null)}
              onScroll={(event) => {
                const { scrollTop: top, scrollLeft: left } = event.currentTarget;
                if (gutter.current) gutter.current.scrollTop = top;
                setScroll({ top, left });
                setPopup(null);
              }}
              onMouseMove={(event) => {
                const editor = event.currentTarget;
                const box = editor.getBoundingClientRect();
                const row = Math.floor((event.clientY - box.top - PAD + editor.scrollTop) / LINE);
                const column = Math.floor((event.clientX - box.left + editor.scrollLeft) / charWidth);
                const text = lines[row];
                if (text === undefined || column >= text.length) return setHover(null);
                const offset = lines.slice(0, row).reduce((sum, each) => sum + each.length + 1, 0) + column;
                const found = hoverAt(journal.source, offset, types, journal.language);
                setHover(found ? { ...found, x: event.clientX - box.left, y: PAD + (row + 1) * LINE - editor.scrollTop } : null);
              }}
              onMouseLeave={() => setHover(null)}
              onKeyDown={(event) => {
                event.stopPropagation();
                const editor = event.currentTarget;
                if (popup) {
                  const count = popup.items.length;
                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    return setPopup({ ...popup, index: (popup.index + (event.key === "ArrowDown" ? 1 : count - 1)) % count });
                  }
                  if (event.key === "Enter" || event.key === "Tab") {
                    event.preventDefault();
                    const item = popup.items[popup.index];
                    return item && accept(item);
                  }
                  if (event.key === "Escape") {
                    event.preventDefault();
                    return setPopup(null);
                  }
                }
                if (event.key === " " && event.ctrlKey) {
                  event.preventDefault();
                  return suggest(editor.value, editor.selectionStart, true);
                }
                if (event.key !== "Tab") return;
                event.preventDefault();
                const { selectionStart: start, selectionEnd: end } = editor;
                editSource(`${editor.value.slice(0, start)}  ${editor.value.slice(end)}`);
                requestAnimationFrame(() => editor.setSelectionRange(start + 2, start + 2));
              }}
            />
            {popup && (
              <div className={`${BOX} w-80 overflow-hidden`} style={{ left: Math.max(0, popup.x), ...(popup.y > AREA - 170 ? { bottom: AREA - popup.y + 2 } : { top: popup.y + LINE + 2 }) }}>
                <div role="listbox" aria-label="Completions" className={`${CODE} max-h-36 overflow-y-auto py-0.5`}>
                  {popup.items.map((item, index) => (
                    <div key={item.label} role="option" aria-selected={index === popup.index} aria-label={item.label}
                      ref={index === popup.index ? (node) => node?.scrollIntoView({ block: "nearest" }) : undefined}
                      onMouseDown={(event) => (event.preventDefault(), accept(item))}
                      className={`cursor-default truncate px-2 ${index === popup.index ? "bg-[var(--copper-soft)]" : ""}`}>
                      {item.label}
                    </div>
                  ))}
                </div>
                {(popup.items[popup.index]?.detail || popup.items[popup.index]?.doc) && (
                  <div className="border-t border-[var(--hairline)] px-2 py-1">
                    <div className={`${CODE} break-words text-[var(--muted)]`}>{popup.items[popup.index]?.detail}</div>
                    {popup.items[popup.index]?.doc && <div className="text-[var(--dim)]">{popup.items[popup.index]?.doc}</div>}
                  </div>
                )}
              </div>
            )}
            {signature && (
              <div role="tooltip" aria-label="Signature" className={`${BOX} ${CODE} max-w-[90%] px-2 py-0.5`}
                style={{ left: Math.max(0, caretAt.x - 40), ...(caretAt.y > 40 ? { bottom: AREA - caretAt.y + 2 } : { top: caretAt.y + LINE + 2 }) }}>
                <Signature text={signature.method.signature} param={signature.method.params[signature.argument]} />
                {signature.method.doc && <div className="[font-family:var(--font-ui)] text-[var(--dim)]">{signature.method.doc}</div>}
              </div>
            )}
            {hover && !popup && (
              <div role="tooltip" aria-label="Documentation" className={`${BOX} pointer-events-none max-w-[90%] px-2 py-1`} style={{ left: Math.max(0, hover.x - 20), top: hover.y + 2 }}>
                <div className={`${CODE} break-words`}>{hover.signature}</div>
                {hover.doc && <div className="text-[var(--dim)]">{hover.doc}</div>}
              </div>
            )}
          </div>
        </div>
        <div className="flex h-32 gap-2">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[var(--radius-field)] bg-[var(--inset)]">
            <pre aria-label="Output" className={`${CODE} min-h-0 flex-1 overflow-auto whitespace-pre-wrap px-2 py-1 text-[var(--muted)]`}>
              {journal.output.join("\n")}
            </pre>
            <label className={`${CODE} flex items-center gap-1 border-t border-[var(--hairline)] px-2`}>
              <span aria-hidden className="text-[var(--dim)]">&gt;</span>
              <input
                aria-label="Console"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent py-0.5 text-[var(--text)] outline-none"
                value={line}
                readOnly={journal.running || doc === null}
                onChange={(event) => (setLine(event.target.value), setRecall(null))}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  const { history } = journal;
                  if (event.key === "Enter" && !journal.running) {
                    void runConsole(line);
                    setLine("");
                    setRecall(null);
                  } else if (event.key === "ArrowUp" && history.length > 0) {
                    event.preventDefault();
                    const index = recall === null ? history.length - 1 : Math.max(0, recall - 1);
                    setRecall(index);
                    setLine(history[index] ?? "");
                  } else if (event.key === "ArrowDown" && recall !== null) {
                    event.preventDefault();
                    const index = recall + 1;
                    setRecall(index < history.length ? index : null);
                    setLine(history[index] ?? "");
                  }
                }}
              />
            </label>
          </div>
          {journal.debugging && (
            <div aria-label="Variables" className={`${CODE} w-52 shrink-0 overflow-auto rounded-[var(--radius-field)] bg-[var(--inset)] px-2 py-1`}>
              {(paused?.locals ?? []).map(([name, value]) => (
                <div key={name} className="flex gap-2">
                  <span className="shrink-0 text-[var(--text)]">{name}</span>
                  <span className="truncate text-[var(--muted)]" title={value}>{value}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
