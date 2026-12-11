// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { language, t } from "../i18n/i18n";
import { useEffect, useRef, type ReactNode } from "react";

import { store, useApp } from "../app/store";
import { resolveLink, type Block, type Inline } from "../help/markdown";
import { helpIndex as englishHelp, showHelp, shownHelp, stepHelp } from "../help/open";
import { INDEX_PAGE, type HelpLocation } from "../help/route";
import { searchHelp, shotOf, shownAnchor } from "../help/search";
import { Icon } from "./icons";

const QUIET = "flex size-6 shrink-0 items-center justify-center rounded-[var(--radius-field)] text-[var(--dim)] enabled:hover:bg-[var(--chip)] enabled:hover:text-[var(--text)] disabled:opacity-35";

/** Typing replaces the search shown rather than adding a place per letter to Back. */
function typeSearch(text: string): void {
  const help = store.get().help;
  const current = help?.history[help.at];
  if (!help || !current || !("search" in current)) return showHelp({ search: text });
  const history = [...help.history];
  history[help.at] = { search: text };
  store.set({ help: { ...help, history } });
}

function Inlines({ nodes, page }: { nodes: Inline[]; page: string }): ReactNode {
  return nodes.map((node, index) => {
    if (node.t === "text") return node.v;
    if (node.t === "code") return <code key={index} className="rounded-[var(--radius-field)] bg-[var(--inset)] px-1 text-[12px] [font-family:var(--font-mono)]">{node.v}</code>;
    if (node.t === "strong") return <strong key={index} className="font-semibold">{<Inlines nodes={node.c} page={page} />}</strong>;
    if (node.t === "em") return <em key={index}>{<Inlines nodes={node.c} page={page} />}</em>;
    if (node.t === "image") return <Shot key={index} src={node.src} alt={node.alt} />;
    const target = resolveLink(page, node.href);
    if (!target) return <Inlines key={index} nodes={node.c} page={page} />;
    return (
      <button key={index} type="button" onClick={() => showHelp(target)} className="text-left text-[var(--copper)] underline decoration-[var(--copper)]/40 underline-offset-2 hover:decoration-[var(--copper)]">
        <Inlines nodes={node.c} page={page} />
      </button>
    );
  });
}

/** A shot of the visual bench; one not copied into the help yet is a frame that says so. */
function Shot({ src, alt }: { src: string; alt: string }) {
  const shot = shotOf(shownHelp(), src, language());
  if (!shot)
    return (
      <span data-missing-shot={src} className="my-1 flex h-24 w-full flex-col items-center justify-center gap-1 rounded-[var(--radius-group)] border border-dashed border-[var(--hairline)] text-center text-[11px] text-[var(--dim)]">
        <Icon name="namedView" size={18} />
        {alt || t("Picture to come")}
      </span>
    );
  return <img src={new URL(`help/${shot}`, document.baseURI).href} alt={alt} className="my-1 block w-full rounded-[var(--radius-group)] border border-[var(--hairline)]" />;
}

function Blocks({ blocks, page, target }: { blocks: Block[]; page: string; target?: string }) {
  return blocks.map((block, index) => {
    if (block.t === "heading") {
      const size = block.level === 1 ? "text-[17px] font-semibold" : block.level === 2 ? "mt-2 text-[14px] font-semibold" : "mt-1 text-[13px] font-semibold";
      const aimed = block.anchor === target && block.level > 1;
      return (
        <h3 key={index} id={`help-${block.anchor}`} data-target={aimed || undefined} className={`${size} scroll-mt-2 ${aimed ? "rounded-[var(--radius-field)] bg-[var(--copper-soft)] px-1 text-[var(--copper)]" : ""}`}>
          <Inlines nodes={block.c} page={page} />
        </h3>
      );
    }
    if (block.t === "para") return <p key={index}><Inlines nodes={block.c} page={page} /></p>;
    if (block.t === "list") {
      const items = block.items.map((item, at) => <li key={at}><Inlines nodes={item} page={page} /></li>);
      return block.ordered ? <ol key={index} className="list-decimal pl-5">{items}</ol> : <ul key={index} className="list-disc pl-5">{items}</ul>;
    }
    if (block.t === "pre")
      return (
        <pre key={index} data-lang={block.lang || undefined} className="overflow-x-auto rounded-[var(--radius-field)] border border-[var(--hairline)] px-2 py-1 font-mono text-[11px] leading-snug">
          <code>{block.text}</code>
        </pre>
      );
    return (
      <table key={index} className="w-full border-collapse text-[12px]">
        <thead>
          <tr>{block.head.map((cell, at) => <th key={at} className="border-b border-[var(--hairline)] px-1 py-0.5 text-left font-semibold"><Inlines nodes={cell} page={page} /></th>)}</tr>
        </thead>
        <tbody>
          {block.rows.map((row, at) => (
            <tr key={at}>{row.map((cell, column) => <td key={column} className="border-b border-[var(--hairline)] px-1 py-0.5 align-top"><Inlines nodes={cell} page={page} /></td>)}</tr>
          ))}
        </tbody>
      </table>
    );
  });
}

