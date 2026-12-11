// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The Assistant: a conversation with a language model that acts on the part, docked beside the graphics window.
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";

import * as app from "../app/controller";
import { store, useApp } from "../app/store";
import { desktop } from "../desktop";
import { t } from "../i18n/i18n";
import { createChat, DEFAULT_MAX_TOOL_CALLS, type Chat, type ChatToolCall, type ChatTurn } from "../llm/chat";
import { activeProfile, hostName, type LlmProfile, type LlmProfilePatch, type LlmSettings, type LlmSettingsPatch, type LlmShell, shellCompleter } from "../llm/completer";
import { endpointPlace, type EndpointPlace } from "../llm/endpoint";
import type { LlmFormat } from "../llm/wire";
import { answeredByText, ASSISTANT_LAYOUT, type AssistantLayout, callChange, callMark, callSummary, clampAssistantWidth, endpointBadge, endStatus, modelLabel, modelMenu, profileName, readAssistantLayout, sendsOnKey } from "../llm/panelModel";
import type { LlmToolSet } from "../llm/types";
import { setShareSelection, windowChanged, windowDoc, windowSelection, windowTools } from "../llm/window";
import { Block, BOXED_INPUT, BUTTON_PRIMARY, BUTTON_SECONDARY, Check, Choice, Dialog, DialogButtons, Field, fieldBox, INPUT, MENU_CARD, MENU_HEADING, Problem } from "./Dialog";
import { Icon } from "./icons";

const KEY = "monge3d.assistant";
const RUNNING = "Assistant running";
const QUIET = "flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-field)] text-[var(--muted)] enabled:hover:bg-[var(--chip)] enabled:hover:text-[var(--text)] disabled:opacity-35";
const CHIP = "max-w-full truncate rounded-[var(--radius-field)] bg-[var(--copper-soft)] px-1.5 py-0.5 text-[11px] text-[var(--copper)] [font-family:var(--font-mono)]";

const shell: LlmShell | undefined = desktop?.llm;
/** The panel and its entries exist only in the desktop shell, which holds the endpoint. */
export const assistantAvailable = shell !== undefined;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function storedLayout(): AssistantLayout {
  try {
    return readAssistantLayout(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return ASSISTANT_LAYOUT;
  }
}

let layout = storedLayout();
setShareSelection(layout.sendSelection);
const layoutListeners = new Set<() => void>();

export function setAssistantLayout(patch: Partial<AssistantLayout>, keep = true): void {
  layout = { ...layout, ...patch, width: clampAssistantWidth(patch.width ?? layout.width, window.innerWidth - 360) };
  setShareSelection(layout.sendSelection);
  for (const listener of layoutListeners) listener();
  if (!keep) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(layout));
  } catch {
    // Storage refused (private window, blocked site data): the layout lasts for the session only.
  }
}

export const toggleAssistant = (): void => setAssistantLayout({ open: !layout.open });

export function useAssistantLayout(): AssistantLayout {
  return useSyncExternalStore(
    (listener) => {
      layoutListeners.add(listener);
      return () => layoutListeners.delete(listener);
    },
    () => layout,
  );
}

let settings: LlmSettings | null = null;
/** The models each profile listed, kept for the session; null when it listed none. */
const listedModels = new Map<string, string[] | null>();
let version = 0;
const chatListeners = new Set<() => void>();
const bump = () => {
  version += 1;
  for (const listener of chatListeners) listener();
};
const useChatVersion = () =>
  useSyncExternalStore(
    (listener) => {
      chatListeners.add(listener);
      return () => chatListeners.delete(listener);
    },
    () => version,
  );

async function loadSettings(): Promise<void> {
  if (!shell) return;
  try {
    settings = await shell.settings();
  } catch (error) {
    store.set({ status: `Assistant: ${messageOf(error)}` });
  }
  bump();
}

