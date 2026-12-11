// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import "./splash.css";

import { pickQuote, QUOTES, splashLanguage } from "./quotes";
import type { SplashLine } from "./sequence";

export interface SplashView {
  readonly element: HTMLElement;
  show(line: SplashLine, progress: number, ready: boolean): void;
  dispose(): void;
}

// Monge's folding: the M above the ground line and its image folded down beneath it.
const LOGO = `<svg viewBox="0 0 64 64" aria-hidden="true">
  <g fill="none" stroke-linejoin="round" stroke-linecap="square" stroke-width="3.6">
    <path class="m3d-splash-folded" d="M12 36 V56 L22 46 L32 56 L42 46 L52 56 V36" stroke="#c8794a" stroke-opacity=".35"/>
    <path d="M12 28 V8 L22 18 L32 8 L42 18 L52 8 V28" stroke="#c8794a"/>
    <line x1="4" y1="32" x2="60" y2="32" stroke="#e6e3de" stroke-width="1.6"/>
  </g></svg>`;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The startup screen, filling its parent: the turning gear, the name, the quote of index `quoteIndex`, one loading line and the bar. */
export function createSplashView(version: string, quoteIndex: number = pickQuote()): SplashView {
  const root = element("div", "m3d-splash");
  root.setAttribute("role", "status");
  root.setAttribute("aria-label", "Monge3D is starting");
  const stage = element("div", "m3d-splash-stage");
  root.append(stage);

  const canvas = element("canvas", "m3d-splash-gear");
  canvas.width = 900;
  canvas.height = 900;
  canvas.setAttribute("aria-hidden", "true");

  const left = element("div", "m3d-splash-left");
  const logo = element("div", "m3d-splash-logo");
  logo.innerHTML = LOGO;
  const word = element("div", "m3d-splash-word", "Monge");
  word.append(element("sup", "", "3D"));
  const chosen = QUOTES[quoteIndex] ?? QUOTES[0]!;
  const quote = element("blockquote", "m3d-splash-quote");
  quote.dataset.splashQuote = String(QUOTES.indexOf(chosen));
  const original = element("span", "m3d-splash-original", chosen.lang === "fr" ? `«\u00a0${chosen.text}\u00a0»` : `“${chosen.text}”`);
  original.lang = chosen.lang;
  const source = element("span", "m3d-splash-source", chosen.source);
  source.lang = chosen.sourceLang ?? chosen.lang;
  quote.append(original, element("br", ""), source);
  const shown = splashLanguage();
  const translation = chosen.lang === shown ? undefined : chosen.translation[shown];
  if (translation) {
    const translated = element("span", "m3d-splash-translation", translation);
    translated.lang = shown;
    quote.append(translated);
  }
  left.append(logo, word, quote);

  const foot = element("div", "m3d-splash-foot");
  const log = element("div", "m3d-splash-line");
  log.dataset.splashLine = "";
  const bar = element("div", "m3d-splash-bar");
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-label", "Startup");
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  const fill = element("i", "");
  bar.append(fill);
  const row = element("div", "m3d-splash-row");
  const ver = element("span", "m3d-splash-version");
  const number = /^Version (\S+)(.*)$/.exec(version);
  if (number) ver.append("Version ", element("em", "", number[1]), number[2] ?? "");
  else ver.textContent = version;
  row.append(ver, element("span", "m3d-splash-legal", "AGPL-3.0-or-later"));
  foot.append(log, bar, row);
  stage.append(canvas, left, foot);

  const stopGear = turnGear(canvas);
  return {
    element: root,
    show(line, progress, ready) {
      log.replaceChildren();
      if (ready) log.append(element("span", "m3d-splash-key", line.name));
      else {
        log.append("Loading ", element("span", "m3d-splash-key", line.name));
        if (line.what) log.append(` · ${line.what}`);
      }
      fill.style.width = `${Math.round(progress * 1000) / 10}%`;
      bar.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
    },
    dispose: stopGear,
  };
}

/** A spur gear, its flanks drawn as straight segments, turning slowly; drawn once where motion is reduced. */
function turnGear(canvas: HTMLCanvasElement): () => void {
  const context = canvas.getContext("2d");
  if (!context) return () => {};
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const teeth = 24;
  const pitch = 360;
  const tip = pitch * 1.08;
  const root = pitch * 0.9;
  let angle = 0;
  let request = 0;
  const draw = () => {
    context.clearRect(0, 0, 900, 900);
    context.save();
    context.translate(450, 450);
    context.rotate(angle);
    context.beginPath();
    const step = (Math.PI * 2) / teeth;
    for (let k = 0; k < teeth; k++) {
      const a = k * step;
      const points: [number, number][] = [[root, a], [root, a + step * 0.18], [tip, a + step * 0.32], [tip, a + step * 0.58], [root, a + step * 0.72], [root, a + step]];
      points.forEach(([r, b], j) => {
        const x = Math.cos(b) * r;
        const y = Math.sin(b) * r;
        if (k === 0 && j === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
    }
    context.closePath();
    context.strokeStyle = "#c8794a";
    context.lineWidth = 3;
    context.stroke();
    context.strokeStyle = "rgba(200,121,74,.35)";
    context.lineWidth = 1.5;
    context.setLineDash([24, 6, 4, 6]);
    context.beginPath();
    context.arc(0, 0, pitch, 0, Math.PI * 2);
    context.stroke();
    context.setLineDash([]);
    context.strokeStyle = "#7d838b";
    context.lineWidth = 2;
    context.beginPath();
    context.arc(0, 0, 230, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.arc(0, 0, 80, 0, Math.PI * 2);
    context.stroke();
    context.strokeRect(-20, -98, 40, 22);
    for (let k = 0; k < 6; k++) {
      const b = (k * Math.PI) / 3;
      context.beginPath();
      context.arc(Math.cos(b) * 155, Math.sin(b) * 155, 34, 0, Math.PI * 2);
      context.stroke();
    }
    context.restore();
    if (!reduced) {
      angle += 0.0016;
      request = requestAnimationFrame(draw);
    }
  };
  draw();
  return () => cancelAnimationFrame(request);
}