function Results({ location }: { location: Extract<HelpLocation, { search: string }> }) {
  const hits = searchHelp(shownHelp(), location.search);
  return (
    <>
      {location.note && <p data-testid="help-note" className="rounded-[var(--radius-group)] bg-[var(--surface)] p-2">{location.note}</p>}
      <p className="text-[12px] text-[var(--dim)]">{location.search.trim() === "" ? t("Type words to search every page.") : hits.length === 0 ? `No page has "${location.search}" yet.` : `${hits.length} ${hits.length === 1 ? "page" : "pages"} for "${location.search}"`}</p>
      <ul aria-label="Search results" className="flex flex-col gap-1">
        {hits.map((hit) => (
          <li key={hit.page.id}>
            <button type="button" onClick={() => showHelp({ page: hit.page.id })} className="flex w-full flex-col rounded-[var(--radius-group)] px-1.5 py-1 text-left hover:bg-[var(--chip)]">
              <span className="font-semibold text-[var(--copper)]">{hit.page.title}</span>
              {hit.quote && <span className="line-clamp-2 text-[12px] text-[var(--muted)]">{hit.quote}</span>}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => showHelp({ page: INDEX_PAGE })} className="self-start text-[12px] text-[var(--copper)] underline underline-offset-2">
        {t("All pages")}
      </button>
    </>
  );
}

/**
 * The help, a column on the side of the graphics window away from the navigators: the dialogs open
 * at the navigators' side, at a place kept in window coordinates, and would cover a column there.
 */
export function HelpPanel() {
  const help = useApp("help");
  // `preferences` holds the language too: a change of it shows the pages again in the new one.
  const right = useApp("preferences").resourceBarSide === "right";
  const helpIndex = shownHelp();
  const body = useRef<HTMLDivElement>(null);
  const location = help?.history[help.at];
  const page = location && "page" in location ? (helpIndex.pages.find((other) => other.id === location.page) ?? helpIndex.pages.find((other) => other.id === INDEX_PAGE)) : undefined;
  const anchor = location && "page" in location && location.anchor && page ? shownAnchor(englishHelp, helpIndex, page.id, location.anchor) : undefined;
  useEffect(() => {
    const scroller = body.current;
    if (!scroller) return;
    const heading = anchor ? scroller.querySelector<HTMLElement>(`#help-${CSS.escape(anchor)}`) : null;
    if (heading) heading.scrollIntoView({ block: "start" });
    else scroller.scrollTop = 0;
  }, [help?.at, help?.history, anchor]);
  if (!help || !location) return null;
  const search = "search" in location ? location.search : "";
  return (
    <aside
      role="complementary"
      aria-label="Help"
      data-help-page={page?.id}
      data-help-anchor={anchor}
      onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), store.set({ help: null }))}
      className={`flex w-[360px] shrink-0 flex-col bg-[var(--panel)] text-[13px] ${right ? "border-r" : "border-l"} border-[var(--border)]`}
    >
      <div className="flex items-center gap-0.5 border-b border-[var(--hairline)] px-1.5 py-1">
        <button type="button" aria-label="Help Back" title={t("Back")} disabled={help.at === 0} onClick={() => stepHelp(-1)} className={QUIET}>
          <span className="rotate-90"><Icon name="chevronDown" size={14} /></span>
        </button>
        <button type="button" aria-label="Help Forward" title={t("Forward")} disabled={help.at >= help.history.length - 1} onClick={() => stepHelp(1)} className={QUIET}>
          <span className="-rotate-90"><Icon name="chevronDown" size={14} /></span>
        </button>
        <button type="button" aria-label="Help Index" title={t("All pages")} onClick={() => showHelp({ page: INDEX_PAGE })} className={QUIET}>
          <Icon name="help" size={14} />
        </button>
        <input
          aria-label="Search Help"
          type="search"
          placeholder={t("Search help")}
          value={search}
          onChange={(event) => typeSearch(event.target.value)}
          className="mx-1 h-6 min-w-0 flex-1 rounded-[var(--radius-field)] border border-transparent bg-[var(--inset)] px-2 text-[12px] outline-none focus:border-[var(--copper)]"
        />
        <button type="button" aria-label="Close Help" title={t("Close")} onClick={() => store.set({ help: null })} className={QUIET}>
          <Icon name="cancel" size={14} />
        </button>
      </div>
      <div ref={body} className="flex min-h-0 flex-1 select-text flex-col gap-2 overflow-y-auto px-3 py-2.5 leading-snug">
        {"search" in location ? <Results location={location} /> : page ? <Blocks blocks={page.blocks} page={page.id} target={anchor} /> : <p>{t("The help pages are missing from this build.")}</p>}
        {page && page.related.length > 0 && (
          <p className="mt-2 border-t border-[var(--hairline)] pt-2 text-[12px] text-[var(--dim)]">
            {t("See also:")}{" "}
            {page.related.map((id, index) => {
              const other = helpIndex.pages.find((candidate) => candidate.commands.includes(id) || candidate.id === `commands/${id}`);
              return (
                <span key={id}>
                  {index > 0 && ", "}
                  {other ? (
                    <button type="button" onClick={() => showHelp({ page: other.id })} className="text-[var(--copper)] underline underline-offset-2">{other.title}</button>
                  ) : (
                    <button type="button" onClick={() => showHelp({ search: id.replace(/-/g, " ") })} className="underline underline-offset-2">{id.replace(/-/g, " ")}</button>
                  )}
                </span>
              );
            })}
          </p>
        )}
      </div>
    </aside>
  );
}