/** Each rejects with the reason the shell refuses a value. */
async function saveSettings(patch: LlmSettingsPatch): Promise<LlmSettings> {
  if (!shell) throw new Error("no endpoint");
  settings = await shell.setSettings(patch);
  bump();
  return settings;
}

async function saveProfile(id: string | null, patch: LlmProfilePatch): Promise<LlmSettings> {
  if (!shell) throw new Error("no endpoint");
  const was = settings?.profiles.find((each) => each.id === id);
  settings = await shell.setProfile(id, patch);
  const now = settings.profiles.find((each) => each.id === id);
  if (id !== null && (was?.address !== now?.address || was?.format !== now?.format || was?.keySet !== now?.keySet)) listedModels.delete(id);
  bump();
  return settings;
}

async function removeProfile(id: string): Promise<LlmSettings> {
  if (!shell) throw new Error("no endpoint");
  settings = await shell.deleteProfile(id);
  listedModels.delete(id);
  bump();
  return settings;
}

/** Send Views as Images off, `render_view` is withdrawn from the model. */
const panelTools: LlmToolSet = {
  get definitions() {
    const all = windowTools().definitions;
    return layout.sendViews ? all : all.filter((each) => each.name !== "render_view");
  },
  call(name, args) {
    if (!layout.sendViews && name === "render_view") return Promise.resolve({ content: [{ type: "text", text: "no tool render_view" }], isError: true });
    return windowTools().call(name, args);
  },
  track: (ledger) => windowTools().track?.(ledger),
};

let chat: Chat | null = null;
function theChat(): Chat | null {
  if (!shell) return null;
  chat ??= createChat({
    completer: shellCompleter(shell),
    tools: panelTools,
    engine: app.engine,
    doc: windowDoc,
    maxToolCalls: () => settings?.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS,
    changed: windowChanged,
    onChange: bump,
  });
  return chat;
}

/** The words of each selected entity sent, by persistent name, for the chips of the user's messages. */
const sentLabels = new Map<string, string>();

async function send(text: string, selection: { name: string; label: string }[]): Promise<void> {
  const conversation = theChat();
  if (!conversation || conversation.running || text.trim() === "") return;
  for (const each of selection) sentLabels.set(each.name, each.label);
  store.set({ status: RUNNING });
  try {
    const turn = await conversation.send(text.trim(), { selection: selection.map((each) => each.name) });
    const said = endStatus(turn);
    if (said) store.set({ status: said });
    else if (store.get().status === RUNNING) store.set({ status: "" });
  } catch (error) {
    store.set({ status: `Assistant: ${messageOf(error)}` });
  }
}

function Badge({ place, model }: { place: EndpointPlace; model?: string }) {
  const local = place === "local";
  return (
    <span data-endpoint={place} className={`flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden rounded-full px-2 py-0.5 text-[11px] [font-family:var(--font-mono)] ${local ? "bg-[var(--ok)]/15 text-[var(--ok)]" : "bg-[var(--copper-soft)] text-[var(--copper)]"}`}>
      <span className={`size-1.5 shrink-0 rounded-full ${local ? "bg-[var(--ok)]" : "bg-[var(--copper)]"}`} />
      <span className="min-w-0 truncate">{model ? `${local ? t("Local") : t("External")} · ${modelLabel(model)}` : local ? t("Local") : t("External")}</span>
    </span>
  );
}

function Grip({ right }: { right: boolean }) {
  const { width } = useAssistantLayout();
  // Unless the resource bar took the right side the panel is right of the view; dragging towards the view widens it.
  const grow = right ? 1 : -1;
  const start = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = layout.width;
    const move = (moved: PointerEvent) => setAssistantLayout({ width: startWidth + grow * (moved.clientX - startX) }, false);
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      setAssistantLayout({});
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };
  return (
    <div
      role="separator"
      aria-label="Resize Assistant"
      aria-orientation="vertical"
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={start}
      onDoubleClick={() => setAssistantLayout({ width: ASSISTANT_LAYOUT.width })}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        event.stopPropagation();
        setAssistantLayout({ width: layout.width + (event.key === "ArrowLeft" ? -16 : 16) * grow });
      }}
      className={`absolute inset-y-0 ${right ? "-right-1" : "-left-1"} z-10 w-2 cursor-col-resize hover:bg-[var(--accent)]/30 focus-visible:bg-[var(--accent)]/30 focus-visible:outline-none`}
    />
  );
}

function CallRow({ call, first }: { call: ChatToolCall; first: boolean }) {
  const [open, setOpen] = useState(false);
  const mark = callMark(call);
  const change = callChange(call);
  const summary = callSummary(call);
  const row = (
    <>
      <span className={`flex w-3 shrink-0 justify-center ${mark === "done" ? "text-[var(--ok)]" : mark === "error" ? "text-[var(--error)]" : "text-[var(--copper)]"}`}>
        {mark === "running" ? <span className="size-1.5 animate-pulse rounded-full bg-current" /> : <Icon name={mark === "done" ? "ok" : "warning"} size={12} />}
      </span>
      <span className="shrink-0">{call.name}</span>
      <span className="ml-auto min-w-0 truncate text-[var(--dim)]">{mark === "running" ? "…" : summary}</span>
      {change !== null && (
        <span className={`shrink-0 text-[var(--dim)] ${open ? "" : "-rotate-90"}`}>
          <Icon name="chevronDown" size={12} />
        </span>
      )}
    </>
  );
  const edge = first ? "" : "border-t border-[var(--hairline)]";
  return (
    <div data-call={call.name} data-mark={mark}>
      {change === null ? (
        <div className={`flex items-center gap-2 px-2 py-1.5 text-[var(--muted)] ${edge}`}>{row}</div>
      ) : (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`flex w-full items-center gap-2 px-2 py-1.5 text-left text-[var(--text)] hover:bg-[var(--chip)] ${edge}`}>
          {row}
        </button>
      )}
      {open && change !== null && (
        <pre aria-label="Change" className="select-text overflow-x-auto whitespace-pre-wrap border-t border-[var(--hairline)] bg-[var(--inset)] py-1.5 pl-7 pr-2 leading-snug">
          {change.split("\n").map((line, index) => (
            <div key={index} className={line.startsWith("-") ? "text-[var(--dim)]" : line.startsWith("+") ? "text-[var(--text)]" : "text-[var(--muted)]"}>
              {line}
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

function TurnActions({ conversation, turn }: { conversation: Chat; turn: ChatTurn }) {
  const changes = useChatVersion();
  const document = useApp("document");
  const [undoable, setUndoable] = useState(false);
  useEffect(() => {
    let live = true;
    void conversation.canUndoTurn(turn).then((can) => live && setUndoable(can), () => live && setUndoable(false));
    return () => {
      live = false;
    };
  }, [conversation, turn, changes, document]);
  if (turn.status === "running" || turn.undone) return null;
  const editable = turn.created.flatMap((made) => {
    const found = document?.features.find((each) => each.id === made.id);
    return found && app.hasDialog(found) ? [found] : [];
  });
  if (!undoable && editable.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {undoable && (
        <button type="button" aria-label="Undo Turn" onClick={() => void conversation.undoTurn(turn)} className={BUTTON_SECONDARY}>
          {t("Undo Turn")}
        </button>
      )}
      {editable.map((found) => (
        <button key={found.id} type="button" onClick={() => app.editFeature(found.id, false)} className={`${BUTTON_SECONDARY} text-[var(--copper)]`}>
          {t("Edit {name}", { name: app.featureLabel(found) })}
        </button>
      ))}
    </div>
  );
}

function Turn({ conversation, turn }: { conversation: Chat; turn: ChatTurn }) {
  return (
    <div data-turn={turn.id} data-status={turn.status} className="flex flex-col gap-2">
      <div className="flex max-w-[85%] flex-col gap-1.5 self-end rounded-[var(--radius-menu)_var(--radius-menu)_var(--radius-field)_var(--radius-menu)] bg-[var(--chip)] px-2.5 py-2">
        {turn.selection.length > 0 && (
          <span className="flex flex-wrap gap-1">
            {turn.selection.map((name) => (
              <span key={name} title={name} className={CHIP}>
                {sentLabels.get(name) ?? name}
              </span>
            ))}
          </span>
        )}
        <span className="select-text whitespace-pre-wrap leading-snug">{turn.text}</span>
      </div>
      {turn.calls.length > 0 && (
        <div aria-label="Tool Calls" className="overflow-hidden rounded-[var(--radius-group)] border border-[var(--hairline)] text-[11.5px] [font-family:var(--font-mono)]">
          {turn.calls.map((call, index) => (
            <CallRow key={`${call.id}-${index}`} call={call} first={index === 0} />
          ))}
        </div>
      )}
      {turn.reply && <p className="select-text whitespace-pre-wrap leading-normal">{turn.reply}</p>}
      {turn.by && <span aria-label="Answered By" title={turn.by.model ? `${turn.by.profile} · ${turn.by.model}` : undefined} className="-mt-1 min-w-0 truncate text-[10.5px] text-[var(--dim)] [font-family:var(--font-mono)]">{answeredByText(turn.by)}</span>}
      {turn.error && <p className="select-text text-xs text-[var(--error)] [font-family:var(--font-mono)]">{turn.error}</p>}
      <TurnActions conversation={conversation} turn={turn} />
    </div>
  );
}

function Transcript({ conversation }: { conversation: Chat }) {
  const changes = useChatVersion();
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [changes]);
  return (
    <div ref={scroller} aria-label="Conversation" className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-3.5">
      {conversation.turns.map((turn) => (
        <Turn key={turn.id} conversation={conversation} turn={turn} />
      ))}
    </div>
  );
}

function Composer({ conversation }: { conversation: Chat }) {
  useChatVersion();
  const [text, setText] = useState("");
  const selection = useApp("selection");
  // Chips removed count for the selection they were removed from only.
  const [dropped, setDropped] = useState<{ of: unknown; names: readonly string[] }>({ of: null, names: [] });
  useApp("names");
  useApp("document");
  const { sendSelection } = useAssistantLayout();
  const removed = dropped.of === selection ? dropped.names : [];
  const chips = sendSelection ? windowSelection().filter((each) => !removed.includes(each.name)) : [];
  const running = conversation.running;
  const submit = () => {
    if (running || text.trim() === "") return;
    void send(text, chips);
    setText("");
    setDropped({ of: null, names: [] });
  };
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-[var(--hairline)] px-3 pb-3 pt-2.5">
      {chips.length > 0 && (
        <div aria-label="Selection Sent" className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <span key={chip.name} title={chip.name} className={`${CHIP} flex items-center gap-1`}>
              <span className="truncate">{chip.label}</span>
              <button type="button" aria-label={`Remove ${chip.label}`} onClick={() => setDropped({ of: selection, names: [...removed, chip.name] })} className="shrink-0 hover:text-[var(--text)]">
                <Icon name="cancel" size={10} />
              </button>
            </span>
          ))}
        </div>
      )}
      <textarea
        aria-label="Message"
        placeholder={t("Message")}
        rows={2}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (!sendsOnKey({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing })) return;
          event.preventDefault();
          submit();
        }}
        className="w-full resize-none select-text rounded-[var(--radius-group)] border border-[var(--hairline)] bg-[var(--inset)] px-2.5 py-2 text-[13px] text-[var(--text)] outline-none focus:border-[var(--copper)]"
      />
      <div className="flex justify-end gap-1.5">
        <button type="button" aria-label="Stop" disabled={!running} onClick={() => conversation.stop()} className={BUTTON_SECONDARY}>
          {t("Stop")}
        </button>
        <button type="button" aria-label="Send" disabled={running || text.trim() === ""} onClick={submit} className={BUTTON_PRIMARY}>
          {t("Send ↵")}
        </button>
      </div>
    </div>
  );
}

/** The models a profile lists, or null when it lists none: Model is then typed. */
async function fetchModels(id: string, fresh = false): Promise<string[] | null> {
  if (!fresh && listedModels.has(id)) return listedModels.get(id) ?? null;
  const answer = await shell?.listModels(id).catch((error: unknown) => ({ ok: false as const, error: messageOf(error) }));
  const models = answer?.ok && answer.models.length > 0 ? answer.models : null;
  listedModels.set(id, models);
  bump();
  return models;
}

function ModelSwitch({ disabled }: { disabled: boolean }) {
  useChatVersion();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    for (const profile of settings?.profiles ?? []) if (profile.address && !listedModels.has(profile.id)) void fetchModels(profile.id);
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);
  const badge = endpointBadge(settings);
  if (!badge) return null;
  const choose = (active: string, model: string) => {
    setOpen(false);
    void saveSettings({ active, model }).catch((error: unknown) => store.set({ status: `Assistant: ${messageOf(error)}` }));
  };
  return (
    <div ref={box} className="relative min-w-0 shrink">
      <button type="button" aria-label="Model" aria-haspopup="menu" aria-expanded={open} title={`${badge.name} · ${badge.model}`} disabled={disabled} onClick={() => setOpen(!open)} className="flex min-w-0 max-w-full items-center gap-0.5 rounded-full text-[var(--dim)] enabled:hover:text-[var(--text)] disabled:opacity-60">
        <Badge place={badge.place} model={badge.model} />
        <span className="shrink-0"><Icon name="chevronDown" size={11} /></span>
      </button>
      {open && (
        <div role="menu" aria-label="Models" className={`absolute right-0 top-full z-30 mt-1 max-h-80 w-64 max-w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto p-1 text-[12px] ${MENU_CARD}`}>
          {modelMenu(settings, listedModels).map((entry) => (
            <div key={entry.id} role="group" aria-label={entry.name || t("Endpoint")} className="pb-1">
              <div className={`${MENU_HEADING} flex items-center gap-1.5 px-2 pb-0.5 pt-1.5`}>
                <span className={`size-1.5 shrink-0 rounded-full ${entry.place === "local" ? "bg-[var(--ok)]" : "bg-[var(--copper)]"}`} />
                <span className="min-w-0 truncate" title={entry.name || undefined}>{entry.name || t("Endpoint")}</span>
              </div>
              {entry.models.map((model) => {
                const current = entry.id === settings?.active && model === settings.model;
                return (
                  <button
                    key={model}
                    type="button"
                    role="menuitemradio"
                    aria-checked={current}
                    title={model}
                    onClick={() => choose(entry.id, model)}
                    className={`flex w-full min-w-0 items-center gap-1.5 rounded-[var(--radius-field)] px-2 py-1 text-left [font-family:var(--font-mono)] hover:bg-[var(--chip)] ${current ? "text-[var(--copper)]" : "text-[var(--text)]"}`}
                  >
                    <span className="flex w-3 shrink-0 justify-center">{current && <Icon name="ok" size={11} />}</span>
                    <span className="min-w-0 truncate">{modelLabel(model)}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

type Tested = { ok: true; latency: number } | { ok: false; error: string };

interface Draft {
  name: string;
  format: LlmFormat;
  address: string;
  model: string;
  /** Typed in this dialog; undefined keeps the one saved. */
  key: string | undefined;
  keySet: boolean;
}

const draftOf = (profile: LlmProfile | undefined): Draft =>
  profile ? { name: profile.name, format: profile.format, address: profile.address, model: profile.model, key: undefined, keySet: profile.keySet } : { name: "", format: "openai", address: "", model: "", key: undefined, keySet: false };

function AssistantSettings({ current, onClose }: { current: LlmSettings; onClose(): void }) {
  useChatVersion();
  const kept = useAssistantLayout();
  const profiles = settings?.profiles ?? current.profiles;
  const [selected, setSelected] = useState(current.active || (current.profiles[0]?.id ?? ""));
  const [draft, setDraft] = useState<Draft>(() => draftOf(current.profiles.find((each) => each.id === selected)));
  const [calls, setCalls] = useState(String(current.maxToolCalls));
  const [sendSelection, setSendSelection] = useState(kept.sendSelection);
  const [sendViews, setSendViews] = useState(kept.sendViews);
  const [tested, setTested] = useState<Tested | null>(null);
  const [testing, setTesting] = useState(false);
  const [problem, setProblem] = useState("");
  const viewsOffered = windowTools().definitions.some((each) => each.name === "render_view");
  const place = endpointPlace(draft.address);
  const limit = Number(calls);
  const complete = Number.isInteger(limit) && limit >= 1;
  const edit = (patch: Partial<Draft>) => setDraft((was) => ({ ...was, ...patch }));
  const models = selected ? listedModels.get(selected) : null;

  useEffect(() => {
    if (selected && profiles.find((each) => each.id === selected)?.address) void fetchModels(selected);
  }, [selected]);

  const failed = (error: unknown) => {
    setProblem(messageOf(error));
    return false;
  };
  const saveDraft = async (): Promise<boolean> => {
    if (!selected) return true;
    try {
      const { key } = draft;
      const saved = await saveProfile(selected, { name: draft.name.trim(), format: draft.format, address: draft.address.trim(), model: draft.model.trim(), ...(key !== undefined ? { key } : {}) });
      edit({ key: undefined, keySet: saved.profiles.find((each) => each.id === selected)?.keySet ?? false });
      setProblem("");
      return true;
    } catch (error) {
      return failed(error);
    }
  };
  const show = (id: string, all: readonly LlmProfile[]) => {
    setSelected(id);
    setDraft(draftOf(all.find((each) => each.id === id)));
    setTested(null);
  };
  const select = async (id: string) => {
    if (id !== selected && (await saveDraft())) show(id, settings?.profiles ?? []);
  };
  const create = async () => {
    if (!(await saveDraft())) return;
    try {
      const all = (await saveProfile(null, {})).profiles;
      show(all.at(-1)?.id ?? "", all);
    } catch (error) {
      failed(error);
    }
  };
  const remove = async () => {
    try {
      const left = await removeProfile(selected);
      show(left.active || (left.profiles[0]?.id ?? ""), left.profiles);
    } catch (error) {
      failed(error);
    }
  };
  const test = async () => {
    setTesting(true);
    setTested(null);
    if (await saveDraft()) {
      setTested((await shell?.test(selected).catch((error: unknown) => ({ ok: false as const, error: messageOf(error) }))) ?? null);
      void fetchModels(selected, true);
    }
    setTesting(false);
  };
  const ok = async () => {
    if (!complete || !(await saveDraft())) return;
    try {
      await saveSettings({ maxToolCalls: limit });
    } catch (error) {
      return void failed(error);
    }
    setAssistantLayout({ sendSelection, sendViews });
    onClose();
  };
  const choices = models && (draft.model === "" || models.includes(draft.model) ? models : [draft.model, ...models]);
  const shownName = (profile: LlmProfile) => (profile.id === selected ? profileName(draft) : profileName(profile)) || t("Endpoint");
  return (
    <Dialog title="Assistant Settings" icon="preferences" width={420} onClose={onClose} onSubmit={() => void ok()} footer={<DialogButtons complete={complete} onOk={() => void ok()} onCancel={onClose} />}>
      <Block title="Endpoint">
        <div className="flex items-start gap-1.5 px-1.5">
          <div role="listbox" aria-label="Endpoints" className="flex max-h-32 min-h-14 min-w-0 flex-1 flex-col overflow-y-auto rounded-[var(--radius-field)] bg-[var(--inset)] py-0.5">
            {profiles.map((profile) => {
              const at = endpointPlace(profile.id === selected ? draft.address : profile.address);
              return (
                <button
                  key={profile.id}
                  type="button"
                  role="option"
                  aria-selected={profile.id === selected}
                  onClick={() => void select(profile.id)}
                  title={shownName(profile)}
                  className={`flex w-full min-w-0 shrink-0 items-center gap-1.5 px-2 py-1 text-left text-[13px] ${profile.id === selected ? "bg-[var(--copper-soft)] text-[var(--text)]" : "text-[var(--muted)] hover:bg-[var(--chip)]"}`}
                >
                  <span className={`size-1.5 shrink-0 rounded-full ${at === "local" ? "bg-[var(--ok)]" : at === "external" ? "bg-[var(--copper)]" : "bg-[var(--dim)]"}`} />
                  <span className="min-w-0 truncate">{shownName(profile)}</span>
                  {profile.id === (settings?.active ?? current.active) && <span className="ml-auto shrink-0 text-[var(--dim)]"><Icon name="ok" size={11} /></span>}
                </button>
              );
            })}
          </div>
          <span className="flex shrink-0 flex-col gap-1">
            <button type="button" aria-label="New Endpoint" title={t("New")} onClick={() => void create()} className={QUIET}>
              <Icon name="new" size={14} />
            </button>
            <button type="button" aria-label="Delete Endpoint" title={t("Delete")} disabled={!selected} onClick={() => void remove()} className={QUIET}>
              <Icon name="delete" size={13} />
            </button>
          </span>
        </div>
        {selected && (
          <>
            <Field label="Name">
              <input aria-label="Name" value={draft.name} placeholder={hostName(draft.address.trim())} spellCheck={false} onChange={(event) => edit({ name: event.target.value })} className={`${INPUT} w-56`} />
            </Field>
            <Field label="Format">
              <Choice<LlmFormat> label="Format" value={draft.format} options={[["openai", "OpenAI Compatible"], ["anthropic", "Anthropic"]]} onChange={(format) => edit({ format })} />
            </Field>
            <Field label="Address">
              <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
                <input aria-label="Address" title={draft.address} value={draft.address} spellCheck={false} onChange={(event) => edit({ address: event.target.value })} className={`${INPUT} min-w-0 flex-1 [font-family:var(--font-mono)]`} />
                {place && <span className="shrink-0"><Badge place={place} /></span>}
              </span>
            </Field>
            <Field label="Model">
              {choices ? (
                <select aria-label="Model" title={draft.model} value={draft.model} onChange={(event) => edit({ model: event.target.value })} className={`${INPUT} w-56 min-w-0 max-w-full text-ellipsis [font-family:var(--font-mono)]`}>
                  {draft.model === "" && <option value="" />}
                  {choices.map((each) => (
                    <option key={each} value={each} title={each}>
                      {modelLabel(each)}
                    </option>
                  ))}
                </select>
              ) : (
                <input aria-label="Model" title={draft.model} value={draft.model} spellCheck={false} onChange={(event) => edit({ model: event.target.value })} className={`${INPUT} w-56 [font-family:var(--font-mono)]`} />
              )}
            </Field>
            <Field label="Key">
              <span className="flex items-center gap-1.5">
                <input aria-label="Key" type="password" autoComplete="off" value={draft.key ?? ""} placeholder={draft.keySet ? t("Set@@key") : t("None@@key")} onChange={(event) => edit({ key: event.target.value })} className={`${INPUT} w-40`} />
                {draft.keySet && draft.key === undefined && (
                  <button type="button" aria-label="Remove Key" title={t("Remove Key")} onClick={() => edit({ key: "", keySet: false })} className={QUIET}>
                    <Icon name="delete" size={13} />
                  </button>
                )}
              </span>
            </Field>
            <div className="flex items-center justify-end gap-2 px-1.5">
              {tested && (
                <span aria-label="Test Result" data-ok={tested.ok || undefined} className={`flex min-w-0 items-center gap-1 truncate text-xs [font-family:var(--font-mono)] ${tested.ok ? "text-[var(--ok)]" : "text-[var(--error)]"}`} title={tested.ok ? undefined : tested.error}>
                  {tested.ok && <Icon name="ok" size={12} />}
                  {tested.ok ? t("{ms} ms", { ms: tested.latency }) : tested.error}
                </span>
              )}
              <button type="button" aria-label="Test" disabled={testing || draft.address.trim() === ""} onClick={() => void test()} className={BUTTON_SECONDARY}>
                {t("Test")}
              </button>
            </div>
          </>
        )}
      </Block>
      <Block title="Context">
        <Check label="Send Selection" checked={sendSelection} onChange={setSendSelection} />
        {viewsOffered && <Check label="Send Views as Images" checked={sendViews} onChange={setSendViews} />}
      </Block>
      <Block title="Limits">
        <Field label="Tool Calls per Turn">
          <span className={`${fieldBox(!complete)} w-[7.5rem]`}>
            <input aria-label="Tool Calls per Turn" inputMode="numeric" value={calls} onChange={(event) => setCalls(event.target.value)} className={BOXED_INPUT} />
          </span>
        </Field>
      </Block>
      <Problem text={problem} />
    </Dialog>
  );
}

export function AssistantPanel() {
  const { open, width } = useAssistantLayout();
  useChatVersion();
  const right = useApp("preferences").resourceBarSide === "right";
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    if (open && settings === null) void loadSettings();
  }, [open]);
  const conversation = theChat();
  if (!conversation || !open) return null;
  return (
    <aside role="complementary" aria-label="Assistant" style={{ width }} className={`relative flex shrink-0 flex-col bg-[var(--panel)] text-[13px] ${right ? "border-r" : "border-l"} border-[var(--border)]`}>
      <Grip right={right} />
      <header className="flex h-10 shrink-0 items-center gap-1 border-b border-[var(--hairline)] pl-3.5 pr-1.5">
        <span className="mr-auto shrink-0 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">{t("Assistant")}</span>
        <ModelSwitch disabled={conversation.running} />
        <button
          type="button"
          aria-label="New Conversation"
          title={t("New Conversation")}
          disabled={conversation.running || conversation.turns.length === 0}
          onClick={() => {
            conversation.clear();
            bump();
          }}
          className={QUIET}
        >
          <Icon name="new" size={15} />
        </button>
        <button type="button" aria-label="Assistant Settings" title={t("Assistant Settings")} disabled={settings === null} onClick={() => setSettingsOpen(true)} className={QUIET}>
          <Icon name="preferences" size={15} />
        </button>
        <button type="button" aria-label="Close Assistant" title={t("Close")} onClick={() => setAssistantLayout({ open: false })} className={QUIET}>
          <Icon name="cancel" size={14} />
        </button>
      </header>
      {settings !== null && !activeProfile(settings)?.address ? (
        <div className="flex flex-1 items-center justify-center">
          <button type="button" onClick={() => setSettingsOpen(true)} className={BUTTON_SECONDARY}>
            {t("Settings")}
          </button>
        </div>
      ) : (
        <>
          <Transcript conversation={conversation} />
          <Composer conversation={conversation} />
        </>
      )}
      {settingsOpen && settings !== null && <AssistantSettings current={settings} onClose={() => setSettingsOpen(false)} />}
    </aside>
  );
}
